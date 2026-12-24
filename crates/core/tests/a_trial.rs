//! Scratch: what meek says about a perfect copy, and what its recipes leave, on many songs. Never merged.
#![allow(dead_code, clippy::needless_range_loop, clippy::type_complexity)]

mod common;

use std::f64::consts::PI;
use std::process::Command;

use common::*;
use meek_core::align::separate;
use meek_core::compare::{Band, Kind, Report, Status, analyse};
use meek_core::dsp::{Audio, SR};
use meek_core::features::{Profile, Track, profile, track};
use meek_core::mixer::{Checked, Comp, Repeats, Rig, Room, Settings, impulse};
use meek_core::stats::{db, percentile};
use rayon::prelude::*;
use realfft::RealFftPlanner;

fn convolve(x: &[f64], ir: &[f32]) -> Vec<f64> {
    let size = (x.len() + ir.len()).next_power_of_two();
    let mut planner = RealFftPlanner::<f64>::new();
    let (fwd, inv) = (planner.plan_fft_forward(size), planner.plan_fft_inverse(size));
    let spectrum = |v: &mut dyn Iterator<Item = f64>| {
        let mut buf: Vec<f64> = v.collect();
        buf.resize(size, 0.0);
        let mut out = fwd.make_output_vec();
        fwd.process(&mut buf, &mut out).expect("fft");
        out
    };
    let (a, b) = (spectrum(&mut x.iter().copied()), spectrum(&mut ir.iter().map(|&v| f64::from(v))));
    let mut prod: Vec<_> = a.iter().zip(&b).map(|(a, b)| a * b).collect();
    prod[0].im = 0.0;
    prod[size / 2].im = 0.0;
    let mut out = vec![0.0; size];
    inv.process(&mut prod, &mut out).expect("ifft");
    out[..x.len()].iter().map(|v| v / size as f64).collect()
}

fn ride(x: &Audio, moves: &[[f64; 3]]) -> Audio {
    let gain = |i: usize| {
        let t = i as f64 / SR as f64;
        let db = moves.iter().rev().find(|m| m[0] <= t && t < m[1]).map_or(0.0, |m| m[2]);
        10f64.powf(db / 20.0) as f32
    };
    Audio(x.0.clone().map(|ch| ch.iter().enumerate().map(|(i, v)| v * gain(i)).collect()))
}

/// A delay that feeds itself, as they all do: it goes on until nothing is left.
fn feed(x: &Audio, d: &Repeats) -> Audio {
    let step = (d.ms / 1000.0 * SR as f64) as usize;
    let [level, again] = [d.level, d.feedback].map(|v| 10f64.powf(v / 20.0));
    Audio(x.0.clone().map(|ch| {
        let mut wet = vec![0.0; ch.len()];
        for s in step..ch.len() {
            wet[s] = level * f64::from(ch[s - step]) + again * wet[s - step];
        }
        ch.iter().zip(&wet).map(|(&d, w)| (f64::from(d) + w) as f32).collect()
    }))
}

/// Puts the vocal through real effects, the way the page plays them.
fn render(x: &Audio, s: &Settings) -> Audio {
    let mut dry = eq(x, &s.eq);
    if let Some(c) = &s.comp {
        dry = compress(&dry, c.threshold, c.ratio);
    }
    dry = scale(&ride(&dry, &s.moves), s.level);
    let mut out = s.delay.as_ref().map_or_else(|| dry.clone(), |d| feed(&dry, d));
    if let Some(room) = &s.room {
        let mono: Vec<f64> = dry.0[0].iter().zip(&dry.0[1]).map(|(l, r)| f64::from(l + r) / 2.0).collect();
        let g = 10f64.powf(room.send / 20.0);
        for (ch, ir) in out.0.iter_mut().zip(impulse(room)) {
            ch.iter_mut().zip(convolve(&mono, &ir)).for_each(|(o, w)| *o += (g * w) as f32);
        }
    }
    out
}

struct Case {
    it: Track,
    reference: Profile,
    vocal: Audio,
    rig: Rig,
}

