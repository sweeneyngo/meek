//! Words that jump out of their line, or drop under it. A match sets each line as a whole, and a compressor only takes the edge off, so
//! one word that you shouted stays too loud.

use crate::dsp::FPS;
use crate::stats::{db, median, percentile, runs};

/// How loud a word is, is the mean over this many frames to each side.
const WORD: usize = 10;
/// The middle of a line is that of its moments that are less than this far under the middle of all of them, in dB.
const SUNG: f64 = 15.0;
/// Moments further than this under the middle of their line are breath, gaps and ends of words, in dB. They go with the words beside
/// them.
const SOFT: f64 = 12.0;
/// A word is fine wherever the original's are but for the loudest and the quietest of them, in percent, and at least this far from
/// the middle of its line, in dB. A song that was pressed flat asks for no voice that is as flat.
const USUAL: [f64; 2] = [15.0, 85.0];
const FREE: f64 = 3.0;
/// It is fine as well where the original does the same this many frames before or after, down to so many dB under the middle.
const NEAR: usize = 15;
const LEAST: f64 = -15.0;
/// The most that a word is turned by, in dB.
const MOST: f64 = 6.0;
/// A line is evened from so many frames before it to so many after it, because you may hold its last word.
const BEFORE: usize = 10;
const AFTER: usize = 40;
/// In a rest of this many frames and more nothing is turned, but for so many at its two ends.
const REST: usize = 50;
const FADE: usize = 25;
/// Over this many frames to each side a word is turned slowly, and so is what a line gets back for it.
const SLOW: usize = 8;
const SLOWER: usize = 10;
/// It takes so many frames of singing to tell how much a voice goes up and down.
const ENOUGH: usize = 500;
/// A word that is turned by this much was far off, in dB, and it is worth a line from this share of the time on.
const FAR: f64 = 3.0;
const OFTEN: f64 = 0.1;

/// What evens out the words of a voice.
#[derive(Default)]
pub struct Words {
    /// In dB by the frame. Empty if you sing too little to tell.
    pub gain: Vec<f64>,
    /// The second where a word is turned the most, if many were far off.
    pub told: Option<f64>,
}

impl Words {
    /// `yours` is how loud your voice is by the frame, once it went through its chain, and `lines` are the `original`'s, with whether
    /// you sing them. Every line stays as loud as it is.
    pub fn of(original: &[f32], yours: &[f32], lines: &[([usize; 3], bool)]) -> Words {
        let n = original.len().min(yours.len());
        let lines: Vec<([usize; 3], bool)> = lines.iter().copied().filter(|([a, _, end], _)| a < end && *end <= n).collect();
        // Each with where it ends for good: before the next, whether you sing that one or not.
        let sung: Vec<([usize; 3], usize)> = (0..lines.len())
            .filter(|&i| lines[i].1)
            .map(|i| {
                (
                    lines[i].0,
                    (lines[i].0[2] + AFTER).min(lines.get(i + 1).map_or(n, |next| next.0[0])),
                )
            })
            .collect();
        let time: usize = sung.iter().map(|([a, _, end], _)| end - a).sum();
        if time < ENOUGH {
            return Words::default();
        }
        let [original, level] = [original, yours].map(|k| words(&k[..n]));
        let away = lines.iter().flat_map(|&([a, _, end], _)| {
            let line = &original[a..end];
            let on = over(line, SOFT);
            let middle = median(&on);
            on.into_iter().map(move |l| l - middle)
        });
        let away: Vec<f64> = away.collect();
        let range = [percentile(&away, USUAL[0]).min(-FREE), percentile(&away, USUAL[1]).max(FREE)];

        let mut gain = vec![None; n];
        for &([a, _, end], to) in &sung {
            let from = a.saturating_sub(BEFORE);
            let [theirs, own] = [&original, &level].map(|level| {
                let middle = median(&over(&level[a..end], SUNG));
                level[from..to].iter().map(|l| l - middle).collect::<Vec<_>>()
            });
            let back = evened(&theirs, &own, range);
            let known: Vec<f64> = back.iter().copied().flatten().collect();
            let middle = if known.is_empty() { 0.0 } else { median(&known) };
            for (at, back) in gain[from..to].iter_mut().zip(back) {
                *at = back.map(|by| (by - middle).clamp(-MOST, MOST)).or(*at);
            }
        }
        let mut gain = slowly(&joined(&gain, REST), SLOW);

        // Loud words that are turned down would take their whole line down.
        let mut lost = vec![None; n];
        for &([a, _, _], to) in &sung {
            let power = |by: &dyn Fn(usize) -> f64| (a..to).map(|t| f64::from(yours[t]) * by(t)).sum::<f64>();
            let less = db(power(&|_| 1.0)) - db(power(&|t| 10f64.powf(gain[t] / 10.0)));
            lost[a..to].fill(Some(less));
        }
        let lost = slowly(&joined(&lost, usize::MAX), SLOWER);
        gain.iter_mut().zip(lost).for_each(|(gain, lost)| *gain += lost);

        let turned = sung.iter().flat_map(|&([a, _, end], _)| a..end).filter(|&t| gain[t].abs() > FAR);
        let often = turned.clone().count() as f64 > OFTEN * time as f64;
        let most = turned.max_by(|&a, &b| gain[a].abs().total_cmp(&gain[b].abs()));
        Words {
            told: most.filter(|_| often).map(|t| t as f64 / FPS),
            gain,
        }
    }
}

