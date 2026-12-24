//! Songs of every kind, picked by a seed: pads or plucks, loops or not, more or less air and drums, and a voice with
//! more or less vibrato, breath, reverb and rests.
use std::f64::consts::PI;

use meek_core::dsp::{Audio, SR};
use meek_core::stats::db;

use crate::common::*;
use crate::songs::breath_of;

#[derive(Clone, Debug)]
pub struct Wild {
    pub seed: u64,
    pub rests: f64,
    pub line: f64,
    pub vibrato: f64,
    pub breath: f64,
    pub pads: f64,
    pub air: f64,
    pub drums: f64,
    pub looped: bool,
    pub bpm: f64,
    pub over: f64,
    pub verb: Option<(f64, f64)>,
    pub held: f64,
}

pub fn wild(seed: u64, rests: Option<f64>) -> Wild {
    let mut r = Rng::new(900_000 + seed);
    let picked = r.uniform(0.0, 0.3);
    Wild {
        seed,
        rests: rests.unwrap_or(picked),
        line: r.uniform(2.0, 6.0),
        vibrato: [0.0, 0.002, 0.01][r.next_u64() as usize % 3],
        breath: r.uniform(-40.0, -10.0),
        pads: r.uniform(0.0, 1.0),
        air: r.uniform(-50.0, -20.0),
        drums: r.uniform(0.0, 1.0),
        looped: r.uniform(0.0, 1.0) < 0.3,
        bpm: r.uniform(70.0, 160.0),
        over: r.uniform(-8.0, 5.0),
        verb: if r.uniform(0.0, 1.0) < 0.6 { Some((r.uniform(0.8, 3.0), r.uniform(-20.0, -8.0))) } else { None },
        held: r.uniform(0.0, 1.0),
    }
}

fn power(x: &Audio) -> f64 {
    let heard: Vec<f64> = x.0.iter().flatten().map(|&v| f64::from(v) * f64::from(v)).filter(|&p| p > 1e-10).collect();
    heard.iter().sum::<f64>() / heard.len().max(1) as f64
}

/// The music and the voice.
pub fn make(w: &Wild, seconds: f64) -> (Audio, Audio) {
    arranged(w, seconds, &|_, _| 1.0, &|_| true)
}

/// A song in parts of 8 s. In the first, and in one later on, nobody sings and only some instruments play.
pub fn in_parts(w: &Wild, seconds: f64) -> (Audio, Audio) {
    let mut r = Rng::new(330_000 + w.seed);
    let parts = (seconds / 8.0).ceil() as usize;
    let solo = 1 + r.next_u64() as usize % (parts - 1).max(1);
    let plays: Vec<[f64; 4]> = (0..parts)
        .map(|p| {
            let alone = p == 0 || p == solo;
            // Notes, bass, drums, air. Where nobody sings, one or two of them play.
            if !alone {
                return [1.0, 1.0, 1.0, 1.0];
            }
            let mut on = [0.0, 0.0, 0.0, 1e-3];
            on[r.next_u64() as usize % 3] = 1.0;
            if r.uniform(0.0, 1.0) < 0.4 {
                on[r.next_u64() as usize % 3] = 1.0;
            }
            on
        })
        .collect();
    let part = |t: f64| ((t / 8.0) as usize).min(parts - 1);
    arranged(w, seconds, &|which, t| plays[part(t)][which], &|t| !(part(t) == 0 || part(t) == solo))
}

