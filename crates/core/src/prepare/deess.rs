//! Restrict the optional responsive detector to supported consonant interiors.
use super::{Audio, HOP, MixPlan, Observation, SR, db, median};
use crate::dsp::{Framer, N};

#[derive(Default)]
pub(super) struct Selection {
    pub threshold: Option<f64>,
    events: Vec<[usize; 2]>,
}

impl Selection {
    // Keep the complete selected events in timeline order. The dry margins
    // are still part of each consonant when checking for independent peaks.
    pub(super) fn covers(&self, start: usize) -> bool {
        let next = self.events.partition_point(|&[_, end]| end <= start);
        self.events.get(next).is_some_and(|&[a, _]| a <= start)
    }

    pub(super) fn wet_spans(self) -> Vec<[usize; 2]> {
        self.events.into_iter().map(|[a, z]| [a + HOP, z - HOP]).collect()
    }
}

// Two channels of one-sided, unnormalized power. The spectrum excludes DC and
// Nyquist, so doubling one-sided power cancels the stereo mean. The periodic
// Hann's squared sum is 3N/8. This approximates detector level, not gain reduction.
fn band_level(framer: &mut Framer<'_>, i: usize) -> f64 {
    let bins = (5000 * N).div_ceil(SR)..=10000 * N / SR;
    let power: f64 = framer
        .at(i)
        .iter()
        .flat_map(|s| &s[bins.clone()])
        .map(|v| f64::from(v.norm_sqr()))
        .sum();
    db(power / (3. * (N * N) as f64 / 8.))
}

pub(super) fn select(x: &Audio, p: &MixPlan, events: &[(&Observation, f64)], typical_db: f64) -> Selection {
    if events.len() < 3 || p.vocal.rate < 24000 {
        return Selection::default();
    }
    let mut framer = Framer::new(x);
    let mut candidates = vec![];
    for &(n, level) in events {
        let next = p.rides.partition_point(|r| r.end <= n.start);
        if level < typical_db - 18. || p.rides.get(next).is_some_and(|r| r.start < n.end) {
            continue;
        }
        // Keep one 10 ms hop dry inside each tentative edge. Cue detection
        // already requires 50–280 ms, active context and a drop in brightness.
        let a = n.start / HOP + 1;
        let z = n.end / HOP - 1;
        let band = median(&(a..z).map(|i| band_level(&mut framer, i)).collect::<Vec<_>>());
        if band >= -42. {
            candidates.push(([n.start, n.end], band));
        }
    }
    if candidates.len() < 3 {
        return Selection::default();
    }
    let threshold = (median(&candidates.iter().map(|&(_, db)| db).collect::<Vec<_>>()) - 4.)
        .clamp(-36., -12.)
        .round();
    let selected: Vec<_> = candidates
        .into_iter()
        .filter(|(_, db)| *db >= threshold + 2.)
        .map(|(span, _)| span)
        .collect();
    if selected.len() < 3 {
        return Selection::default();
    }
    Selection {
        threshold: Some(threshold),
        events: selected,
    }
}
