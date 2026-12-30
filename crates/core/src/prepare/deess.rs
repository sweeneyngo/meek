//! Restrict the optional responsive detector to supported consonant interiors.
use super::{Audio, HOP, MixPlan, Observation, SR, Serialize, db, median, rounded};
use crate::dsp::{Framer, N};
use std::ops::Range;

/// Detection limits on the pre-insert vocal. No gain is applied to the audio.
#[derive(Debug, Serialize, PartialEq)]
pub struct DeessRange {
    pub vocal_median_db: f64,
    pub event_floor_db: f64,
    pub threshold_floor_db: f64,
}

impl DeessRange {
    pub(super) fn new(typical: f64) -> Self {
        // A further 2 dB above threshold keeps selected high bands within
        // about 11 dB of the active voice, even on a louder export. Leave
        // the initial screen at -42 dBFS unless the input needs more range.
        let floor = (typical - 13.).clamp(-48., -12.).round();
        Self {
            vocal_median_db: rounded(typical),
            event_floor_db: (floor - 6.).min(-42.),
            threshold_floor_db: floor,
        }
    }
}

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

// Half-open ranges in 10 ms hops. A neighboring candidate can raise the
// baseline even if it later fails selection. Keep the cue finder's minimum
// of six frames per side, without borrowing frames across another burst.
fn context_hops(start: usize, end: usize, previous_end: usize, next_start: usize) -> Option<(Range<usize>, Range<usize>)> {
    let before = start.saturating_sub(10).max(previous_end)..start;
    let after = end..(end + 10).min(next_start);
    (before.len() >= 6 && after.len() >= 6).then_some((before, after))
}

pub(super) fn select(x: &Audio, p: &MixPlan, events: &[(&Observation, f64)], typical_db: f64, range: &DeessRange) -> Selection {
    if events.len() < 3 || p.vocal.rate < 24000 {
        return Selection::default();
    }
    let mut framer = Framer::new(x);
    let mut candidates = vec![];
    for (i, &(n, level)) in events.iter().enumerate() {
        let next = p.rides.partition_point(|r| r.end <= n.start);
        if level < typical_db - 18. || p.rides.get(next).is_some_and(|r| r.start < n.end) {
            continue;
        }
        let (start, end) = (n.start / HOP, n.end / HOP);
        let previous_end = events[..i].last().map_or(0, |(prev, _)| prev.end / HOP);
        let next_start = events.get(i + 1).map_or(x.len() / HOP, |(next, _)| next.start / HOP);
        let Some((before, after)) = context_hops(start, end, previous_end, next_start) else {
            continue;
        };
        // Keep one hop dry at each edge. Require a rise against both sides
        // so a sustained level step or a dip in the lower bands stays dry.
        let mut measure = |hops: Range<usize>| median(&hops.map(|h| band_level(&mut framer, h)).collect::<Vec<_>>());
        let band = measure(start + 1..end - 1);
        if band - measure(before).max(measure(after)) < 3. {
            continue;
        }
        // An event below the minimum possible selection cutoff cannot
        // receive Wet. Do not let it lower the median for other events.
        if band >= range.threshold_floor_db + 2. {
            candidates.push(([n.start, n.end], band));
        }
    }
    if candidates.len() < 3 {
        return Selection::default();
    }
    let threshold = (median(&candidates.iter().map(|&(_, db)| db).collect::<Vec<_>>()) - 4.)
        .clamp(range.threshold_floor_db, -12.)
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prepare::{Source, review_with_inserts};

    #[test]
    fn context_stops_at_neighbors_and_requires_six_hops_on_each_side() {
        assert_eq!(context_hops(10, 20, 0, 30), Some((0..10, 20..30)));
        assert_eq!(context_hops(20, 30, 0, 50), Some((10..20, 30..40)));
        assert_eq!(context_hops(20, 30, 14, 36), Some((14..20, 30..36)));
        assert_eq!(context_hops(20, 30, 15, 40), None);
        assert_eq!(context_hops(20, 30, 10, 35), None);
        assert_eq!(context_hops(5, 15, 0, 25), None);
    }

    #[test]
    fn close_pairs_keep_their_wet_spans_across_a_half_hop_shift() {
        let src = Source {
            rate: SR,
            frames: 9 * SR / 2,
            channels: 2,
        };
        // Each group has two pairs of 100 ms pulses with 60 and 70 ms gaps.
        // A full 100 ms baseline used to reject the closer pair at zero shift.
        for (shift, rise, expected) in [(0., 3.5, 12), (5., 3.5, 12), (0., 0., 0)] {
            let mut voice = Audio::zeros(src.frames);
            let mut bed = Audio::zeros(src.frames);
            let base = 0.044 * 10_f64.powf(-rise / 20.);
            for i in 0..src.frames {
                let t = std::f64::consts::TAU * i as f64 / SR as f64;
                let ms = i as f64 * 1000. / SR as f64 - 400. - shift;
                let pulse = if (0.0..3690.0).contains(&ms) {
                    [50., 210., 660., 830.]
                        .into_iter()
                        .map(|center| ((50. - (ms % 1230. - center).abs()) / 10.).clamp(0., 1.))
                        .sum::<f64>()
                } else {
                    0.
                };
                let body = (0.08 - 0.06 * pulse) * (3000. * t).sin();
                let high = (base + (0.044 - base) * pulse) * (7000. * t).sin();
                for ch in &mut voice.0 {
                    ch[i] = (body + high) as f32;
                }
                for ch in &mut bed.0 {
                    ch[i] = (0.12 * (800. * t).sin()) as f32;
                }
            }
            let review = review_with_inserts(&voice, &bed, src.clone(), src.clone(), false, true).unwrap();
            assert!(review.plan.rides.is_empty());
            let f = review.foundation.unwrap();
            assert!(f.sibilant_events >= 3);
            let spans = f.response.unwrap().deess_spans;
            assert_eq!(spans.len(), expected, "shift {shift} ms, rise {rise} dB");
        }
    }
}
