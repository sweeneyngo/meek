#![allow(dead_code, clippy::all)]
pub mod common;
pub mod songs;
pub mod kitchen;
pub mod store;
pub mod versions;
pub mod wild;

use meek_core::dsp::{Audio, SR};
use meek_core::stats::db;

pub fn ridden(x: &Audio, ride: impl Fn(usize) -> f64) -> Audio {
    Audio(
        x.0.clone()
            .map(|ch| ch.iter().enumerate().map(|(s, &v)| (f64::from(v) * ride(s)) as f32).collect()),
    )
}

/// How far `got` is from `want`, in dB under `want`.
pub fn error_db(got: &Audio, want: &Audio) -> f64 {
    let (mut error, mut own) = (0.0, 0.0);
    for c in 0..2 {
        for s in 0..want.len().min(got.len()) {
            let (v, t) = (f64::from(got.0[c][s]), f64::from(want.0[c][s]));
            error += (v - t) * (v - t);
            own += t * t;
        }
    }
    db(error) - db(own)
}

/// What is left of the music where nobody sings, under the music there. `truth` is the voice.
pub fn rests_db(got: &Audio, inst: &Audio, truth: &Audio) -> f64 {
    let n = truth.len();
    let (mut left, mut music) = (0.0, 0.0);
    let hop = SR / 20;
    for a in (0..n - hop).step_by(hop) {
        let block = |x: &Audio| -> f64 {
            (0..2)
                .flat_map(|c| x.0[c][a..a + hop].iter())
                .map(|&v| f64::from(v) * f64::from(v))
                .sum()
        };
        let quiet = (a.saturating_sub(1500)..(a + hop + 1500).min(n)).all(|s| f64::from(truth.0[0][s]).abs() < 1e-5 && f64::from(truth.0[1][s]).abs() < 1e-5);
        if quiet {
            left += block(got);
            music += block(inst);
        }
    }
    if music > 0.0 { db(left) - db(music) } else { f64::NAN }
}

/// The error of `got`, in dB under the music: what is left of the music, sung or not.
pub fn left_db(got: &Audio, want: &Audio, inst: &Audio) -> f64 {
    let (mut error, mut own) = (0.0, 0.0);
    for c in 0..2 {
        for s in 0..want.len().min(got.len()) {
            let (v, t) = (f64::from(got.0[c][s]), f64::from(want.0[c][s]));
            error += (v - t) * (v - t);
            own += f64::from(inst.0[c][s]).powi(2);
        }
    }
    db(error) - db(own)
}

/// What is left of the music in every third octave from 100 Hz to 13 kHz, in dB under the music there: the mean and the worst.
pub fn bands_db(got: &Audio, want: &Audio, inst: &Audio) -> (f64, f64) {
    use meek_core::dsp::{NB, T};
    use meek_core::features::track;
    let n = got.len().min(want.len()).min(inst.len());
    let wrong = Audio(std::array::from_fn(|c| (0..n).map(|s| got.0[c][s] - want.0[c][s]).collect()));
    let sum = |x: &Audio| -> [f64; NB] {
        let t = track(x, false);
        std::array::from_fn(|b| t.bands.iter().map(|r| f64::from(r[b])).sum())
    };
    let (e, m) = (sum(&wrong), sum(inst));
    let all: Vec<f64> = (0..NB).filter(|&b| (100.0..=13000.0).contains(&T.centers[b])).map(|b| db(e[b]) - db(m[b])).collect();
    (all.iter().sum::<f64>() / all.len() as f64, all.iter().copied().fold(f64::NEG_INFINITY, f64::max))
}
pub mod real;