/// How loud a voice is around each frame, in dB.
fn words(k: &[f32]) -> Vec<f64> {
    slowly(&k.iter().map(|&x| f64::from(x)).collect::<Vec<_>>(), WORD)
        .into_iter()
        .map(db)
        .collect()
}

/// The moments that are less than `under` dB under the middle of all of them.
fn over(level: &[f64], under: f64) -> Vec<f64> {
    let least = median(level) - under;
    level.iter().copied().filter(|&l| l > least).collect()
}

/// How far each moment of a line has to go back, in dB. None for one that is no word. Both voices are from the middle of the line.
fn evened(theirs: &[f64], own: &[f64], [low, high]: [f64; 2]) -> Vec<Option<f64>> {
    let near = |t: usize| theirs[t.saturating_sub(NEAR)..(t + NEAR + 1).min(theirs.len())].iter().copied();
    let back = |(t, &is): (usize, &f64)| {
        let most = near(t).fold(high, f64::max);
        let least = near(t).fold(f64::INFINITY, f64::min).max(LEAST).min(low);
        (is > -SOFT).then(|| (is.clamp(least, most) - is).clamp(-MOST, MOST))
    };
    own.iter().enumerate().map(back).collect()
}

/// `known` with its gaps filled: in a straight line, and one of `rest` frames and more has nothing in the middle.
fn joined(known: &[Option<f64>], rest: usize) -> Vec<f64> {
    let mut out: Vec<f64> = known.iter().map(|x| x.unwrap_or(0.0)).collect();
    let gaps: Vec<bool> = known.iter().map(Option::is_none).collect();
    for (a, b) in runs(&gaps) {
        let from = a.checked_sub(1).map_or(0.0, |t| out[t]);
        let to = out.get(b).copied().unwrap_or(0.0);
        for (i, x) in out[a..b].iter_mut().enumerate() {
            let [after, before] = [i + 1, b - a - i].map(|far| far as f64);
            *x = if b - a < rest {
                (from * before + to * after) / (after + before)
            } else {
                from * (1.0 - after / FADE as f64).max(0.0) + to * (1.0 - before / FADE as f64).max(0.0)
            };
        }
    }
    out
}

/// The mean over `half` frames to each side.
fn slowly(x: &[f64], half: usize) -> Vec<f64> {
    let mean = |t: usize| {
        let near = &x[t.saturating_sub(half)..(t + half + 1).min(x.len())];
        near.iter().sum::<f64>() / near.len() as f64
    };
    (0..x.len()).map(mean).collect()
}
