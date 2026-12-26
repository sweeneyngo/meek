//! What a recording needs before it is mixed, whatever the original sounds like.

use serde::{Deserialize, Serialize};

use crate::dsp::{Audio, HOP, SR};
use crate::sound::{MS, amp};
use crate::stats::{db, median, percentile, runs};

/// One side this far under the other has nothing of the voice, in dB. From the second one on, a voice leans.
const ONE_SIDE: f64 = 20.0;
const LEANS: f64 = 1.5;

/// Where a voice was in its file, if not in the middle.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Aside {
    OneSide,
    Leaning,
}

/// What only the file of a take tells, before anything is done to it. Whoever takes one in writes it down, because the sound that is
/// kept is at its place and in the middle by then. The default is a take that nobody looked at.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Found {
    /// Not so for a take that an older meek heard, or a whole mix. Then nothing below means anything.
    pub looked: bool,
    /// Where it was too loud for its file, in seconds from the start of the file.
    pub clipped: Vec<f64>,
    /// Whether it was clipped before it became this file.
    pub flat: bool,
    pub aside: Option<Aside>,
    /// By how many samples it was moved to its place, and how far it was from there, moved or not.
    pub moved: isize,
    pub off: isize,
    /// The sample of the song where it stops in the middle of a note.
    pub cut_off: Option<usize>,
    /// How much of the off-vocal is in it, from 0 to 1. None if there was no off-vocal to look for.
    pub music: Option<f64>,
    /// Whether no place in the song fits it well.
    pub nowhere: bool,
    /// Whether it looks rendered from the start of the song.
    pub from_start: bool,
}

/// Puts a voice into the middle that was recorded on one side of a stereo file only, or louder on one side. Which of the two it was.
pub fn centred(vocal: &mut Audio) -> Option<Aside> {
    let [left, right] = vocal.0.each_ref().map(|side| db(side.iter().map(|v| f64::from(v * v)).sum()));
    let apart = left - right;
    if apart.abs() >= ONE_SIDE {
        let from = usize::from(right > left);
        vocal.0[1 - from] = vocal.0[from].clone();
        return Some(Aside::OneSide);
    }
    if apart.abs() < LEANS {
        return None;
    }
    for (side, by) in vocal.0.iter_mut().zip([-apart / 2.0, apart / 2.0]) {
        let gain = amp(by) as f32;
        side.iter_mut().for_each(|x| *x *= gain);
    }
    Some(Aside::Leaning)
}

/// How long a voice takes to fade out that is cut off, in samples.
const FADE: usize = SR / 5;
/// What is this far under the voice as a whole where a recording ends is no note, in dB.
const ENDED: f64 = 15.0;

/// Fades a voice out whose recording ends at sample `end` while it still sings. Whether it does.
pub fn faded(vocal: &mut Audio, end: usize) -> bool {
    let end = end.min(vocal.len());
    let power = |from: usize| {
        db(vocal
            .0
            .iter()
            .flat_map(|side| &side[from..end])
            .map(|v| f64::from(v * v))
            .sum::<f64>()
            / (end - from).max(1) as f64)
    };
    if end < FADE || power(end - HOP) < power(0) - ENDED {
        return false;
    }
    for side in &mut vocal.0 {
        for (i, x) in side[end - FADE..end].iter_mut().enumerate() {
            *x *= (0.5 + 0.5 * (std::f32::consts::PI * (i + 1) as f32 / FADE as f32).cos()).max(0.0);
        }
    }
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

/// The top of a voice is this much of its highest peak and more, and it is there for less than this share of the time: 0.0011 in 39
/// real recordings, and 0.02 in one that was clipped. A clipped voice made into an mp3 is there for 0.03.
const HIGH: f32 = 0.9;
const RARE: usize = 200;

/// Whether a voice stays at its top far too often. What makes a file small moves every sample a little, so there `clipped` finds
/// nothing.
pub fn flat_topped(vocal: &Audio) -> bool {
    let top = vocal.0.iter().flatten().fold(0f32, |top, v| top.max(v.abs()));
    let high = vocal.0.iter().flatten().filter(|v| v.abs() > HIGH * top).count();
    top > 0.0 && high * RARE > 2 * vocal.len()
}

/// The level of a take is read over this many frames, half a tenth of a second.
const OVER: usize = 5;
/// How far over the quiet of the room a sound is, and how far under the loud moments of the voice, in dB.
const OVER_NOISE: f64 = 8.0;
const UNDER_VOICE: f64 = 12.0;
/// A program writes this, a room is never so quiet, in dB.
const DIGITAL: f64 = -100.0;
/// The quiet moments of a recording are its noise if they are as alike as this, in dB. Those of a voice are further apart.
const ALIKE: f64 = 3.0;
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
    // Digital silence before and after the lines says nothing about the room they were sung in.
    let heard: Vec<f64> = level.iter().copied().filter(|&l| l > DIGITAL).collect();
    let steady = percentile(&heard, 10.0) - percentile(&heard, 2.0) < ALIKE;
    let least = (percentile(if steady { &heard } else { &level }, 10.0) + OVER_NOISE).min(loud - UNDER_VOICE);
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
        noise.extend(level[from..to].iter().filter(|&&l| l > DIGITAL));
        let (from, to) = (from * per_frame, (to * per_frame).min(gain.len()));
        for (j, g) in gain.iter_mut().enumerate().take(to).skip(from) {
            let falls = if a == 0 { 0.0 } else { 1.0 - (j - from + 1) as f32 / DOWN as f32 };
            let comes = if b == level.len() { 0.0 } else { 1.0 - (to - j) as f32 / UP as f32 };
            *g *= falls.max(comes).max(0.0);
        }
    }
    loud - median(&noise)
}