/// A song whose released vocal is `original` of a take, and your vocal, which is `yours` of the same take.
fn case(seed: u64, original: impl Fn(&Audio) -> Audio, yours: impl Fn(&Audio) -> Audio) -> Case {
    let (inst, tone, _) = synth_song(60.0, seed);
    let it = track(&inst, false);
    let dry = mix(&tone, &breath_of(&tone, 1000 + seed));
    let s = separate(&mix(&inst, &original(&dry)), &inst, &it).expect("separate");
    let reference = profile(&s.track, &it, s.bleed_db, Some(s.bleed_bands), None).expect("reference");
    against(it, reference, s.track.k, yours(&dry))
}

/// The same, with the original's voice alone to measure, so no backing hides what comes after its words.
fn case_with_stem(seed: u64, original: impl Fn(&Audio) -> Audio) -> Case {
    let (inst, tone, _) = synth_song(60.0, seed);
    let it = track(&inst, false);
    let dry = mix(&tone, &breath_of(&tone, 1000 + seed));
    let stem = track(&original(&dry), true);
    let reference = profile(&stem, &it, -120.0, None, None).expect("reference");
    against(it, reference, stem.k, dry)
}

fn against(it: Track, reference: Profile, original: Vec<f32>, vocal: Audio) -> Case {
    let checked = Checked {
        bleed: -120.0,
        bleed_bands: vec![-120.0; 24],
        lag_ms: 0.0,
        corr: 1.0,
    };
    let rig = Rig::new(&vocal, track(&vocal, true), it.clone(), original, reference.clone(), checked);
    Case { it, reference, vocal, rig }
}

impl Case {
    /// What meek says about the vocal once it has really been through the settings.
    fn check(&self, s: &Settings) -> Report {
        let heard = track(&render(&self.vocal, s), true);
        let yours = profile(&heard, &self.it, -120.0, None, Some(self.reference.spans.clone())).expect("yours");
        analyse(&self.reference, &yours, None, 0, 0.0, 1.0)
    }
}

fn loud(x: &Audio) -> f64 {
    db(percentile(
        &x.0[0].iter().map(|&v| f64::from(v) * f64::from(v)).collect::<Vec<_>>(),
        99.5,
    ))
}

fn band(kind: Kind, freq: f64, gain: f64) -> Band {
    Band { kind, freq, gain, bw: 1.0 }
}

fn squash(x: &Audio, by: f64, ratio: f64) -> Audio {
    compress(x, loud(x) - by, ratio)
}

fn release(x: &Audio) -> Audio {
    let toned = eq(x, &[band(Kind::Bell, 400.0, -3.0), band(Kind::HighShelf, 8000.0, 3.0)]);
    reverb(&squash(&toned, 12.0, 4.0), 1.4, -12.0, 1, -4.0)
}

fn bright(x: &Audio) -> Audio {
    let toned = eq(x, &[band(Kind::HighShelf, 5000.0, 5.0), band(Kind::Bell, 2500.0, -4.0)]);
    reverb(&squash(&toned, 15.0, 6.0), 2.4, -9.0, 4, -2.0)
}

/// An echo and a reverb on sends of their own, so the reverb doesn't hear the echo.
fn both_sends(x: &Audio, decay: f64) -> Audio {
    let sung = squash(x, 10.0, 3.0);
    let echoed = delay(&sung, 0.25, -8.0, -9.0);
    let echoes = Audio(std::array::from_fn(|c| {
        echoed.0[c].iter().zip(&sung.0[c]).map(|(a, b)| a - b).collect()
    }));
    mix(&reverb(&sung, decay, -11.0, 1, -4.0), &echoes)
}

fn echoing(x: &Audio) -> Audio {
    delay(&reverb(&squash(x, 10.0, 3.0), 1.8, -14.0, 3, -3.0), 0.25, -8.0, -9.0)
}

