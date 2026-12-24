//! Songs and files, as in the earlier trials.
#![allow(dead_code, clippy::all)]
use std::f64::consts::PI;
use std::process::Command;

use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR};
use meek_core::stats::{db, percentile};
use rayon::prelude::*;

use crate::common::*;

pub fn loud(x: &Audio) -> f64 {
    db(percentile(
        &x.0[0].iter().map(|&v| f64::from(v) * f64::from(v)).collect::<Vec<_>>(),
        99.5,
    ))
}

pub fn band(kind: Kind, freq: f64, gain: f64) -> Band {
    Band { kind, freq, gain, bw: 1.0 }
}

pub fn squash(x: &Audio, by: f64, ratio: f64) -> Audio {
    compress(x, loud(x) - by, ratio)
}

pub fn release(x: &Audio) -> Audio {
    let toned = eq(x, &[band(Kind::Bell, 400.0, -3.0), band(Kind::HighShelf, 8000.0, 3.0)]);
    reverb(&squash(&toned, 12.0, 4.0), 1.4, -12.0, 1, -4.0)
}

pub fn bright(x: &Audio) -> Audio {
    let toned = eq(x, &[band(Kind::HighShelf, 5000.0, 5.0), band(Kind::Bell, 2500.0, -4.0)]);
    reverb(&squash(&toned, 15.0, 6.0), 2.4, -9.0, 4, -2.0)
}

/// An echo and a reverb on sends of their own, so the reverb doesn't hear the echo.
pub fn both_sends(x: &Audio, decay: f64) -> Audio {
    let sung = squash(x, 10.0, 3.0);
    let echoed = delay(&sung, 0.25, -8.0, -9.0);
    let echoes = Audio(std::array::from_fn(|c| {
        echoed.0[c].iter().zip(&sung.0[c]).map(|(a, b)| a - b).collect()
    }));
    mix(&reverb(&sung, decay, -11.0, 1, -4.0), &echoes)
}

pub fn echoing(x: &Audio) -> Audio {
    delay(&reverb(&squash(x, 10.0, 3.0), 1.8, -14.0, 3, -3.0), 0.25, -8.0, -9.0)
}

/// A voice with the noise of a room and a microphone, 45 dB under it.
pub fn hissing(x: &Audio) -> Audio {
    let seconds = x.len() as f64 / SR as f64;
    mix(x, &scale(&shaped_noise(&mut Rng::new(5), seconds, 0.5, 0.1), -50.0))
}

/// A voice with every other syllable this much quieter.
pub fn jumpy(x: &Audio, by: f64) -> Audio {
    let quiet = 10f64.powf(-by / 20.0) as f32;
    let gain = |i: usize| if (i / (SR / 3)).is_multiple_of(2) { 1.0 } else { quiet };
    Audio(x.0.clone().map(|ch| ch.iter().enumerate().map(|(i, v)| v * gain(i)).collect()))
}

