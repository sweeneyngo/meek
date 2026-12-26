//! How loud the off-vocal is inside the original. Its own file is often louder or quieter.

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::dsp::{Audio, SR};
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

/// What a song's two files tell about its music. It is read once, and kept with the song.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Music {
    /// How much louder the off-vocal is in the original than in its own file, while the original sings, in dB.
    pub sung: f64,
    /// Whether the two hardly fit, so that only how loud they are could be held against each other.
    pub is_guess: bool,
}

/// A tenth of a second: the power of the voice, the song and the off-vocal, and what of the off-vocal is in the song.
struct Stretch {
    voice: f64,
    song: f64,
    own: f64,
    both: f64,
}

impl Music {
    /// An off-vocal that is `sung` dB louder in the original than in its file, all through.
    pub fn at(sung: f64) -> Music {
        Music { sung, is_guess: false }
    }

    /// `voice` is what is left of `full` without `music`, and all three start together. The voice only says where somebody sings:
    /// where the level moves, some of the music is left in it.
    pub fn read(full: &Audio, voice: &Audio, music: &Audio) -> Music {
        let all = stretches(full, voice, music);
        let loud = percentile(&all.iter().map(|s| db(s.voice / STRETCH as f64)).collect::<Vec<_>>(), 95.0) - UNSUNG;
        // Where the off-vocal is silent, nothing says how loud it is.
        let sung = all.iter().filter(|s| db(s.voice / STRETCH as f64) > loud && s.own > 0.0);
        // By the usual moment, because a voice has a little in common with any music, and as often too much as too little.
        let gain = median(&sung.map(|s| s.both / s.own).collect::<Vec<_>>());
        let found = (gain > 0.0).then(|| 2.0 * db(gain));
        let (least, alike) = quiet(&all);
        let sure = found.filter(|sung| *sung >= least - HIDDEN || alike >= FITS);
        Music {
            sung: sure.unwrap_or(if least.is_nan() { 0.0 } else { least }),
            is_guess: sure.is_none(),
        }
    }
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
            voice: voiced,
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