fn arranged(w: &Wild, seconds: f64, plays: &(dyn Fn(usize, f64) -> f64 + Sync), sings: &(dyn Fn(f64) -> bool + Sync)) -> (Audio, Audio) {
    let mut rng = Rng::new(70_000 + w.seed);
    let n = (seconds * SR as f64) as usize;
    let up = |half: f64| 2f64.powf(half / 12.0);
    let beat = 60.0 / w.bpm;
    let bar = 4.0 * beat;
    let key = 110.0 * up(rng.uniform(0.0, 12.0).floor());
    let chords: Vec<[f64; 4]> = (0..4)
        .map(|_| {
            let root = key * up([0.0, 3.0, 5.0, 7.0, 8.0, 10.0][rng.next_u64() as usize % 6]);
            let third = if rng.uniform(0.0, 1.0) < 0.5 { 3.0 } else { 4.0 };
            [root, root * up(third), root * up(7.0), root * 2.0]
        })
        .collect();
    let round = 4.0 * bar;
    // A loop is one round of chords, over and over, to the sample.
    let long = (round * SR as f64) as usize;
    let chord = |t: f64| chords[(t / bar) as usize % 4];
    let m = if w.looped { long.min(n) } else { n };
    let mut inst = scale(&shaped_noise(&mut rng, m as f64 / SR as f64 + 0.001, 0.5, 1.0), w.air);
    for ch in &mut inst.0 {
        for (s, v) in ch.iter_mut().enumerate() {
            *v *= plays(3, s as f64 / SR as f64) as f32;
        }
    }
    for side in 0..2 {
        for note in 0..4 {
            let (tune, loud, start) = (1.0 + 0.002 * rng.normal(), rng.uniform(0.3, 1.0), rng.uniform(0.0, 6.0));
            let mut phase = start;
            for s in 0..m {
                let t = s as f64 / SR as f64;
                let f = chord(t)[note] * tune;
                phase += 2.0 * PI * f / SR as f64;
                let inside = t % bar;
                let fall = (-inside / (0.15 + 3.0 * w.pads * bar)).exp();
                let env = (inside / 0.02).min(1.0) * fall * ((bar - inside) / 0.02).min(1.0);
                let tone: f64 = (1..=10).filter(|&h| f64::from(h) * f < 14000.0).map(|h| (f64::from(h) * phase).sin() / f64::from(h)).sum();
                inst.0[side][s] += (0.03 * loud * env * tone * plays(0, t)) as f32;
            }
        }
    }
    let mut low = 0.0;
    let mut last = [0.0; 2];
    for s in 0..m {
        let t = s as f64 / SR as f64;
        let f = chord(t)[0] / 2.0;
        low += 2.0 * PI * f / SR as f64;
        let bass: f64 = (1..=4).map(|h| (f64::from(h) * low).sin() / f64::from(h * h)).sum::<f64>() * 0.06;
        let (since, half) = (t % beat, t % (beat / 2.0));
        let kick = 0.25 * w.drums * (-since / 0.12).exp() * (2.0 * PI * (55.0 * since + 3.0 * (1.0 - (-since / 0.03).exp()))).sin();
        let back = (t / beat) as usize % 2 == 1;
        for c in 0..2 {
            let hiss = rng.normal();
            let snare = if back { 0.10 * w.drums * (-since / 0.06).exp() * hiss } else { 0.0 };
            let hat = 0.03 * w.drums * (-half / 0.03).exp() * (hiss - last[c]);
            last[c] = hiss;
            inst.0[c][s] += (bass * plays(1, t) + (kick + snare + hat) * plays(2, t)) as f32;
        }
    }
    let inst = Audio(inst.0.map(|ch| (0..n).map(|s| ch[s % m]).collect()));
    let mut voice = vec![0f32; n];
    let gap = w.line * w.rests / (1.0 - w.rests);
    let mut at = 0.5 * gap;
    while at + 0.5 < seconds {
        let end = (at + w.line * rng.uniform(0.7, 1.3)).min(seconds);
        let mut start = at;
        while start < end - 0.1 {
            if !sings(start) || !sings((start + 2.0 * beat).min(end)) {
                start += 0.1;
                continue;
            }
            let beats = if rng.uniform(0.0, 1.0) < w.held { [2.0, 3.0, 4.0][rng.next_u64() as usize % 3] } else { [0.5, 1.0, 1.5][rng.next_u64() as usize % 3] };
            let mut stop = (start + beat * beats).min(end);
            while stop > start + 0.1 && !sings(stop) {
                stop -= 0.1;
            }
            let mut f0 = chord(start)[rng.next_u64() as usize % 4];
            while f0 < 190.0 {
                f0 *= 2.0;
            }
            while f0 > 520.0 {
                f0 /= 2.0;
            }
            let (loud, formant) = (rng.uniform(0.4, 1.0), rng.uniform(2200.0, 3400.0));
            let mut phase = 0.0;
            for s in (start * SR as f64) as usize..((stop * SR as f64) as usize).min(n) {
                let t = s as f64 / SR as f64;
                phase += 2.0 * PI * f0 * (1.0 + w.vibrato * (2.0 * PI * 5.5 * (t - start)).sin()) / SR as f64;
                let env = ((t - start) / 0.03).min(1.0) * ((stop - t) / 0.05).min(1.0);
                let tone: f64 = (1..24)
                    .map(f64::from)
                    .filter(|h| h * f0 < 15000.0)
                    .map(|h| (h * phase).sin() / h * (1.0 + 3.0 * (-(h * f0 - formant).powi(2) / 2e6).exp()))
                    .sum();
                voice[s] += (loud * env * tone) as f32;
            }
            start = stop;
        }
        at = end + gap * rng.uniform(0.7, 1.3);
    }
    let voice = Audio([voice.clone(), voice]);
    let air = breath_of(&voice, 1000 + w.seed);
    let air = scale(&air, w.breath + 10.0 * (power(&voice) / power(&air).max(1e-12)).log10());
    let voice = mix(&voice, &air);
    let voice = match w.verb {
        Some((long, wet)) => reverb(&voice, long, wet, 1 + w.seed, -4.0),
        None => voice,
    };
    let by = db(power(&inst)) - db(power(&voice)) + w.over;
    let voice = scale(&voice, by);
    let peak = |x: &Audio| x.0.iter().flatten().fold(0f32, |m, v| m.max(v.abs()));
    let room = -20.0 * f64::from(peak(&mix(&inst, &voice))).log10();
    (scale(&inst, room), scale(&voice, room))
}
