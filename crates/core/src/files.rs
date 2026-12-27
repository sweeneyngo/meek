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
    /// Both are the same recording: one file was picked twice, or two off-vocals.
    Twins,
}

impl Wrong {
    /// Why no song is made with these files.
    pub fn text(self) -> &'static str {
        match self {
            Wrong::Strangers => "the off-vocal is not the music of this original",
            Wrong::Swapped => "the voice is in the off-vocal and not in the original",
            Wrong::Twins => "the original and the off-vocal are the same recording",
        }
    }
}

/// An original and its own off-vocal were 0.72 and more alike in 27 songs, some of them pressed very loud.
pub(crate) const KIN: f64 = 0.2;
/// An original is over its off-vocal where somebody sings, against where nobody does: by 3 dB and more in those songs, and with the
/// two swapped by at most -0.8. Where both are pressed until they are equally loud all through, nobody can tell which is which.
const UNDER: f64 = -0.5;
/// Where the original has most that its off-vocal hasn't, this share of it has to be that, or nobody sings there. With a singer it was
/// 0.74 and more in ten songs, and between a recording and an mp3 of it at most 0.06.
const NOBODY: f64 = 0.1;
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
        (ff.min(mm) > SILENT * STRETCH as f64).then(|| {
            let own = ff - fm * fm / mm;
            [own, 10.0 * (ff / mm).log10(), own / ff]
        })
    };
    let mut all: Vec<[f64; 3]> = (0..length / STRETCH).filter_map(stretch).collect();
    all.sort_by(|a, b| a[0].total_cmp(&b[0]));
    let middle = |part: &[[f64; 3]], of: usize| median(&part.iter().map(|x| x[of]).collect::<Vec<_>>());
    let (some, most) = (all.len() / 4, all.len().div_ceil(20));
    if some == 0 {
        return None;
    }
    if middle(&all[all.len() - most..], 2) < NOBODY {
        return Some(Wrong::Twins);
    }
    (middle(&all[all.len() - some..], 1) - middle(&all[..some], 1) < UNDER).then_some(Wrong::Swapped)
}
