//! How loud the off-vocal is inside the original. Its own file is often louder or quieter, and many songs turn their music down while
//! somebody sings.

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::dsp::{Audio, HOP, SR};
use crate::sound::{MS, amp};
use crate::stats::{db, median, percentile};

/// How long the stretches are over which the off-vocal is looked for in the song, in samples, and how many make a second.
const STRETCH: usize = SR / 10;
const SECOND: usize = 10;
/// A voice this far under its loud moments isn't singing, in dB.
const UNSUNG: f64 = 20.0;
/// A second of the off-vocal this far under its loudest one says nothing about its level, in dB.
const FAINT: f64 = 30.0;
/// In its quiet seconds a song is hardly louder than its music. If the level says that the music is this far under them, in dB, it
/// is wrong, or the music goes down a long way for the voice. Then the song has to be as much like its off-vocal there, from 0 to 1,
/// as only the same music is: 0.96 and more in 54 songs, and 0.84 at most with the music of another.
const HIDDEN: f64 = 6.0;
const FITS: f64 = 0.9;

/// A song whose original keeps more of its music than this in the voice, in dB, has another mix as its off-vocal. Then nobody can
/// tell how the level moves.
const ANOTHER_MIX: f64 = -20.0;
/// Nobody sings where the voice is this far under its loud moments, in dB, from so many stretches before until so many after. Many
/// songs let their music come back slowly, and the end of that is no rest.
const STILL: f64 = 24.0;
const BEFORE: usize = 10;
const AFTER: usize = 3;
/// A stretch of the off-vocal this far under its loudest one says nothing about how the level moves, in dB.
const SILENT: f64 = 40.0;
/// It takes this many stretches with a voice, and as many without, to tell how the level moves.
const ENOUGH: usize = 50;
/// A level is read over this many stretches to each side, the near ones and the loud ones counting more.
const NEAR: usize = 30;
/// A level in the rests that moves by less than this over the song, in dB, stays the same.
const FADES: f64 = 2.0;
/// The music goes down for the voice if it does so by this much in the original, in dB, and never by more than that. A limiter alone
/// makes about 1 dB of it, and ours does so too.
const LEAST: f64 = 1.5;
const MOST: f64 = 6.0;
/// How long the music stays down after your voice, and how fast it goes down and comes back, in milliseconds.
const HOLD_MS: usize = 300;
const DOWN_MS: f64 = 40.0;
const UP_MS: f64 = 200.0;

/// What a song's two files tell about its music. It is read once, and kept with the song.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Music {
    /// How much louder the off-vocal is in the original than in its own file, while the original sings, in dB.
    pub sung: f64,
    /// Whether the two hardly fit, so that only how loud they are could be held against each other.
    pub is_guess: bool,
    /// None if it is as loud all through, or if nobody can tell.
    #[serde(default)]
    pub moves: Option<Moves>,
}

/// How the level of the music moves, in dB from how loud its file is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Moves {
    /// While nobody sings, for every tenth of a second. The last one holds until the end.
    pub rests: Vec<f32>,
    /// How much further down it is while somebody does.
    pub dip: f64,
}

/// A tenth of a second: how loud the voice is in dB, the power of the song and of the off-vocal, and what of the off-vocal is in the
/// song.
struct Stretch {
    voice: f64,
    song: f64,
    own: f64,
    both: f64,
}

impl Stretch {
    /// How much louder the off-vocal is in the song than in its own file, in dB.
    fn level(&self) -> f64 {
        2.0 * db(self.both / self.own)
    }
}

impl Music {
    /// An off-vocal that is `sung` dB louder in the original than in its file, all through.
    pub fn at(sung: f64) -> Music {
        Music {
            sung,
            is_guess: false,
            moves: None,
        }
    }

