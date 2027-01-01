//! What finished records measure, by the same formulas AA applies to a dry voice, and how added records move AA's targets.
use super::{Audio, HOP, SR, Serialize, Source, ambience::fall, db, median, review_inputs, rounded, tone, tone::NO_AIR_DB, track};
use crate::stats::percentile;
use serde::Deserialize;
use std::thread;

/// Where AA aims. The default comes from the built-in records.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Targets {
    /// Voice against backing, K-weighted.
    pub level_db: f64,
    /// A voice that moves less than this is not compressed. Compression would only flatten it further. Typical
    /// records move 9.2 dB, or 6.9 dB in artists held back from the first set. This sits between.
    pub range_db: f64,
    pub mid_db: f64,
    pub air_db: f64,
    /// A voice that falls faster than this is drier than records.
    pub fall_db_per_s: f64,
}

impl Default for Targets {
    fn default() -> Self {
        Self {
            level_db: -1.5,
            range_db: 7.5,
            mid_db: -6.1,
            air_db: -18.8,
            fall_db_per_s: 111.,
        }
    }
}

pub const MEASURES: [&str; 6] = ["level_db", "range_db", "low_db", "mid_db", "air_db", "fall_db_per_s"];

/// The 10th, 25th, 50th, 75th and 90th percentiles of 133 built-in excerpts, each about 30 seconds.
/// The low end depends on how high the singer is, so only its upper edge counts, taken from low singers.
/// These voices were separated from finished records with a learned model. `built_in` takes its error off.
pub const BUILT_IN: [[f64; 5]; 6] = [
    [-5., -3.4, -1.4, -0.1, 1.4],
    [5.1, 6.6, 8.8, 10.7, 13.5],
    [f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, -4.3],
    [-12.8, -11., -6.6, -3., -0.9],
    [-26.8, -23.3, -19.5, -15.9, -12.2],
    [89., 98.2, 111.5, 128.9, 149.6],
];
const LOW: usize = 2;

/// What separating a voice adds to each reading, as the typical error over 35 songs whose true voice is known: 17 with
/// published stems, 6 left by subtracting an official instrumental and 12 mixed by AA. Every set agreed on the
/// direction. Level barely moves, and a low singer's low end does not. See docs/decisions/mixing-evidence.md.
const SEPARATION: [f64; 6] = [0., 0., 0., -0.6, -2., 9.];

/// The built-in range without the error of separation. Records people add are subtracted from their own instrumental,
/// which leaves almost no error, so they compare with this.
fn built_in(measure: usize) -> [f64; 5] {
    BUILT_IN[measure].map(|x| rounded(x - SEPARATION[measure]))
}

/// Fewer added records than this change nothing.
pub const FEWEST: usize = 3;
/// This many added records weigh as much as the built-in set. An artist's other songs predicted the next one
/// best with zero to four, and better than the built-in middle in every measure. This is the cautious end.
const EQUAL: f64 = 4.;

/// One passage or a whole song. Values follow `MEASURES`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Reading {
    pub start: usize,
    pub values: [Option<f64>; 6],
}

/// How far added records moved one measure.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Shift {
    pub measure: &'static str,
    pub records: usize,
    pub middle: f64,
    pub change: f64,
    pub reason: &'static str,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Learned {
    pub records: usize,
    pub targets: Targets,
    pub shifts: Vec<Shift>,
}

impl Learned {
    pub fn change(&self, measure: usize) -> f64 {
        self.shifts.iter().find(|s| s.measure == MEASURES[measure]).map_or(0., |s| s.change)
    }
}

