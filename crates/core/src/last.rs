//! The last step: the voice and the off-vocal become one song, as loud as the original and safe for a file.

use rayon::prelude::*;

use crate::dsp::{Audio, EAR, Filter, SR, par_chunks};
use crate::sound::{MS, amp};
use crate::stats::{db, median, percentile};

/// The highest a finished song goes, between its samples too, in dB. What makes an mp3 of it needs the room.
const CEILING: f64 = -1.0;
/// How far the limiter may turn the song down for longer than a twentieth of the time, in dB. More than that and it is heard
/// at work, so the song ends quieter instead.
const DEEPEST: f64 = 3.0;
const SELDOM: usize = 20;
/// Nor for longer than this at once, in milliseconds: the music would duck under one long loud note.
const AT_ONCE: usize = 400;
/// The limiter begins to turn down this many milliseconds before a peak.
const AHEAD: usize = 3;
/// How fast it lets go again, in milliseconds.
const RELEASE_MS: f64 = 60.0;

/// Milliseconds in one step of a loudness meter, and steps in what it reads at once.
const STEP: usize = 100;
const STEPS: usize = 4;
/// Nothing this quiet counts for the loudness, in LUFS, and nothing this far under the rest of the song, in LU.
const SILENCE: f64 = -70.0;
const UNDER: f64 = 10.0;
/// What makes 0 LUFS of a loud tone, says BS.1770.
const OFFSET: f64 = -0.691;

pub struct Finished {
    pub song: Audio,
    /// In LUFS. Under the goal where the song had too little room.
    pub loudness: f64,
    /// The highest peak in dB, between the samples too.
    pub peak: f64,
    /// What the limiter did at the start of every millisecond.
    pub gain: Vec<f32>,
}

/// How loud a song is all in all, in LUFS, the way a streaming site counts it.
pub fn loudness(x: &Audio) -> f64 {
    gated(&heard(x), |_| 1.0)
}

/// The power that an ear hears in each millisecond, both sides together.
fn heard(x: &Audio) -> Vec<f64> {
    let sides: Vec<Vec<f64>> = x.0.par_iter().map(|side| weighed(side)).collect();
    sides[0].iter().zip(&sides[1]).map(|(l, r)| l + r).collect()
}

fn weighed(side: &[f32]) -> Vec<f64> {
    let [mut shelf, mut cut] = EAR.map(Filter::new);
    let power = |part: &[f32]| part.iter().map(|&v| cut.next(shelf.next(f64::from(v))).powi(2)).sum::<f64>() / MS as f64;
    side.chunks(MS).map(power).collect()
}

/// The loudness of what is heard once every millisecond of it is turned by `gain`.
fn gated(heard: &[f64], gain: impl Fn(usize) -> f64) -> f64 {
    let power = |j: usize| (j * STEP..(j + 1) * STEP).map(|m| heard[m] * gain(m).powi(2)).sum::<f64>() / STEP as f64;
    let steps: Vec<f64> = (0..heard.len() / STEP).map(power).collect();
    let blocks: Vec<f64> = steps.windows(STEPS).map(|w| w.iter().sum::<f64>() / STEPS as f64).collect();
    let over = |floor: f64| {
        let kept: Vec<f64> = blocks.iter().copied().filter(|&p| OFFSET + 10.0 * p.log10() > floor).collect();
        OFFSET + 10.0 * (kept.iter().sum::<f64>() / kept.len() as f64).log10()
    };
    let all = over(SILENCE);
    if all.is_nan() { f64::NEG_INFINITY } else { over(all - UNDER) }
}

/// How many values the sound between two samples is worked out from. With 12, the highest treble of a bright song came out up to
/// 2 dB too low at 20 kHz, and its peaks over the ceiling.
const TAPS: usize = 32;

/// The sound a quarter, a half and three quarters of the way from one sample to the next.
fn between() -> [[f32; TAPS]; 3] {
    use std::f64::consts::PI;
    [1.0, 2.0, 3.0].map(|quarter| {
        std::array::from_fn(|n| {
            let t = n as f64 - (TAPS / 2 - 1) as f64 - quarter / 4.0;
            ((PI * t).sin() / (PI * t) * (0.5 + 0.5 * (PI * t / (TAPS / 2) as f64).cos())) as f32
        })
    })
}

/// The highest that either side gets in each millisecond, between its samples too.
fn peaks(x: &Audio) -> Vec<f32> {
    let taps = between();
    let before = TAPS / 2 - 1;
    let of = |side: &[f32], j: usize| {
        // The millisecond itself, and what its first and its last sample need beside them.
        let mut near = [0f32; MS + TAPS];
        for (n, v) in near.iter_mut().enumerate() {
            *v = (j * MS + n).checked_sub(before).and_then(|s| side.get(s)).copied().unwrap_or(0.0);
        }
        let mut top = near[before..before + MS].iter().fold(0f32, |top, v| top.max(v.abs()));
        for part in &taps {
            let mut sum = [0f32; MS];
            for (n, h) in part.iter().enumerate() {
                sum.iter_mut().zip(&near[n..]).for_each(|(s, v)| *s += h * v);
            }
            top = sum.iter().fold(top, |top, v| top.max(v.abs()));
        }
        top
    };
    let all = par_chunks(x.len().div_ceil(MS), |r| {
        r.map(|j| of(&x.0[0], j).max(of(&x.0[1], j))).collect::<Vec<f32>>()
    });
    all.concat()
}