    /// `voice` is what is left of `full` without `music`, and all three start together. The voice only says where somebody sings:
    /// where the level moves, some of the music is left in it. `bleed` says how much, in dB.
    pub fn read(full: &Audio, voice: &Audio, music: &Audio, bleed: f64) -> Music {
        let all = stretches(full, voice, music);
        let top = percentile(&all.iter().map(|s| s.voice).collect::<Vec<_>>(), 95.0);
        // Where the off-vocal is silent, nothing says how loud it is.
        let sung = all.iter().filter(|s| s.voice > top - UNSUNG && s.own > 0.0);
        // By the usual moment, because a voice has a little in common with any music, and as often too much as too little.
        let gain = median(&sung.map(|s| s.both / s.own).collect::<Vec<_>>());
        let found = (gain > 0.0).then(|| 2.0 * db(gain));
        let (least, alike) = quiet(&all);
        let sure = found.filter(|sung| *sung >= least - HIDDEN || alike >= FITS);
        Music {
            sung: sure.unwrap_or(if least.is_nan() { 0.0 } else { least }),
            is_guess: sure.is_none(),
            moves: sure.filter(|_| bleed <= ANOTHER_MIX).and_then(|_| moves(&all, top)),
        }
    }

    /// What to turn the off-vocal by at the start of every millisecond, for the voice of `vocal`, which is at its place in the song
    /// and turned by `gain`. The last value holds until the end.
    pub fn under(&self, vocal: &Audio, gain: &[f32]) -> Vec<f32> {
        let Some(Moves { rests, dip }) = &self.moves else {
            return vec![amp(self.sung) as f32];
        };
        let rest = |n: usize| f64::from(rests.get(n).or(rests.last()).copied().unwrap_or(self.sung as f32));
        // In a straight line from the middle of one stretch to the middle of the next.
        let long = (STRETCH / MS) as f64;
        let level = |j: usize| {
            let at = (j as f64 / long - 0.5).max(0.0);
            let (from, to) = (rest(at as usize), rest(at as usize + 1));
            from + (to - from) * at.fract()
        };
        let down = singing(vocal, gain).into_iter().enumerate();
        down.map(|(j, down)| amp(level(j) + dip * down) as f32).collect()
    }
}

/// How the level moves with the voice, whose loud moments are at `top`.
fn moves(all: &[Stretch], top: f64) -> Option<Moves> {
    let least = all.iter().map(|s| s.own).fold(0.0, f64::max) * 10f64.powf(-SILENT / 10.0);
    let heard = |n: &usize| all[*n].own > least && all[*n].both > 0.0;
    let near = |n: usize| &all[n.saturating_sub(BEFORE)..(n + AFTER + 1).min(all.len())];
    let (sung, rests): (Vec<usize>, Vec<usize>) = (
        (0..all.len()).filter(heard).filter(|&n| all[n].voice > top - UNSUNG).collect(),
        (0..all.len())
            .filter(heard)
            .filter(|&n| near(n).iter().all(|s| s.voice <= top - STILL))
            .collect(),
    );
    if sung.len() < ENOUGH || rests.len() < ENOUGH {
        return None;
    }
    let mut level = slowly(all, &rests);
    let there: Vec<f64> = rests.iter().map(|&n| level[n]).collect();
    let fades = percentile(&there, 95.0) - percentile(&there, 5.0) >= FADES;
    if !fades {
        level = vec![median(&there); all.len()];
    }
    let read = median(&sung.iter().map(|&n| all[n].level() - level[n]).collect::<Vec<_>>());
    let mut dip = 0.0;
    if read <= -LEAST {
        // Under the voice the music is as loud as it was read there, so what is too much of a dip is missing in the rests.
        dip = read.max(-MOST);
        level.iter_mut().for_each(|level| *level += read - dip);
    } else if fades {
        let mut both = [sung, rests].concat();
        both.sort_unstable();
        level = slowly(all, &both);
    } else {
        return None;
    }
    level.truncate(if fades { all.len() } else { 1 });
    // A song is kept as text, and nobody hears a hundredth.
    let rests = level.iter().map(|level| ((100.0 * level).round() / 100.0) as f32).collect();
    Some(Moves { rests, dip })
}