/// Moves each target toward the middle of the added records. A target stays put with too few records, or when
/// they disagree more than the built-in ones do, and never leaves the range of the built-in records.
pub fn learn(records: &[Reading]) -> Learned {
    let mut targets = Targets::default();
    let mut shifts = vec![];
    for (m, measure) in MEASURES.into_iter().enumerate() {
        let [least, quarter, middle, upper, most] = built_in(m);
        let target = match m {
            0 => &mut targets.level_db,
            1 => &mut targets.range_db,
            3 => &mut targets.mid_db,
            4 => &mut targets.air_db,
            5 => &mut targets.fall_db_per_s,
            _ => continue,
        };
        let added: Vec<_> = records.iter().filter_map(|r| r.values[m]).collect();
        if added.is_empty() {
            continue;
        }
        let theirs = median(&added);
        let (change, reason) = if added.len() < FEWEST {
            (0., "too_few")
        } else if percentile(&added, 75.) - percentile(&added, 25.) > upper - quarter {
            (0., "records_disagree")
        } else {
            let share = added.len() as f64 / (added.len() as f64 + EQUAL);
            let moved = rounded((*target + (theirs - middle) * share).clamp(least, most));
            (rounded(moved - *target), "moved")
        };
        *target = rounded(*target + change);
        shifts.push(Shift {
            measure,
            records: added.len(),
            middle: rounded(theirs),
            change,
            reason,
        });
    }
    Learned {
        records: records.len(),
        targets,
        shifts,
    }
}

/// The range a finished voice should fall in, and its middle where there is one.
pub fn range(measure: usize, learned: &Learned) -> ([Option<f64>; 2], Option<f64>) {
    let [least, _, middle, _, most] = built_in(measure).map(|x| rounded(x + learned.change(measure)));
    if measure == LOW {
        ([None, Some(most)], None)
    } else {
        ([Some(least), Some(most)], Some(middle))
    }
}

const PASSAGE: usize = 30 * SR;

fn level(v: &Audio, b: &Audio, phrases: &[[usize; 2]]) -> Option<f64> {
    let (vt, bt) = (track(v, false), track(b, false));
    let loud = |k: f32| db(f64::from(k).max(1e-20));
    let gate = (vt.k.iter().map(|&k| loud(k)).fold(f64::NEG_INFINITY, f64::max) - 28.).max(-85.);
    let gaps: Vec<_> = phrases
        .iter()
        .flat_map(|&[a, z]| a / HOP..z / HOP)
        .filter_map(|i| {
            let (voice, bed) = (loud(*vt.k.get(i)?), loud(*bt.k.get(i)?));
            (voice >= gate && bed > -75.).then_some(voice - bed)
        })
        .collect();
    (gaps.len() >= 300).then(|| median(&gaps))
}

/// How many passages are read at once. Eight cover a four-minute song.
pub(super) const AT_ONCE: usize = 8;

fn passage(v: &Audio, b: &Audio, start: usize) -> Option<Reading> {
    let source = |x: &Audio| Source {
        rate: SR,
        frames: x.len(),
        channels: 2,
    };
    let plan = review_inputs(v, b, source(v), source(b), false).ok()?;
    let range = plan.foundation.as_ref()?.active_range_db;
    let tone = tone(v, b, &plan.plan);
    let of = |f: fn(&super::Tone) -> f64| tone.as_ref().map(f);
    let values = [
        level(v, b, &plan.plan.phrases),
        Some(range),
        of(|t| t.low_db),
        of(|t| t.mid_db),
        // A lossy or low-rate file never held the top, so it says nothing there.
        of(|t| t.air_db).filter(|&air| air >= NO_AIR_DB),
        fall(v),
    ];
    Some(Reading {
        start,
        values: values.map(|x| x.map(rounded)),
    })
}

/// Reads a finished voice against its backing, 30 seconds at a time like the built-in records. Passages without
/// enough singing over the backing are left out.
pub fn read(v: &Audio, b: &Audio) -> Vec<Reading> {
    let length = v.len().min(b.len());
    let count = ((length + PASSAGE / 3) / PASSAGE).max(1);
    let cut = |x: &Audio, a: usize| Audio([0, 1].map(|c| x.0[c][a..(a + PASSAGE).min(length)].to_vec()));
    let starts: Vec<_> = (0..count).map(|n| n * PASSAGE).collect();
    let mut found = vec![];
    for few in starts.chunks(AT_ONCE) {
        thread::scope(|s| {
            let runs: Vec<_> = few.iter().map(|&a| s.spawn(move || passage(&cut(v, a), &cut(b, a), a))).collect();
            found.extend(runs.into_iter().filter_map(|r| r.join().expect("passage")));
        });
    }
    found
}

