//! Temporary: what the recipe tests' songs read, before and after. Goes before this is merged.
#![allow(dead_code, unused_imports, clippy::needless_range_loop, clippy::type_complexity)]

mod common;

use common::*;
use meek_core::align::separate;
use meek_core::compare::{Band, Kind, Report, Status, analyse};
use meek_core::dsp::{Audio, SR};
use meek_core::features::{Profile, Track, profile, track};
use meek_core::mixer::{Checked, Comp, Repeats, Rig, Room, Settings, impulse};
use meek_core::sections::parse;
use meek_core::stats::{db, percentile};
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
    let dry = mix(&tone, &breath(&tone));
    let s = separate(&mix(&inst, &original(&dry)), &inst, &it).expect("separate");
    let reference = profile(&s.track, &it, s.bleed_db, Some(s.bleed_bands), None).expect("reference");
    against(it, reference, s.track.k, yours(&dry))
}

/// The same, with the original's voice alone to measure, so no backing hides what comes after its words.
fn case_with_stem(seed: u64, original: impl Fn(&Audio) -> Audio) -> Case {
    let (inst, tone, _) = synth_song(60.0, seed);
    let it = track(&inst, false);
    let dry = mix(&tone, &breath(&tone));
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

/// `subtract` as it was: one gain per frequency from all of the song.
fn before(full: &Audio, inst: &Audio) -> Audio {
    use meek_core::dsp::{BINS, C64, Framer, HOP, N, T, n_frames};
    let count = n_frames(full.len());
    let wide = |c: meek_core::dsp::C32| C64::new(f64::from(c.re), f64::from(c.im));
    let (mut ff, mut fi) = (Framer::new(full), Framer::new(inst));
    let mut cross = vec![[C64::default(); BINS]; 2];
    let mut auto = vec![[0f64; BINS]; 2];
    for t in 0..count {
        let (f, i) = (ff.at(t), fi.at(t));
        for c in 0..2 {
            for k in 0..BINS {
                cross[c][k] += wide(f[c][k]) * wide(i[c][k]).conj();
                auto[c][k] += wide(i[c][k]).norm_sqr();
            }
        }
    }
    let c2r = RealFftPlanner::<f64>::new().plan_fft_inverse(N);
    let total = full.len() + N + HOP;
    let mut out = [vec![0f64; total], vec![0f64; total]];
    let mut norm = vec![0f64; total];
    for t in 0..count {
        let (f, i) = (ff.at(t), fi.at(t));
        let music: Vec<Vec<C64>> = (0..2)
            .map(|c| (0..BINS).map(|k| cross[c][k] / auto[c][k].max(1e-9) * wide(i[c][k])).collect())
            .collect();
        let mut ratio: Vec<f64> = (0..2)
            .flat_map(|c| {
                let music = &music;
                (0..BINS).map(move |k| {
                    let g = music[c][k];
                    if g == C64::default() {
                        f64::from(f[c][k].re)
                    } else {
                        (wide(f[c][k]) / g).re
                    }
                })
            })
            .collect();
        ratio.sort_by(f64::total_cmp);
        let ride = (ratio[BINS - 1] + ratio[BINS]) / 2.0;
        for c in 0..2 {
            let mut res: Vec<C64> = (0..BINS).map(|k| wide(f[c][k]) - music[c][k] * ride).collect();
            res[0].im = 0.0;
            res[BINS - 1].im = 0.0;
            let mut frame = vec![0.0; N];
            c2r.process(&mut res, &mut frame).expect("ifft");
            for j in 0..N {
                out[c][t * HOP + j] += frame[j] / N as f64 * f64::from(T.win[j]);
            }
        }
        for j in 0..N {
            norm[t * HOP + j] += f64::from(T.win[j] * T.win[j]);
        }
    }
    Audio(std::array::from_fn(|c| {
        (0..full.len())
            .map(|s| (out[c][s + N / 2] / norm[s + N / 2].max(1e-3)) as f32)
            .collect()
    }))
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

#[test]
fn numbers() {
    let dull = |x: &Audio| eq(x, &[band(Kind::HighShelf, 3000.0, -8.0), band(Kind::Bell, 1200.0, 5.0)]);
    let songs: [(&str, u64, fn(&Audio) -> Audio, u64); 3] = [
        ("reverb hidden", 11, bright, 11),
        ("reverb hidden own breath", 11, bright, 12),
        ("dull", 13, release, 11),
    ];
    for (name, seed, original, noise) in songs {
        let (inst, tone, _) = synth_song(60.0, seed);
        let it = track(&inst, false);
        let dry = mix(&tone, &breath_of(&tone, noise));
        let truth = original(&dry);
        let full = mix(&inst, &truth);
        let old = before(&full, &inst);
        let new = separate(&full, &inst, &it).expect("separate").vocal;
        for (which, vocal, decay) in [
            ("truth", &truth, None),
            ("truth, decay 1.34", &truth, Some(1.34)),
            ("before", &old, None),
            ("before, decay 1.34", &old, Some(1.34)),
            ("after", &new, None),
        ] {
            let heard = track(vocal, true);
            let (bleed_db, bands) = if which.starts_with("truth") {
                (-120.0, vec![-120.0; 24])
            } else {
                meek_core::features::bleed(&heard, &it)
            };
            let mut r = profile(&heard, &it, bleed_db, Some(bands), None).expect("reference");
            if let Some(decay) = decay {
                if name != "dull" {
                    continue;
                }
                r.space.tail_rt60 = decay;
            }
            say(format!(
                "{name} | {which}: presence {:.2} reverb {:.2} decay {:.2}",
                r.presence_p10, r.space.tail_early, r.space.tail_rt60
            ));
            let yours = if name == "dull" { dull(&dry) } else { dry.clone() };
            let c = against(it.clone(), r, heard.k.clone(), yours);
            let recipe = c.rig.targets().expect("targets");
            let predicted = c.rig.report(&recipe).expect("report");
            let real = c.check(&recipe);
            say(format!(
                "{name} | {which}: recipe leaves {:?} predicted, {:?} really",
                left(&predicted),
                left(&real)
            ));
            if name == "dull" {
                for (kind, report) in [("predicted", &predicted), ("really", &real)] {
                    let fit = report.tone.fit.as_ref().expect("fit");
                    let by_band: Vec<String> = fit.by_band.iter().map(|b| format!("{:.1}/{:.1}", b[0], b[1])).collect();
                    say(format!(
                        "{name} | {which}: tone {kind} {:.3} to {:.3}, {}",
                        fit.before,
                        fit.after,
                        by_band.join(" ")
                    ));
                }
            }
        }
    }
}
