//! What a recording needs before it is mixed, whatever the original sounds like.

use std::ops::Range;

use rayon::prelude::*;
use realfft::RealFftPlanner;
use serde::{Deserialize, Serialize};

use crate::dsp::{Audio, C32, HOP, NB, SR};
use crate::features::Track;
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
    /// Whether the off-vocal is faintly in it, as from headphones, and how far what sounds between the lines is under the voice, in dB.
    /// None if nothing does. See `Pauses`.
    pub leaks: bool,
    pub noise: Option<f64>,
    /// By how many half tones it is higher than the original, if it is sung in another key. See `Notes::moved`.
    pub key: Option<f64>,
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
/// Says whether there was anything to turn off.
pub fn hush(vocal: &Audio, lines: &[[usize; 3]], gain: &mut [f32]) -> bool {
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
    let mut noisy = false;
    for (a, b) in runs(&quiet) {
        let (from, to) = (
            if a == 0 { 0 } else { a + AFTER },
            if b == level.len() { b } else { b.saturating_sub(BEFORE) },
        );
        if b - a < LONG || from >= to {
            continue;
        }
        noisy |= level[from..to].iter().any(|&l| l > DIGITAL);
        let (from, to) = (from * per_frame, (to * per_frame).min(gain.len()));
        for (j, g) in gain.iter_mut().enumerate().take(to).skip(from) {
            let falls = if a == 0 { 0.0 } else { 1.0 - (j - from + 1) as f32 / DOWN as f32 };
            let comes = if b == level.len() { 0.0 } else { 1.0 - (to - j) as f32 / UP as f32 };
            *g *= falls.max(comes).max(0.0);
        }
    }
    noisy
}

/// A rest of the original at least this long has a pause of the take in it, in frames. Before the first line and after the last,
/// the second one is enough.
const REST: usize = 80;
const EDGE: usize = 20;
/// The voice has sunk into what sounds in a rest anyway once it is this near to the quietest moment there, in dB.
const SUNK: f64 = 6.0;
/// The end of a reverb or an echo is no pause. It is this much quieter in its second half, in dB, while noise is even, and nothing in it
/// is further than this over the quietest moment.
const FALLS: f64 = 4.0;
const RIPPLES: f64 = 9.0;
/// A shorter pause than this says nothing, in frames.
const SHORT: usize = 10;
/// What this much of a pause has at its two ends, in frames, may still be the voice.
const ENDS: [usize; 2] = [5, 3];
/// Fewer frames than this say nothing about how loud a noise is.
const ENOUGH: usize = 30;
/// What is less than this far under the loud moments of the voice in a rest, in dB, is somebody singing there. Where music leaks in,
/// that is louder than noise, and the second one counts.
const SINGS: f64 = 20.0;
pub(crate) const OVER_MUSIC: f64 = 14.0;
/// `DIGITAL` in the numbers of a `Track`, which are 62 dB higher.
const NOTHING: f64 = DIGITAL + 62.0;

/// Music is looked for in pieces of 20 s, in frames, as the clocks of two devices drift apart.
const PIECE: usize = 2000;
/// The off-vocal in a take stands out this much and more, and at most 6.7 in 155 tries with real voices that had none.
const STANDS: f64 = 10.0;
/// So many samples are compared at a time, and at least so many times.
const BLOCK: usize = 4096;
const BLOCKS: usize = 10;
/// Between these frequencies, in Hz: headphones have hardly any bass, and an mp3 no treble.
const TOLD: [usize; 2] = [300, 8000];
/// The music may be this early or late in the take, in milliseconds, and `NEAR` samples to each side of that.
const LATE: [isize; 5] = [-120, -60, 0, 60, 120];
const NEAR: usize = 40 * SR / 1000;

/// Where a take has nothing to say about how it was sung, because the original rests: from where the voice has sunk into what sounds
/// there anyway to where it comes out of it again. In there lie noise, breaths, music from headphones and lines of your own, and
/// each of them reads as a reverb.
#[derive(Default)]
pub struct Pauses {
    /// From and to, in frames.
    all: Vec<Range<usize>>,
    level: Vec<f64>,
}

impl Pauses {
    /// `lines` are the original's, in frames.
    pub fn of(take: &Track, lines: &[[usize; 3]]) -> Pauses {
        let n = take.k.len();
        let mean = |a: usize, b: usize| db(take.k[a..b].iter().map(|&x| f64::from(x)).sum::<f64>() / (b - a) as f64);
        let level: Vec<f64> = (0..n)
            .map(|t| mean(t.saturating_sub(OVER / 2), (t + OVER / 2 + 1).min(n)))
            .collect();
        let ends = std::iter::once(0).chain(lines.iter().map(|line| line[2]));
        let nexts = lines.iter().map(|line| line[0]).chain([n]);
        let pause = |(end, next): (usize, usize)| {
            let next = next.min(n);
            let at_the_edge = end == 0 || next == n;
            if next < end + if at_the_edge { EDGE } else { REST } {
                return None;
            }
            let moments = (end..=next - EDGE).step_by(EDGE / 4);
            let floor = moments.map(|t| mean(t, t + EDGE)).fold(f64::INFINITY, f64::min);
            let sunk = |t: &usize| level[*t] <= floor + SUNK;
            let from = if end == 0 { 0 } else { (end..next).find(sunk)? };
            let to = if next == n { n } else { (from..next).rfind(sunk)? + 1 };
            let half = from.midpoint(to);
            let falls = next < n
                && to - from > SHORT
                && mean(from, half) - mean(half, to) > FALLS
                && level[from..to].iter().all(|&l| l <= floor + RIPPLES);
            (to - from > SHORT && !falls).then_some(from..to)
        };
        Pauses {
            all: ends.zip(nexts).filter_map(pause).collect(),
            level,
        }
    }