/// Everything a report still asks for.
fn left(r: &Report) -> Vec<String> {
    let rows = r.dynamics.iter().chain(&r.space).filter(|x| x.status == Status::Fix);
    let mut out: Vec<String> = rows.map(|x| format!("{} {:+.1}", x.key, x.diff)).collect();
    if r.delay.status == Status::Fix {
        out.push(format!("delay: {}", r.delay.advice));
    }
    out.extend(
        r.sections
            .iter()
            .filter(|x| x.status == Status::Fix)
            .map(|x| format!("section {} {:+.1}", x.name, x.diff)),
    );
    out.extend(r.rides.iter().map(|x| format!("ride at {:.0} s {:+.1}", x.start, x.db)));
    let bands = r.tone.fit.iter().flat_map(|f| &f.bands);
    out.extend(bands.map(|b| format!("{} {:.0} Hz {:+.1}", b.kind.name(), b.freq, b.gain)));
    out
}

fn widest_gap(a: &Report, b: &Report) -> (&'static str, f64) {
    let rows = |r: &Report| r.dynamics.iter().chain(&r.space).cloned().collect::<Vec<_>>();
    rows(a)
        .iter()
        .zip(&rows(b))
        .filter(|(x, y)| x.status != Status::Unknown && y.status != Status::Unknown)
        .map(|(x, y)| (x.key, (x.yours - y.yours).abs()))
        .fold(("", 0.0), |m, g| if g.1 > m.1 { g } else { m })
}

fn at_once(cases: &[(&str, &(dyn Fn() -> Case + Sync))], look: impl Fn(&str, &Case) + Sync) {
    std::thread::scope(|scope| {
        for (name, make) in cases {
            scope.spawn(|| look(name, &make()));
        }
    });
}

/// A voice with the noise of a room and a microphone, 45 dB under it.
fn hissing(x: &Audio) -> Audio {
    let seconds = x.len() as f64 / SR as f64;
    mix(x, &scale(&shaped_noise(&mut Rng::new(5), seconds, 0.5, 0.1), -50.0))
}

/// A voice with every other syllable this much quieter.
fn jumpy(x: &Audio, by: f64) -> Audio {
    let quiet = 10f64.powf(-by / 20.0) as f32;
    let gain = |i: usize| if (i / (SR / 3)).is_multiple_of(2) { 1.0 } else { quiet };
    Audio(x.0.clone().map(|ch| ch.iter().enumerate().map(|(i, v)| v * gain(i)).collect()))
}

/// A voice whose lines end without an ess, so what a reverb holds on to is darker than the line was.
fn darkening(x: &Audio, phrases: &[(f64, f64)]) -> Audio {
    let dark = eq(x, &[band(Kind::HighShelf, 4000.0, -12.0)]);
    let mut out = x.clone();
    for &(_, end) in phrases {
        let [from, to] = [end - 1.0, end + 1.0].map(|t| ((t * SR as f64) as usize).min(x.len()));
        for (o, d) in out.0.iter_mut().zip(&dark.0) {
            o[from..to].copy_from_slice(&d[from..to]);
        }
    }
    out
}

/// A voice in one ear only: a reverb, which hears both together, gets half of it.
fn one_ear(x: &Audio) -> Audio {
    Audio([x.0[0].clone(), vec![0.0; x.len()]])
}

fn say(line: String) {
    use std::io::Write;
    writeln!(std::io::stderr(), "NUMBERS {line}").expect("stderr");
}

/// The tests' breath, with the noise it is made of picked. Theirs is the same as the backing's in the song of seed 11.
fn breath_of(voice: &Audio, seed: u64) -> Audio {
    let noise = shaped_noise(&mut Rng::new(seed), voice.len() as f64 / SR as f64, 0.3, 0.2);
    let mut level = 0.0f32;
    let envelope: Vec<f32> = voice.0[0]
        .iter()
        .map(|v| {
            level += (v.abs() - level) / (SR / 100) as f32;
            level
        })
        .collect();
    Audio(std::array::from_fn(|_| {
        noise.0[0].iter().zip(&envelope).map(|(n, e)| n * e).collect()
    }))
}

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_default()
}

fn seeds() -> Vec<u64> {
    let part: u64 = env("PART").parse().unwrap_or(0);
    let each: u64 = env("EACH").parse().unwrap_or(2);
    (part * each + 1..(part + 1) * each + 1).collect()
}

