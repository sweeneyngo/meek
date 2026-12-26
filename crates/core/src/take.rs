//! What a recording needs before it is mixed, whatever the original sounds like.

use crate::dsp::{Audio, HOP};
use crate::sound::MS;
use crate::stats::{db, median, percentile, runs};

/// One side this far under the other has nothing of the voice, in dB.
const ONE_SIDE: f64 = 20.0;

/// Puts a voice that was recorded on one side of a stereo file only into the middle. Whether it was one.
pub fn centred(vocal: &mut Audio) -> bool {
    let [left, right] = vocal.0.each_ref().map(|side| db(side.iter().map(|v| f64::from(v * v)).sum()));
    if (left - right).abs() < ONE_SIDE {
        return false;
    }
    let from = usize::from(right > left);
    vocal.0[1 - from] = vocal.0[from].clone();
    true
}

/// As many samples as this at the very same height, this near the top, are a peak that was cut off.
const FLAT: usize = 3;
const NEAR_TOP: f32 = 0.8;
/// Cuts less than this many seconds apart are one place.
const ONE_PLACE: f64 = 0.1;

/// Where a recording was too loud for its file, in seconds. `vocal` has to be as it is in the file, `rate` samples a second: at
/// any other rate a cut is no longer flat.
pub fn clipped(vocal: &Audio, rate: f64) -> Vec<f64> {
    let top = vocal.0.iter().flatten().fold(0f32, |top, v| top.max(v.abs()));
    let mut all: Vec<f64> = Vec::new();
    for side in &vocal.0 {
        let flat = |w: &[f32]| w[0].abs() > NEAR_TOP * top && w.iter().all(|v| *v == w[0]);
        all.extend(
            side.windows(FLAT)
                .enumerate()
                .filter(|(_, w)| flat(w))
                .map(|(s, _)| s as f64 / rate),
        );
    }
    all.sort_by(f64::total_cmp);
    let mut last = f64::NEG_INFINITY;
    all.retain(|&at| std::mem::replace(&mut last, at) + ONE_PLACE < at);
    all
}

/// The level of a take is read over this many frames, half a tenth of a second.
const OVER: usize = 5;
/// How far over the quiet of the room a sound is, and how far under the loud moments of the voice, in dB.
const OVER_NOISE: f64 = 8.0;
const UNDER_VOICE: f64 = 12.0;
/// How long nobody has to sing, in frames, and how much of the quiet is left after a line and before the next.
const LONG: usize = 100;
const AFTER: usize = 25;
const BEFORE: usize = 15;
/// How long it takes to fall silent and to come back, in milliseconds.
const DOWN: usize = 250;
const UP: usize = 100;

/// Turns a take off where neither it nor the original sings for a while, in `gain`, which has a value for every millisecond.
/// A chain lifts the noise of a room by as much as the voice, and between the lines nothing covers it. `lines` are the
/// original's, in frames: a quiet word may be hidden in one, so nothing there is touched.
/// Says how far under the loud moments of the voice that noise is, in dB: under the words it stays. NaN if there was none to
/// turn off.
pub fn hush(vocal: &Audio, lines: &[[usize; 3]], gain: &mut [f32]) -> f64 {
    let [left, right] = &vocal.0;
    let power = |(l, r): (&[f32], &[f32])| l.iter().chain(r).map(|v| f64::from(v * v)).sum::<f64>() / (2 * HOP) as f64;
    let frames: Vec<f64> = left.chunks(HOP).zip(right.chunks(HOP)).map(power).collect();
    let near = |t: usize| &frames[t.saturating_sub(OVER / 2)..(t + OVER / 2 + 1).min(frames.len())];
    let level: Vec<f64> = (0..frames.len())
        .map(|t| db(near(t).iter().sum::<f64>() / near(t).len() as f64))
        .collect();
    let loud = percentile(&level, 95.0);
    let least = (percentile(&level, 10.0) + OVER_NOISE).min(loud - UNDER_VOICE);
    let sings = |t: usize| lines.iter().any(|&[a, b, _]| (a..b).contains(&t));
    let quiet: Vec<bool> = (0..level.len()).map(|t| level[t] < least && !sings(t)).collect();
    let per_frame = HOP / MS;
    let mut noise: Vec<f64> = Vec::new();
    for (a, b) in runs(&quiet) {
        let (from, to) = (
            if a == 0 { 0 } else { a + AFTER },
            if b == level.len() { b } else { b.saturating_sub(BEFORE) },
        );
        if b - a < LONG || from >= to {
            continue;
        }
        noise.extend(&level[from..to]);
        let (from, to) = (from * per_frame, (to * per_frame).min(gain.len()));
        for (j, g) in gain.iter_mut().enumerate().take(to).skip(from) {
            let falls = if a == 0 { 0.0 } else { 1.0 - (j - from + 1) as f32 / DOWN as f32 };
            let comes = if b == level.len() { 0.0 } else { 1.0 - (to - j) as f32 / UP as f32 };
            *g *= falls.max(comes).max(0.0);
        }
    }
    loud - median(&noise)
}