    /// Takes all that sounds in the pauses out of the numbers of a take. The sound keeps it, and so does what a compressor hears.
    pub fn silence(&self, take: &mut Track) {
        for t in self.all.iter().cloned().flatten() {
            take.k[t] = 0.0;
            take.bands[t] = [0.0; NB];
            take.mid[t] = 0.0;
            take.side[t] = 0.0;
            take.f0[t] = f32::NAN;
        }
    }

    /// How far what sounds in the pauses is under the loud moments of the voice, in dB. Somebody who sings there is no noise.
    pub fn noise(&self, is_music: bool) -> Option<f64> {
        let loud = percentile(&self.level, 95.0);
        let inside = self.all.iter().flat_map(|pause| {
            let level = &self.level[pause.start + ENDS[0]..pause.end - ENDS[1]];
            // Noise is even, and what is well over the quietest moment is a breath, or a note that dies away.
            let quietest = level.windows(EDGE).map(median).fold(f64::INFINITY, f64::min);
            let most = if is_music {
                loud - OVER_MUSIC
            } else {
                (loud - SINGS).min(quietest + SUNK)
            };
            level.iter().copied().filter(move |&l| l > NOTHING && l < most)
        });
        let heard: Vec<f64> = inside.collect();
        (heard.len() > ENOUGH).then(|| loud - median(&heard))
    }

    /// Whether the off-vocal can be heard in the pauses, however faintly.
    pub fn leak(&self, take: &Audio, inst: &Audio) -> bool {
        let pieces: Vec<usize> = (0..self.level.len()).step_by(PIECE).collect();
        pieces.into_par_iter().any(|a| self.stands(take, inst, a..a + PIECE) > STANDS)
    }

    /// How far the best place for the off-vocal stands out from all others, by its waves in the pauses between two frames. Every
    /// frequency counts the same, so that a hum or a loud bass has no more to say than the rest.
    fn stands(&self, take: &Audio, inst: &Audio, piece: Range<usize>) -> f64 {
        let starts = |pause: &Range<usize>| {
            let (from, to) = (pause.start.max(piece.start) * HOP, pause.end.min(piece.end) * HOP);
            (from..(to + 1).saturating_sub(BLOCK)).step_by(BLOCK / 2)
        };
        let blocks: Vec<usize> = self.all.iter().flat_map(starts).collect();
        if blocks.len() < BLOCKS {
            return 0.0;
        }
        let mut planner = RealFftPlanner::<f32>::new();
        let (forward, back) = (planner.plan_fft_forward(BLOCK), planner.plan_fft_inverse(BLOCK));
        let window: Vec<f32> = (0..BLOCK)
            .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / BLOCK as f32).cos())
            .collect();
        // None if it is as good as silent there.
        let spectrum = |x: &Audio, at: isize, least: f32| {
            let one = |side: &[f32], i: usize| at.checked_add_unsigned(i).and_then(|s| side.get(usize::try_from(s).ok()?)).copied();
            let mut wave: Vec<f32> = (0..BLOCK)
                .map(|i| x.0.iter().map(|side| one(side, i).unwrap_or(0.0)).sum::<f32>() / 2.0)
                .collect();
            if wave.iter().map(|v| v * v).sum::<f32>() < least * least * BLOCK as f32 {
                return None;
            }
            wave.iter_mut().zip(&window).for_each(|(v, w)| *v *= w);
            let mut out = forward.make_output_vec();
            forward.process(&mut wave, &mut out).ok().map(|()| out)
        };
        let bins = TOLD.map(|hz| hz * BLOCK / SR);
        let mut sums = LATE.map(|_| (vec![C32::default(); BLOCK / 2 + 1], 0));
        for at in blocks {
            let Some(voice) = spectrum(take, at as isize, 1e-7) else { continue };
            for ((sum, count), late) in sums.iter_mut().zip(LATE) {
                let Some(music) = spectrum(inst, at as isize - late * (SR / 1000) as isize, 1e-5) else {
                    continue;
                };
                *count += 1;
                for k in bins[0] + 1..=bins[1] {
                    let both = voice[k] * music[k].conj();
                    sum[k] += both / both.norm().max(1e-30);
                }
            }
        }
        let best = |(mut sum, count): (Vec<C32>, usize)| {
            let mut lags = back.make_output_vec();
            if count < BLOCKS || back.process(&mut sum, &mut lags).is_err() {
                return 0.0;
            }
            let usual = (lags.iter().map(|v| v * v).sum::<f32>() / BLOCK as f32).sqrt();
            let near = lags[..=NEAR].iter().chain(&lags[BLOCK - NEAR..]);
            f64::from(near.fold(0f32, |top, v| top.max(v.abs())) / usual)
        };
        sums.into_iter().map(best).fold(0.0, f64::max)
    }
}