/// A voice whose lines end without an ess, so what a reverb holds on to is darker than the line was.
pub fn darkening(x: &Audio, phrases: &[(f64, f64)]) -> Audio {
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
pub fn one_ear(x: &Audio) -> Audio {
    Audio([x.0[0].clone(), vec![0.0; x.len()]])
}

/// The tests' breath, with the noise it is made of picked. Theirs is the same as the backing's in the song of seed 11.
pub fn breath_of(voice: &Audio, seed: u64) -> Audio {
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

/// A song of chords, a bass, drums and air, all by `seed`, and a voice that sings the notes of the chords in lines.
pub fn band_song(seed: u64, seconds: f64) -> (Audio, Audio) {
    band_song_with(seed, seconds, (2.0, 4.0), (0.9, 2.0), 0.0)
}

/// The same with lines and rests of other lengths, and the voice `up` dB louder.
pub fn band_song_with(seed: u64, seconds: f64, line: (f64, f64), gap: (f64, f64), up_db: f64) -> (Audio, Audio) {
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
    while at + line.1.min(4.0) < seconds - 2.0 {
        let end = (at + rng.uniform(line.0, line.1)).min(seconds - 2.0);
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
        at = end + rng.uniform(gap.0, gap.1);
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
    let voice = scale(&voice, by + up_db);
    let peak = |x: &Audio| x.0.iter().flatten().fold(0f32, |m, v| m.max(v.abs()));
    let room = -20.0 * f64::from(peak(&mix(&inst, &voice))).log10();
    (scale(&inst, room), scale(&voice, room))
}

/// Nothing gets over -1 dB, and it lets go within `release` ms: what makes a master loud.
pub fn limit(x: &Audio, release: f64) -> Audio {
    if !crate::real::steps() {
        return crate::real::smooth(&[x], release).remove(0);
    }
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

/// One of three bands of a sound. Together they are the sound itself.
fn third(x: &Audio, b: usize) -> Audio {
    let over = |f: f64, at: f64| 1.0 / (1.0 + (at / f.max(1.0)).powi(6));
    per_channel(x, |ch| filter(ch, |f| [1.0 - over(f, 200.0), over(f, 200.0) - over(f, 3000.0), over(f, 3000.0)][b]))
}

/// The level of every millisecond, in dB.
fn levels(x: &Audio) -> Vec<f64> {
    let step = SR / 1000;
    let power = |j: usize| -> f64 {
        let at = |ch: &Vec<f32>| ch[j * step..((j + 1) * step).min(ch.len())].iter().map(|&v| f64::from(v).powi(2)).sum::<f64>();
        x.0.iter().map(at).sum::<f64>() / (2 * step) as f64
    };
    (0..x.len().div_ceil(step)).map(|j| db(power(j))).collect()
}

/// A master that is pressed in three bands, each by itself: `ratio` over the level that the song's band is under for
/// `under` percent of the time. What the voice does then changes the music around it in its own bands. The off-vocal goes
/// through the same chain. Gives the song, the off-vocal, and the voice as it is in the song.
pub fn pressed(inst: &Audio, voice: &Audio, ratio: f64, under: f64) -> (Audio, Audio, Audio) {
    let full = mix(inst, voice);
    let step = SR / 1000;
    let mut out: Option<[Audio; 3]> = None;
    for b in 0..3 {
        let parts = [&full, inst, voice].map(|x| third(x, b));
        let heard = levels(&parts[0]);
        let over = percentile(&heard.iter().copied().filter(|&l| l > -70.0).collect::<Vec<_>>(), under);
        let gains = |levels: &[f64]| -> Vec<f32> {
            let mut g = 0.0;
            let went = levels.iter().map(|&l| {
                let to = ((over - l) * (1.0 - 1.0 / ratio)).min(0.0);
                let k = (-1.0 / if to < g { 10.0f64 } else { 150.0 }).exp();
                g = k * g + (1.0 - k) * to;
                10f64.powf(g / 20.0) as f32
            });
            went.collect()
        };
        let (song, off) = (gains(&heard), gains(&levels(&parts[1])));
        let with = |x: &Audio, g: &[f32]| Audio(x.0.clone().map(|ch| ch.iter().enumerate().map(|(s, v)| v * g[s / step]).collect()));
        let now = [with(&parts[0], &song), with(&parts[1], &off), with(&parts[2], &song)];
        out = Some(match out {
            None => now,
            Some(was) => std::array::from_fn(|i| mix(&was[i], &now[i])),
        });
    }
    let [full, off, copy] = out.unwrap();
    (full, off, copy)
}

pub fn codec(x: &Audio, rate: &str, name: &str) -> Audio {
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
pub fn later(x: &Audio) -> Audio {
    Audio(x.0.clone().map(|ch| ch[SR / 4 + 131..].to_vec()))
}

/// As 16 bits, rounded with a noise of its own.
pub fn disc(x: &Audio, seed: u64) -> Audio {
    let mut rng = Rng::new(900 + seed);
    Audio(x.0.clone().map(|ch| {
        ch.iter()
            .map(|v| {
                let noise = rng.uniform(-0.5, 0.5) + rng.uniform(-0.5, 0.5);
                ((f64::from(*v) * 32767.0 + noise).round() / 32767.0) as f32
            })
            .collect()
    }))
}

/// The song, the off-vocal, and the voice in it by itself, as one kind of files.
pub fn files(kind: &str, inst: &Audio, voice: &Audio, name: &str) -> (Audio, Audio, Audio) {
    let full = mix(inst, voice);
    if kind == "lossless" {
        return (full, inst.clone(), voice.clone());
    }
    if kind == "longer" {
        // The off-vocal has more silence at both ends.
        let pad = |x: &Audio| Audio(x.0.clone().map(|ch| [vec![0.0; 3 * SR / 2], ch, vec![0.0; 4 * SR]].concat()));
        return (disc(&full, 1), disc(&pad(inst), 2), pad(voice));
    }
    if kind == "other eq" {
        let toned = eq(inst, &[band(Kind::Bell, 1000.0, 1.5), band(Kind::HighShelf, 5000.0, 2.0)]);
        return (mix(&toned, voice), inst.clone(), voice.clone());
    }
    if kind == "pressed" || kind == "glued" {
        let (ratio, under) = if kind == "pressed" { (3.0, 50.0) } else { (1.5, 70.0) };
        let (full, off, copy) = pressed(inst, voice, ratio, under);
        return (full, later(&off), later(&copy));
    }
    if let Some(rate) = kind.strip_prefix("twins ") {
        // Both encoded from the same start, so that they make the same mistakes where nobody sings.
        let [hot, off] = [&full, inst].map(|x| limit(&scale(x, 5.0), 50.0));
        return (codec(&hot, rate, &format!("{name}-full")), codec(&off, rate, &format!("{name}-off")), scale(voice, 5.0));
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

pub fn ride(x: &Audio, moves: &[[f64; 3]]) -> Audio {
    let gain = |i: usize| {
        let t = i as f64 / SR as f64;
        let db = moves.iter().rev().find(|m| m[0] <= t && t < m[1]).map_or(0.0, |m| m[2]);
        10f64.powf(db / 20.0) as f32
    };
    Audio(x.0.clone().map(|ch| ch.iter().enumerate().map(|(i, v)| v * gain(i)).collect()))
}

pub const MIXES: [(&str, fn(&Audio) -> Audio); 5] = [
    ("dry", |x| squash(x, 12.0, 4.0)),
    ("release", release),
    ("bright", bright),
    ("echoing", echoing),
    ("both sends", |x| both_sends(x, 1.2)),
];
