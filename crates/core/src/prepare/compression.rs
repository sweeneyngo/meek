//! Optional leveling looks at the signal after pre-FX rides and before inserts or faders.
use super::{HOP, Ride, SR, deess::Selection, median, rounded};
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
    pub active: usize,
    pub peaks: usize,
    pub first_peak_start: Option<usize>,
    pub threshold: Option<f64>,
    pub ratio: Option<f64>,
    pub estimated_crest_reduction_db: Option<f64>,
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

    pub fn evaluate(self, deess: &Selection) -> Leveling {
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
        let threshold = (high - 1.).clamp(-32., -8.).round();
        let mut crests = vec![];
        // Leveling precedes the de-esser, so its input spread includes the
        // consonants. Only independent peaks can justify adding it.
        for (second, frames) in self.untreated.iter().enumerate() {
            let levels: Vec<_> = frames
                .iter()
                .filter_map(|&(start, db)| (!deess.covers(start)).then_some(db))
                .collect();
            if levels.len() < 40 {
                continue;
            }
            result.active += 1;
            let crest = percentile(&levels, 90.);
            if crest - median(&levels) >= 3. && crest > threshold {
                result.first_peak_start.get_or_insert(second * SR);
                crests.push(crest);
            }
        }
        result.peaks = crests.len();
        if result.peaks >= 3 && result.peaks * 10 >= result.active && range >= 5. && high >= -36. {
            let ratio = rounded((1.5 + (range - 5.) / 10.).clamp(1.5, 2.));
            result.threshold = Some(threshold);
            result.ratio = Some(ratio);
            // Static transfer curve at a typical qualifying crest. REAPER's
            // detector, attack, release and any upstream EQ can change this.
            result.estimated_crest_reduction_db = Some(rounded((median(&crests) - threshold) * (1. - 1. / ratio)));
        }
        result
    }
}