/// The level in dB for each stretch, read from those in `some`, which are in order. Where none of them is near, it goes in a straight
/// line from the last level to the next.
fn slowly(all: &[Stretch], some: &[usize]) -> Vec<f64> {
    let weight = |far: usize| 0.5 + 0.5 * (std::f64::consts::PI * far as f64 / (NEAR + 1) as f64).cos();
    let read = |&n: &usize| {
        let near = &some[some.partition_point(|&m| m + NEAR < n)..some.partition_point(|&m| m <= n + NEAR)];
        let sum = |of: fn(&Stretch) -> f64| near.iter().map(|&m| weight(m.abs_diff(n)) * of(&all[m])).sum::<f64>();
        (n, 2.0 * db(sum(|s| s.both) / sum(|s| s.own)))
    };
    let known: Vec<(usize, f64)> = some.iter().map(read).collect();
    let level = |n: usize| {
        let after = known.partition_point(|&(m, _)| m <= n);
        match (after.checked_sub(1).map(|k| known[k]), known.get(after)) {
            (Some((a, from)), Some(&(b, to))) => from + (to - from) * (n - a) as f64 / (b - a) as f64,
            (Some((_, level)), None) | (None, Some(&(_, level))) => level,
            (None, None) => 0.0,
        }
    };
    (0..all.len()).map(level).collect()
}

/// How far the music is down for a voice at the start of every millisecond, from 0 to 1. The take is heard before its compressor,
/// which lifts the noise between the lines, and where `gain` turns it off it is no voice.
fn singing(vocal: &Audio, gain: &[f32]) -> Vec<f64> {
    let [left, right] = &vocal.0;
    let power = |(l, r): (&[f32], &[f32])| db(l.iter().chain(r).map(|v| f64::from(v * v)).sum::<f64>() / HOP as f64);
    let frames: Vec<f64> = left.par_chunks(HOP).zip(right.par_chunks(HOP)).map(power).collect();
    let least = percentile(&frames, 95.0) - UNSUNG;
    let [falls, comes] = [DOWN_MS, UP_MS].map(|ms| 1.0 - (-1.0 / ms).exp());
    let (mut down, mut held) = (0.0, 0);
    let step = |j: usize| {
        let sings = frames.get(j * MS / HOP).is_some_and(|&l| l > least) && gain.get(j).is_none_or(|&g| g > 0.0);
        held = if sings { HOLD_MS } else { held.saturating_sub(1) };
        down += if held > 0 { (1.0 - down) * falls } else { -down * comes };
        down
    };
    (0..=vocal.len() / MS).map(step).collect()
}

fn stretches(full: &Audio, voice: &Audio, music: &Audio) -> Vec<Stretch> {
    let length = full.len().min(voice.len()).min(music.len());
    let stretch = |n: usize| {
        let (mut voiced, mut song, mut own, mut both) = (0.0, 0.0, 0.0, 0.0);
        for ((f, v), m) in full.0.iter().zip(&voice.0).zip(&music.0) {
            for s in n * STRETCH..(n + 1) * STRETCH {
                let [f, v, m] = [f[s], v[s], m[s]].map(f64::from);
                voiced += v * v;
                song += f * f;
                own += m * m;
                both += f * m;
            }
        }
        Stretch {
            voice: db(voiced / STRETCH as f64),
            song,
            own,
            both,
        }
    };
    (0..length / STRETCH).into_par_iter().map(stretch).collect()
}

/// The seconds where a song is the least but its off-vocal: how much louder it is there, in dB, and how much alike the two are, from 0
/// to 1. NaN without a sound of the off-vocal.
fn quiet(all: &[Stretch]) -> (f64, f64) {
    let sum = |second: &[Stretch], of: fn(&Stretch) -> f64| second.iter().map(of).sum::<f64>();
    let second = |s: &[Stretch]| [sum(s, |s| s.song), sum(s, |s| s.own), sum(s, |s| s.both)];
    let mut seconds: Vec<[f64; 3]> = all.chunks(SECOND).map(second).collect();
    let least = seconds.iter().map(|s| s[1]).fold(0.0, f64::max) * 10f64.powf(-FAINT / 10.0);
    seconds.retain(|s| s[1] > least);
    let of = |of: fn(&[f64; 3]) -> f64| seconds.iter().map(of).collect::<Vec<_>>();
    let over = percentile(&of(|s| db(s[0] / s[1])), 10.0);
    (over, percentile(&of(|s| s[2] / (s[0] * s[1]).sqrt().max(1e-12)), 90.0))
}