/// What keeps a song that is turned up by `drive` under the ceiling, for the start of every millisecond and for its end. It is
/// all the way down before a peak comes, in a straight line, so that nothing crackles.
fn limiter(peaks: &[f32], drive: f64) -> Vec<f32> {
    let room = amp(CEILING) / drive;
    let hold = (-1.0 / RELEASE_MS).exp();
    let mut now = 1.0;
    let held: Vec<f64> = (0..=peaks.len())
        .map(|j| {
            let near = &peaks[j.saturating_sub(1)..(j + AHEAD + 1).min(peaks.len())];
            let want = (room / f64::from(near.iter().copied().fold(1e-9, f32::max))).min(1.0);
            now = if want < now { want } else { hold * now + (1.0 - hold) * want };
            now
        })
        .collect();
    let mean = |some: &[f64]| (some.iter().sum::<f64>() / some.len() as f64) as f32;
    (0..held.len()).map(|j| mean(&held[j.saturating_sub(AHEAD)..=j])).collect()
}

/// Whether the limiter works so hard that it can be heard.
fn strains(gain: &[f32]) -> bool {
    let deep = amp(-DEEPEST) as f32;
    let mut stretches = gain.split(|&g| g >= deep).map(<[f32]>::len);
    gain.iter().filter(|&&g| g < deep).count() * SELDOM > gain.len() || stretches.any(|long| long > AT_ONCE)
}

/// How far to turn the song up, and what the limiter does then: as near to `goal` as it gets without straining.
fn driven(heard: &[f64], peaks: &[f32], goal: f64) -> (f64, Vec<f32>) {
    let with = |up: f64| (amp(up), limiter(peaks, amp(up)));
    let needs = goal - gated(heard, |_| 1.0);
    if !needs.is_finite() {
        return with(0.0);
    }
    // Turned up by this much, the highest peak just reaches the ceiling. Up to there the limiter has nothing to do.
    let free = CEILING - 2.0 * db(f64::from(peaks.iter().copied().fold(0.0, f32::max)));
    if needs <= free {
        return with(needs);
    }
    let fits = |(drive, gain): &(f64, Vec<f32>)| {
        let middle = |j: usize| drive * f64::from(gain[j] + gain[j + 1]) / 2.0;
        !strains(gain) && gated(heard, middle) <= goal
    };
    // So `free` always fits, and it is too quiet. All of this goes by the millisecond, and one try costs next to nothing beside
    // a run over the sound.
    let (mut low, mut high) = (free, needs + 12.0);
    for _ in 0..16 {
        let middle = (low + high) / 2.0;
        if fits(&with(middle)) { low = middle } else { high = middle }
    }
    with(low)
}

/// Adds the music, `sits` dB from how loud its file is, to a voice that is at its place in the song, and brings both to `goal`,
/// in LUFS.
pub fn finish(voice: Audio, music: &Audio, sits: f64, goal: f64) -> Finished {
    let mut song = voice;
    let turned = amp(sits) as f32;
    let length = song.len().max(music.len());
    song.0.par_iter_mut().zip(&music.0).for_each(|(side, music)| {
        side.resize(length, 0.0);
        side.iter_mut().zip(music).for_each(|(s, m)| *s += m * turned);
    });
    let (drive, gain) = driven(&heard(&song), &peaks(&song), goal);
    song.0.par_iter_mut().for_each(|side| {
        for (part, ends) in side.chunks_mut(MS).zip(gain.windows(2)) {
            let [from, to] = [ends[0], ends[1]].map(|g| f64::from(g) * drive);
            for (i, x) in part.iter_mut().enumerate() {
                *x = (f64::from(*x) * (from + (to - from) * i as f64 / MS as f64)) as f32;
            }
        }
    });
    Finished {
        loudness: loudness(&song),
        peak: 2.0 * db(f64::from(peaks(&song).into_iter().fold(0.0, f32::max))),
        song,
        gain,
    }
}

/// How long the stretches are over which the off-vocal is looked for in the song, in samples.
const STRETCH: usize = SR / 10;
/// A voice this far under its loud moments isn't singing, in dB.
const UNSUNG: f64 = 20.0;

/// How much louder the off-vocal is inside the full song than in its own file, in dB, while the original sings. The two are
/// seldom alike: a song that was pressed loud turns its music down under the voice, and an off-vocal may come from elsewhere.
/// `voice` is what is left of `full` without `music`, and all three start together.
pub fn sits(full: &Audio, voice: &Audio, music: &Audio) -> f64 {
    let length = full.len().min(voice.len()).min(music.len());
    let stretch = |n: usize| {
        let (mut sung, mut both, mut own) = (0.0, 0.0, 0.0);
        for ((f, v), m) in full.0.iter().zip(&voice.0).zip(&music.0) {
            for s in n * STRETCH..(n + 1) * STRETCH {
                let [f, v, m] = [f[s], v[s], m[s]].map(f64::from);
                sung += v * v;
                both += (f - v) * m;
                own += m * m;
            }
        }
        (db(sung / STRETCH as f64), both / own)
    };
    let all: Vec<(f64, f64)> = (0..length / STRETCH).into_par_iter().map(stretch).collect();
    let least = percentile(&all.iter().map(|s| s.0).collect::<Vec<_>>(), 95.0) - UNSUNG;
    // Where the off-vocal is silent, nothing says how loud it is.
    let gains = all.iter().filter(|(sung, gain)| *sung > least && gain.is_finite());
    let gain = median(&gains.map(|s| s.1).collect::<Vec<_>>());
    if gain > 0.0 { 2.0 * db(gain) } else { 0.0 }
}