/// How fast the voice falls in its middle passage, read like `read` does but without the other measures.
pub(super) fn fall_in(v: &Audio, backing: usize) -> Option<f64> {
    let length = v.len().min(backing);
    let count = ((length + PASSAGE / 3) / PASSAGE).max(1);
    let one = |a: usize| fall(&Audio([0, 1].map(|c| v.0[c][a..(a + PASSAGE).min(length)].to_vec())));
    let found: Vec<f64> = thread::scope(|s| {
        let runs: Vec<_> = (0..count).map(|n| s.spawn(move || one(n * PASSAGE))).collect();
        runs.into_iter().filter_map(|r| r.join().expect("passage")).collect()
    });
    (!found.is_empty()).then(|| median(&found))
}

/// The middle passage by each measure. One loud chorus or bare intro cannot set it.
pub fn typical(passages: &[Reading]) -> Reading {
    Reading {
        start: 0,
        values: std::array::from_fn(|m| {
            let of: Vec<_> = passages.iter().filter_map(|p| p.values[m]).collect();
            (!of.is_empty()).then(|| rounded(median(&of)))
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn records(level: &[f64]) -> Vec<Reading> {
        let one = |&x: &f64| Reading {
            start: 0,
            values: [Some(x), None, None, None, None, None],
        };
        level.iter().map(one).collect()
    }

    #[test]
    fn records_move_a_target_only_when_enough_of_them_agree() {
        assert_eq!(learn(&[]).targets, Targets::default());
        assert_eq!(learn(&records(&[-4., -4.])).targets, Targets::default());
        // The built-in middle is -1.4, so these are 2.6 dB quieter. Four weigh as much as the built-in set.
        let some = learn(&records(&[-4.; 4]));
        assert_eq!((some.targets.level_db, some.shifts[0].change), (-2.8, -1.3));
        assert!(learn(&records(&[-4.; 40])).targets.level_db < -3.8);
        let split = learn(&records(&[-5., -5., 1., 1.]));
        assert_eq!((&split.targets, split.shifts[0].reason), (&Targets::default(), "records_disagree"));
        // One odd record among many cannot pull it.
        assert_eq!(learn(&records(&[-4., -4., -4., -4., 20.])).shifts[0].middle, -4.);
    }

    #[test]
    fn targets_stay_within_the_built_in_records() {
        for (level, end) in [(-40., -5.), (40., 1.4)] {
            assert_eq!(learn(&records(&[level; 50])).targets.level_db, end);
        }
    }

    #[test]
    fn the_range_leaves_out_what_separation_adds() {
        let nothing = learn(&[]);
        assert_eq!(range(0, &nothing), ([Some(-5.), Some(1.4)], Some(-1.4)));
        assert_eq!(range(4, &nothing), ([Some(-24.8), Some(-10.2)], Some(-17.5)));
        assert_eq!(range(5, &nothing), ([Some(80.), Some(140.6)], Some(102.5)));
        // Added records at the corrected middle change nothing.
        let same = Reading {
            start: 0,
            values: [None, None, None, None, Some(-17.5), Some(102.5)],
        };
        assert_eq!(learn(&vec![same; 8]).targets, Targets::default());
    }

    #[test]
    fn the_range_follows_the_target_and_low_end_has_no_floor() {
        let learned = learn(&records(&[-4.; 4]));
        assert_eq!(range(0, &learned), ([Some(-6.3), Some(0.1)], Some(-2.7)));
        assert_eq!(range(1, &learned), range(1, &learn(&[])));
        assert_eq!(range(2, &learned), ([None, Some(-4.3)], None));
    }
}
