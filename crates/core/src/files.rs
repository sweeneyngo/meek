//! Whether some files are what they are given as.

use std::ops::Range;

use serde::{Deserialize, Serialize};

use crate::dsp::{Audio, SR};
use crate::stats::median;

/// How alike two sounds are that start together, from 0 to 1. Two songs, or a voice and its music, are next to 0.
pub fn alike(a: &Audio, b: &Audio) -> f64 {
    alike_in(a, b, 0..a.len().min(b.len()))
}

/// The same for these samples of both.
pub(crate) fn alike_in(a: &Audio, b: &Audio, part: Range<usize>) -> f64 {
    let (mut ab, mut aa, mut bb) = (0.0, 0.0, 0.0);
    for (a, b) in a.0.iter().zip(&b.0) {
        for (&a, &b) in a[part.clone()].iter().zip(&b[part.clone()]) {
            let (a, b) = (f64::from(a), f64::from(b));
            ab += a * b;
            aa += a * a;
            bb += b * b;
        }
    }
    let both = (aa * bb).sqrt();
    if both > 0.0 { (ab / both).abs() } else { 0.0 }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Wrong {
    /// The off-vocal isn't the music of this song.
    Strangers,
    /// The voice is in the off-vocal, and not in the original.
    Swapped,
}

impl Wrong {
    /// Why no song is made with these files.
    pub fn text(self) -> &'static str {
        match self {
            Wrong::Strangers => "the off-vocal is not the music of this original",
            Wrong::Swapped => "the voice is in the off-vocal and not in the original",
        }
    }
}

/// An original and its own off-vocal were 0.72 and more alike in 27 songs, some of them pressed very loud.
pub(crate) const KIN: f64 = 0.2;
/// An original is over its off-vocal where somebody sings, against where nobody does: by 3 dB and more in those songs, and with the
/// two swapped by at most -0.8. Where both are pressed until they are equally loud all through, nobody can tell which is which.
const UNDER: f64 = -0.5;
const STRETCH: usize = SR / 10;
/// Nothing this quiet says anything, as a mean of squares.
const SILENT: f64 = 1e-8;

/// What is wrong with an original and its off-vocal, which have to start together.
pub fn wrong(full: &Audio, music: &Audio) -> Option<Wrong> {
    if alike(full, music) < KIN {
        return Some(Wrong::Strangers);
    }
    let length = full.len().min(music.len());
    // What only one of the two has, and how much louder the original is, by the tenth of a second.
    let stretch = |n: usize| {
        let (mut ff, mut mm, mut fm) = (0.0, 0.0, 0.0);
        for (f, m) in full.0.iter().zip(&music.0) {
            for s in n * STRETCH..(n + 1) * STRETCH {
                let (f, m) = (f64::from(f[s]), f64::from(m[s]));
                ff += f * f;
                mm += m * m;
                fm += f * m;
            }
        }
        (ff.min(mm) > SILENT * STRETCH as f64).then(|| (ff - fm * fm / mm, 10.0 * (ff / mm).log10()))
    };
    let mut all: Vec<(f64, f64)> = (0..length / STRETCH).filter_map(stretch).collect();
    all.sort_by(|a, b| a.0.total_cmp(&b.0));
    let some = all.len() / 4;
    let over = |part: &[(f64, f64)]| median(&part.iter().map(|x| x.1).collect::<Vec<_>>());
    (some > 0 && over(&all[all.len() - some..]) - over(&all[..some]) < UNDER).then_some(Wrong::Swapped)
}