fn unknown(r: &Report) -> Vec<&str> {
    let rows = r.dynamics.iter().chain(&r.space).filter(|x| x.status == Status::Unknown);
    let mut out: Vec<&str> = rows.map(|x| x.key).collect();
    if r.delay.status == Status::Unknown {
        out.push("delay");
    }
    out
}

fn known(r: &Report) -> String {
    let rows = r.dynamics.iter().chain(&r.space).filter(|x| x.status != Status::Unknown);
    rows.map(|x| format!("{}={:+.2}", x.key, x.diff)).collect::<Vec<_>>().join(" ")
}

/// A song of chords, a bass, drums and air, all by `seed`, and a voice that sings the notes of the chords in lines.
fn band_song(seed: u64, seconds: f64) -> (Audio, Audio) {
    let mut rng = Rng::new(7000 + seed);
    let n = (seconds * SR as f64) as usize;
    let up = |half: f64| 2f64.powf(half / 12.0);
    let beat = 60.0 / rng.uniform(80.0, 150.0);
    let bar = 4.0 * beat;
    let key = 110.0 * up(rng.uniform(0.0, 12.0).floor());
    let chords: Vec<[f64; 4]> = (0..4)
        .map(|_| {
            let root = key * up([0.0, 3.0, 5.0, 7.0, 8.0, 10.0][rng.next_u64() as usize % 6]);
            let third = if rng.uniform(0.0, 1.0) < 0.5 { 3.0 } else { 4.0 };
            [root, root * up(third), root * up(7.0), root * 2.0]
        })
        .collect();
    let chord = |t: f64| chords[(t / bar) as usize % 4];
    let loudness = |t: f64| if (t / (8.0 * bar)) as usize % 2 == 0 { 0.6 } else { 1.0 };
    let players: Vec<(usize, usize, f64, f64, f64)> = (0..2)
        .flat_map(|side| (0..4).map(move |note| (side, note)))
        .map(|(side, note)| (side, note, 1.0 + 0.003 * rng.normal(), rng.uniform(0.3, 1.0), rng.uniform(0.0, 6.0)))
        .collect();
    let played: Vec<(usize, Vec<f64>)> = players
        .par_iter()
        .map(|&(side, note, tune, loud, start)| {
            let mut phase = start;
            let line = (0..n)
                .map(|s| {
                    let t = s as f64 / SR as f64;
                    let f = chord(t)[note] * tune;
                    phase += 2.0 * PI * f / SR as f64;
                    let inside = t % bar;
                    let env = (inside / 0.02).min(1.0) * (-inside / (1.5 * bar)).exp() * ((bar - inside) / 0.02).min(1.0);
                    let tone: f64 = (1..=10)
                        .filter(|&h| f64::from(h) * f < 14000.0)
                        .map(|h| (f64::from(h) * phase).sin() / f64::from(h))
                        .sum();
                    0.03 * loud * env * tone * loudness(t)
                })
                .collect();
            (side, line)
        })
        .collect();
    let mut inst = shaped_noise(&mut rng, seconds, 0.5, 0.008);
    for (side, line) in &played {
        inst.0[*side].iter_mut().zip(line).for_each(|(o, v)| *o += *v as f32);
    }
    let mut low = 0.0;
    let mut last = [0.0; 2];
    for s in 0..n {
        let t = s as f64 / SR as f64;
        let f = chord(t)[0] / 2.0;
        low += 2.0 * PI * f / SR as f64;
        let bass: f64 = (1..=4).map(|h| (f64::from(h) * low).sin() / f64::from(h * h)).sum::<f64>() * 0.08;
        let (since, half) = (t % beat, t % (beat / 2.0));
        let kick = 0.25 * (-since / 0.12).exp() * (2.0 * PI * (55.0 * since + 3.0 * (1.0 - (-since / 0.03).exp()))).sin();
        let back = (t / beat) as usize % 2 == 1;
        for c in 0..2 {
            let hiss = rng.normal();
            let snare = if back { 0.10 * (-since / 0.06).exp() * hiss } else { 0.0 };
            let hat = 0.03 * (-half / 0.03).exp() * (hiss - last[c]);
            last[c] = hiss;
            inst.0[c][s] += ((bass + kick + snare + hat) * loudness(t)) as f32;
        }
    }
    let mut voice = vec![0f32; n];
    let mut at = 2.0;
    while at + 4.0 < seconds - 2.0 {
        let end = at + rng.uniform(2.0, 4.0);
        let mut start = at;
        while start < end - 0.15 {
            let stop = (start + beat * [0.5, 1.0, 1.5][rng.next_u64() as usize % 3]).min(end);
            let mut f0 = chord(start)[rng.next_u64() as usize % 4];
            while f0 < 190.0 {
                f0 *= 2.0;
            }
            while f0 > 520.0 {
                f0 /= 2.0;
            }
            let (loud, formant) = (rng.uniform(0.5, 1.0), rng.uniform(2200.0, 3400.0));
            let mut phase = 0.0;
            for s in (start * SR as f64) as usize..((stop * SR as f64) as usize).min(n) {
                let t = s as f64 / SR as f64;
                phase += 2.0 * PI * f0 * (1.0 + 0.01 * (2.0 * PI * 5.5 * (t - start)).sin()) / SR as f64;
                let env = ((t - start) / 0.03).min(1.0) * ((stop - t) / 0.05).min(1.0);
                let tone: f64 = (1..32)
                    .map(f64::from)
                    .filter(|h| h * f0 < 15000.0)
                    .map(|h| (h * phase).sin() / h * (1.0 + 3.0 * (-(h * f0 - formant).powi(2) / 2e6).exp()))
                    .sum();
                voice[s] += (loud * env * tone) as f32;
            }
            start = stop;
        }
        at = end + rng.uniform(0.9, 2.0);
    }
    let voice = Audio([voice.clone(), voice]);
    let voice = mix(&voice, &breath_of(&voice, 1000 + seed));
    let power = |x: &Audio| {
        let heard: Vec<f64> =
            x.0.iter()
                .flatten()
                .map(|&v| f64::from(v) * f64::from(v))
                .filter(|&p| p > 1e-9)
                .collect();
        db(heard.iter().sum::<f64>() / heard.len() as f64)
    };
    let by = power(&inst) - power(&voice) + rng.uniform(-5.0, 2.0);
    let voice = scale(&voice, by);
    let peak = |x: &Audio| x.0.iter().flatten().fold(0f32, |m, v| m.max(v.abs()));
    let room = -20.0 * f64::from(peak(&mix(&inst, &voice))).log10();
    (scale(&inst, room), scale(&voice, room))
}

