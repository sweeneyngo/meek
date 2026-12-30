//! Optional leveling looks at the signal after pre-FX rides and before inserts or faders.
use super::{HOP, Observation, Ride, SR, Serialize, deess::Selection, median, rounded};
use crate::stats::percentile;

#[derive(Default)]
pub(super) struct Drive {
    levels: Vec<f64>,
    untreated: Vec<Vec<(usize, f64)>>,
}

#[derive(Default)]
pub(super) struct Leveling {
    pub frames: usize,
    pub range_db: Option<f64>,
    pub below_gate_dbfs: Option<f64>,
    pub active: usize,
    pub peaks: usize,
    pub first_peak_start: Option<usize>,
    pub threshold: Option<f64>,
    pub ratio: Option<f64>,
    pub leveling_check: Option<LevelingCheck>,
    pub estimated_crest_reduction_db: Option<f64>,
}

/// Dry vocal ranges for checking release on the plan clock. The drop compares
/// the quietest peak block to the loudest block of the softer sound.
#[derive(Debug, Serialize, PartialEq)]
pub struct LevelingCheck {
    pub peak: [usize; 2],
    pub recovery: [usize; 2],
    pub drop_db: f64,
}

// A 40 ms rise followed by 40 ms of softer singing within the 125 ms
// release. Search across second boundaries but never across missing hops.
// For equal peak floors (0.01 dB), try shorter transitions first, then earlier times.
fn release_check(untreated: Vec<Vec<(usize, f64)>>, qualifies: &[bool], threshold: f64, bed_end: usize) -> Option<LevelingCheck> {
    let frames: Vec<_> = untreated.into_iter().flatten().collect();
    let mut best = None;
    let mut strongest = f64::NEG_INFINITY;
    for gap in 0..=6 {
        for section in frames.windows(8 + gap) {
            let first = section[0].0;
            let next = section[4 + gap].0;
            if section[7 + gap].0 != first + (7 + gap) * HOP || next + 4 * HOP > bed_end || !qualifies[section[3].0 / SR] {
                continue;
            }
            let floor = section[..4].iter().map(|f| f.1).fold(f64::INFINITY, f64::min);
            if floor <= threshold || rounded(floor) <= strongest {
                continue;
            }
            let ceiling = section[4 + gap..].iter().map(|f| f.1).fold(f64::NEG_INFINITY, f64::max);
            if ceiling < threshold && floor - ceiling >= 6. {
                strongest = rounded(floor);
                best = Some(LevelingCheck {
                    peak: [first, first + 4 * HOP],
                    recovery: [next, next + 4 * HOP],
                    drop_db: rounded(floor - ceiling),
                });
            }
        }
    }
    best
}

// Only discount a crest if every strong hop rises with the backing.
// Keep the original vocal distribution for drive, thresholds and ratios.
fn shared_crest(frames: &[(usize, f64)], typical: f64, threshold: f64, backing: &[f32], bed_end: usize) -> bool {
    if frames.last().is_none_or(|f| f.0 + HOP > bed_end) {
        return false;
    }
    // Drive receives only hops that passed the paired activity gate.
    let bed: Vec<_> = frames.iter().map(|f| super::db(f64::from(backing[f.0 / HOP]))).collect();
    let baseline = median(&bed);
    let mut count = 0;
    for (&(_, vocal), level) in frames.iter().zip(bed) {
        if vocal - typical >= 3. && vocal > threshold {
            let rise = level - baseline;
            if rise < 3. || vocal - typical - rise >= 3. {
                return false;
            }
            count += 1;
        }
    }
    count >= 4
}

impl Drive {
    pub fn push(&mut self, i: usize, rms_db: f64, rides: &[Ride]) {
        let start = i * HOP;
        let end = start + HOP;
        let next = rides.partition_point(|r| r.end <= start);
        if let Some(ride) = rides.get(next).filter(|r| r.start < end) {
            // The host interpolates the 20 ms ramps in its own fader scale.
            // Only complete plateau hops have a known gain. A treated accent
            // contributes to input level, but cannot justify another correction.
            let ramp = SR / 50;
            if start >= ride.start + ramp && end + ramp <= ride.end && rms_db + ride.gain_db >= -65. {
                self.levels.push(rms_db + ride.gain_db);
            }
            return;
        }
        self.levels.push(rms_db);
        let second = start / SR;
        self.untreated.resize_with(second + 1, Vec::new);
        self.untreated[second].push((start, rms_db));
    }

    pub fn evaluate(mut self, deess: &Selection, notes: &[Observation], bed_end: usize, backing: &[f32]) -> Leveling {
        let mut result = Leveling {
            frames: self.levels.len(),
            ..Default::default()
        };
        if result.frames < 300 {
            return result;
        }
        let high = percentile(&self.levels, 85.);
        let range = high - percentile(&self.levels, 20.);
        result.range_db = Some(rounded(range));
        // Preserve the 1 dB offset down to the quietest eligible input.
        // Whole-dB steps could change a borderline crest under a common trim.
        let threshold = ((high - 1.).clamp(-37., -8.) * 10.).round() / 10.;
        let mut crests = vec![];
        // Leveling precedes the de-esser, so its input spread includes the
        // consonants. Only independent peaks can justify adding it.
        // A sustained rise straddling the second boundary can look like two peaks.
        // Keep it in the drive distribution but exclude it from crest evidence.
        let lifts: Vec<_> = notes.iter().filter(|n| n.kind == "sustained_lift").collect();
        let mut qualifies = vec![false; self.untreated.len()];
        for (second, frames) in self.untreated.iter_mut().enumerate() {
            frames.retain(|&(start, _)| {
                let next = lifts.partition_point(|n| n.end <= start);
                !deess.covers(start) && lifts.get(next).is_none_or(|n| n.start >= start + HOP)
            });
            let levels: Vec<_> = frames.iter().map(|&(_, db)| db).collect();
            if levels.len() < 40 {
                continue;
            }
            result.active += 1;
            let crest = percentile(&levels, 90.);
            let typical = median(&levels);
            if crest - typical >= 3. && crest > threshold && !shared_crest(frames, typical, threshold, backing, bed_end) {
                qualifies[second] = true;
                result.first_peak_start.get_or_insert(second * SR);
                crests.push(crest);
            }
        }
        result.peaks = crests.len();
        if result.peaks >= 3 && result.peaks * 10 >= result.active && range >= 5. {
            if high < -36. {
                result.below_gate_dbfs = Some(rounded(high));
                return result;
            }
            let ratio = rounded((1.5 + (range - 5.) / 10.).clamp(1.5, 2.));
            result.threshold = Some(threshold);
            result.ratio = Some(ratio);
            result.leveling_check = release_check(self.untreated, &qualifies, threshold, bed_end);
            // Static transfer curve at a typical qualifying crest. REAPER's
            // detector, attack, release and any upstream EQ can change this.
            result.estimated_crest_reduction_db = Some(rounded((median(&crests) - threshold) * (1. - 1. / ratio)));
        }
        result
    }
}