/// Nothing gets over -1 dB, and it lets go within `release` ms: what makes a master loud.
fn limit(x: &Audio, release: f64) -> Audio {
    let step = SR / 1000;
    let peaks: Vec<f64> = (0..x.len().div_ceil(step))
        .map(|j| {
            x.0.iter()
                .flat_map(|ch| &ch[j * step..((j + 1) * step).min(ch.len())])
                .fold(0f64, |m, &v| m.max(f64::from(v).abs()))
        })
        .collect();
    let mut now = 1.0;
    let gains: Vec<f64> = (0..peaks.len())
        .map(|j| {
            let top = peaks[j..(j + 5).min(peaks.len())].iter().fold(1e-9f64, |m, &v| m.max(v));
            let next = (10f64.powf(-1.0 / 20.0) / top).min(1.0);
            now = if next < now {
                next
            } else {
                now + (next - now) * (1.0 - (-1.0 / release).exp())
            };
            now
        })
        .collect();
    Audio(x.0.clone().map(|ch| {
        ch.iter()
            .enumerate()
            .map(|(s, v)| (f64::from(*v) * gains[s / step]) as f32)
            .collect()
    }))
}

fn codec(x: &Audio, rate: &str, name: &str) -> Audio {
    let dir = std::env::temp_dir().join(format!("meek-trial-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("temp dir");
    let [raw, mp3, back] = ["raw", "mp3", "out"].map(|end| dir.join(format!("{name}.{end}")));
    let bytes: Vec<u8> = (0..x.len())
        .flat_map(|s| [x.0[0][s], x.0[1][s]])
        .flat_map(f32::to_le_bytes)
        .collect();
    std::fs::write(&raw, bytes).expect("raw");
    let sound = ["-f", "f32le", "-ar", "48000", "-ac", "2"];
    let run = |args: &mut Command| assert!(args.status().expect("ffmpeg").success());
    run(Command::new("ffmpeg")
        .args(["-v", "error", "-y"])
        .args(sound)
        .arg("-i")
        .arg(&raw)
        .args(["-ar", "44100", "-c:a", "libmp3lame", "-b:a", rate])
        .arg(&mp3));
    run(Command::new("ffmpeg")
        .args(["-v", "error", "-y", "-i"])
        .arg(&mp3)
        .args(sound)
        .arg(&back));
    let got: Vec<f32> = std::fs::read(&back)
        .expect("decoded")
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect();
    Audio(std::array::from_fn(|c| got.iter().skip(c).step_by(2).copied().collect()))
}

/// The off-vocal starts a little later than the song, so that two encoders don't make the same mistakes.
fn later(x: &Audio) -> Audio {
    Audio(x.0.clone().map(|ch| ch[SR / 4 + 131..].to_vec()))
}

/// The song, the off-vocal, and the voice in it by itself, as one kind of files.
fn files(kind: &str, inst: &Audio, voice: &Audio, name: &str) -> (Audio, Audio, Audio) {
    let full = mix(inst, voice);
    if kind == "lossless" {
        return (full, inst.clone(), voice.clone());
    }
    if kind == "other eq" {
        let toned = eq(inst, &[band(Kind::Bell, 1000.0, 1.5), band(Kind::HighShelf, 5000.0, 2.0)]);
        return (mix(&toned, voice), inst.clone(), voice.clone());
    }
    let (by, release) = if kind == "louder" { (9.0, 200.0) } else { (5.0, 50.0) };
    let hot = limit(&scale(&full, by), release);
    let off = later(&limit(&scale(inst, by), release));
    let copy = later(&scale(voice, by));
    match kind {
        "one mp3" => (codec(&hot, "320k", &format!("{name}-full")), off, copy),
        "two 320k" => (
            codec(&hot, "320k", &format!("{name}-full")),
            codec(&off, "320k", &format!("{name}-off")),
            copy,
        ),
        "two 128k" => (
            codec(&hot, "128k", &format!("{name}-full")),
            codec(&off, "128k", &format!("{name}-off")),
            copy,
        ),
        _ => (hot, off, copy),
    }
}

const MIXES: [(&str, fn(&Audio) -> Audio); 5] = [
    ("dry", |x| squash(x, 12.0, 4.0)),
    ("release", release),
    ("bright", bright),
    ("echoing", echoing),
    ("both sends", |x| both_sends(x, 1.2)),
];

fn head(what: &str, seed: u64, name: &str) -> String {
    format!("{what} | {} | {} | {seed} | {name}", env("CODE"), env("LABEL"))
}

/// What a recipe leaves to fix, as meek predicts it and once it is really applied.
fn try_recipe(what: &str, seed: u64, name: &str, c: &Case) {
    let start = std::time::Instant::now();
    let recipe = c.rig.targets().expect("targets");
    let took = start.elapsed().as_secs_f64();
    let (predicted, real) = (c.rig.report(&recipe).expect("report"), c.check(&recipe));
    let s = &c.reference.space;
    say(format!(
        "{} | {:?} | {:?} | reverb {:.1} decay {:.2} room {:?} bands {} moves {} comp {:?} | {took:.1} s",
        head(what, seed, name),
        left(&predicted),
        left(&real),
        s.tail_early,
        s.tail_rt60,
        recipe.room.as_ref().map(|r| (r.decay, r.send, r.width)),
        recipe.eq.len(),
        recipe.moves.len(),
        recipe.comp.as_ref().map(|c| (c.threshold, c.ratio)),
    ));
}

fn case_as(seed: u64, noise: u64, original: impl Fn(&Audio) -> Audio, yours: impl Fn(&Audio) -> Audio) -> Case {
    let (inst, tone, _) = synth_song(60.0, seed);
    let it = track(&inst, false);
    let dry = mix(&tone, &breath_of(&tone, noise));
    let s = separate(&mix(&inst, &original(&dry)), &inst, &it).expect("separate");
    let reference = profile(&s.track, &it, s.bleed_db, Some(s.bleed_bands), None).expect("reference");
    against(it, reference, s.track.k, yours(&dry))
}

/// The match of a phrase's onsets with the rest after it, summed over the gaps, at some times apart.
fn matches(v: &Track, spans: &[[usize; 3]], lags: &[usize]) -> Vec<f64> {
    use meek_core::space::{gaps, onset_match};
    let smoothed = meek_core::stats::smooth(&v.k, 3);
    let flux: Vec<f64> = (0..smoothed.len())
        .map(|j| (smoothed[j] - if j > 0 { smoothed[j - 1] } else { 0.0 }).max(0.0))
        .collect();
    let rests = gaps(spans, v.k.len());
    lags.iter()
        .map(|&lag| {
            let one = |&(a, end, nxt): &(usize, usize, usize)| {
                onset_match(&flux[a.max(end.saturating_sub(100))..end], &flux[end..nxt.min(flux.len())], lag)
            };
            rests.iter().map(one).sum::<f64>() / rests.len() as f64
        })
        .collect()
}

/// What meek hears of an echo of 250 ms: in the original, as it works out its own recipe, and in the finished render.
#[test]
fn echoes() {
    for seed in (1..=30).filter(|&s| s != 11) {
        let c = case_as(seed, 11, echoing, Audio::clone);
        let recipe = c.rig.targets().expect("targets");
        let heard = track(&render(&c.vocal, &recipe), true);
        let worked_out = c.rig.play(&recipe).track;
        let spans = &c.reference.spans;
        let near = [12, 13, 25, 37, 38, 50, 75, 100 - 1];
        let ms = |s: Option<meek_core::compare::Echo>| {
            s.map_or("none".to_string(), |e| {
                format!("{:.0} ms {:.1} dB {:.1} dB", e.ms, e.level, e.feedback)
            })
        };
        let (said, real) = (c.rig.report(&recipe).expect("report").delay, c.check(&recipe).delay);
        let show = |v: &Track| {
            matches(v, spans, &near)
                .iter()
                .map(|x| format!("{x:.2}"))
                .collect::<Vec<_>>()
                .join(" ")
        };
        say(format!(
            "ECHO | {seed} | original {} | worked out {} | render {} | set {:?} | at 120 130 250 370 380 500 750 990: worked out {} | render {}",
            ms(said.orig),
            ms(said.yours),
            ms(real.yours),
            recipe.delay.map(|d| (d.ms, d.level, d.feedback)),
            show(&worked_out),
            show(&heard)
        ));
    }
}

/// Which songs hide only the fall of the reverb, with the tests' own breath.
#[test]
fn hidden() {
    let doubled = |x: &Audio| Audio([x.0[0].clone(), [vec![0.0; SR / 80], x.0[1][..x.len() - SR / 80].to_vec()].concat()]);
    for seed in (1..=40).filter(|&s| s != 11) {
        let cases: [(&str, &(dyn Fn() -> Case + Sync)); 2] = [
            ("hidden", &|| case_as(seed, 11, bright, Audio::clone)),
            ("doubled", &|| case_as(seed, 11, |x| doubled(&bright(x)), Audio::clone)),
        ];
        at_once(&cases, |name, c| try_recipe("HIDDEN", seed, name, c));
    }
}

/// The recipe test in mixer.rs as it is, and with other noise for the breath.
#[test]
fn exact() {
    if env("PART") != "0" {
        return;
    }
    let dull = |x: &Audio| eq(x, &[band(Kind::HighShelf, 3000.0, -8.0), band(Kind::Bell, 1200.0, 5.0)]);
    let uneven = |x: &Audio| ride(x, &[[0.0, 20.0, -3.0], [30.0, 34.0, 4.0]]);
    let quiet = |x: &Audio| scale(&ride(x, &[[10.0, 20.0, -100.0]]), -34.0);
    let (_, _, phrases) = synth_song(60.0, 7);
    let ends_dark = |x: &Audio| darkening(x, &phrases);
    for noise in [11, 12, 1000] {
        let cases: [(&str, &(dyn Fn() -> Case + Sync)); 6] = [
            ("dull", &|| case_as(13, noise, release, dull)),
            ("ending on darker words", &|| {
                case_as(7, noise, |x| release(&ends_dark(x)), ends_dark)
            }),
            ("uneven", &|| case_as(9, noise, release, uneven)),
            ("quiet and unfinished", &|| case_as(7, noise, release, quiet)),
            ("against a reverb the backing hides", &|| case_as(11, noise, bright, Audio::clone)),
            ("against a delay", &|| case_as(21, noise, echoing, Audio::clone)),
        ];
        at_once(&cases, |name, c| try_recipe("EXACT", noise, name, c));
    }
}

/// The songs of the recipe tests in mixer.rs, with other seeds.
#[test]
fn recipes() {
    let dull = |x: &Audio| eq(x, &[band(Kind::HighShelf, 3000.0, -8.0), band(Kind::Bell, 1200.0, 5.0)]);
    let uneven = |x: &Audio| ride(x, &[[0.0, 20.0, -3.0], [30.0, 34.0, 4.0]]);
    let quiet = |x: &Audio| scale(&ride(x, &[[10.0, 20.0, -100.0]]), -34.0);
    for seed in seeds() {
        let (_, _, phrases) = synth_song(60.0, seed);
        let ends_dark = |x: &Audio| darkening(x, &phrases);
        let cases: [(&str, &(dyn Fn() -> Case + Sync)); 6] = [
            ("dull", &|| case(seed, release, dull)),
            ("ending on darker words", &|| case(seed, |x| release(&ends_dark(x)), ends_dark)),
            ("uneven", &|| case(seed, release, uneven)),
            ("quiet and unfinished", &|| case(seed, release, quiet)),
            ("against a reverb the backing hides", &|| case(seed, bright, Audio::clone)),
            ("against a delay", &|| case(seed, echoing, Audio::clone)),
        ];
        at_once(&cases, |name, c| try_recipe("RECIPE", seed, name, c));
    }
}

/// Every kind of files with every kind of mix: what meek says about a perfect copy, and a recipe for a dry take.
#[test]
fn copies() {
    let first = env("TRIES") == "0";
    for seed in seeds() {
        let (inst, dry) = band_song(seed, 60.0);
        for kind in ["lossless", "other eq", "loud", "louder", "one mp3", "two 320k", "two 128k"] {
            let cooks = ["lossless", "loud", "one mp3"].contains(&kind);
            if !first && !cooks {
                continue;
            }
            MIXES.par_iter().for_each(|(mixed, original)| {
                let voice = original(&dry);
                let name = format!("{seed}-{}-{}", kind.replace(' ', "-"), mixed.replace(' ', "-"));
                let (full, off, copy) = files(kind, &inst, &voice, &name);
                let it = track(&off, false);
                let title = format!("{kind} | {mixed}");
                let got = match separate(&full, &off, &it) {
                    Ok(got) => got,
                    Err(e) => return say(format!("{} | failed: {e}", head("COPY", seed, &title))),
                };
                let reference = match profile(&got.track, &it, got.bleed_db, Some(got.bleed_bands.clone()), None) {
                    Ok(reference) => reference,
                    Err(e) => return say(format!("{} | failed: {e}", head("COPY", seed, &title))),
                };
                if first {
                    let yours = profile(&track(&copy, true), &it, -120.0, None, Some(reference.spans.clone())).expect("copy");
                    let report = analyse(&reference, &yours, None, 0, 0.0, 1.0);
                    say(format!(
                        "{} | {:?} | {:?} | bleed {:.1} | {}",
                        head("COPY", seed, &title),
                        left(&report),
                        unknown(&report),
                        got.bleed_db,
                        known(&report)
                    ));
                }
                if cooks {
                    let take = if kind == "lossless" { dry.clone() } else { later(&dry) };
                    let c = against(it, reference, got.track.k.clone(), take);
                    try_recipe("COOK", seed, &title, &c);
                }
            });
        }
    }
}
