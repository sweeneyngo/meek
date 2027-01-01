//! Restrict the optional responsive detector to supported consonant interiors.
use super::{Audio, HOP, MixPlan, Observation, SR, Serialize, db, median, rounded};
use crate::dsp::{Framer, N};
use realfft::{RealFftPlanner, RealToComplex};
use std::ops::Range;
use std::sync::{Arc, LazyLock};

/// Detection limits on the pre-insert vocal. No gain is applied to the audio.
#[derive(Clone, Debug, Serialize, PartialEq)]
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
    pub candidates: Option<usize>,
    pub above_threshold: Option<usize>,
    pub confirmed: Option<usize>,
    events: Vec<[usize; 2]>,
}

impl Selection {
    // Keep the complete selected events in timeline order. The dry margins
    // are still part of each consonant when checking for independent peaks.
    pub(super) fn covers(&self, start: usize) -> bool {
        let next = self.events.partition_point(|&[_, end]| end <= start);
        self.events.get(next).is_some_and(|&[a, _]| a <= start)
    }

    pub(super) fn wet_spans(self, x: &Audio) -> Vec<[usize; 2]> {
        self.events
            .into_iter()
            .map(|[a, z]| [a + HOP, wet_end(x, a + HOP, z - HOP)])
            .collect()
    }
}

// Mean power and first-difference power in the same stereo window. At
// 48 kHz the latter is about 0.017 times the former for a 1 kHz sine and
// 0.78 times for 7 kHz. Keep both measurements inside the window.
fn local_power(x: &Audio, start: usize, len: usize) -> (f64, f64) {
    let (mut power, mut change) = (0., 0.);
    for channel in &x.0 {
        let samples = &channel[start..start + len];
        power += samples.iter().map(|&s| f64::from(s).powi(2)).sum::<f64>();
        for w in samples.windows(2) {
            change += (f64::from(w[1]) - f64::from(w[0])).powi(2);
        }
    }
    (power / (2 * len) as f64, change / (2 * (len - 1)) as f64)
}

// A low tone can dominate a 1 ms block at some phases even while the high
// tail continues. Require less than 1% of the windowed power in the detector
// band (-20 dB relative) over the proposed trim and the following dry hop.
fn clear_of_highs(x: &Audio, start: usize, end: usize) -> bool {
    static FFT: LazyLock<Arc<dyn RealToComplex<f32>>> = LazyLock::new(|| RealFftPlanner::new().plan_fft_forward(HOP));
    static WINDOW: LazyLock<[f32; HOP]> =
        LazyLock::new(|| std::array::from_fn(|i| (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / HOP as f64).cos()) as f32));
    let mut wave = FFT.make_input_vec();
    let mut spectrum = FFT.make_output_vec();
    let mut scratch = FFT.make_scratch_vec();
    // Overlap so a short return of high energy cannot hide at the join
    // of two tapered windows. Always include the following dry hop.
    for at in (start..end).step_by(HOP / 2).chain(std::iter::once(end)) {
        let (mut total, mut high) = (0., 0.);
        for channel in &x.0 {
            for (i, sample) in wave.iter_mut().enumerate() {
                *sample = channel[at + i] * WINDOW[i];
                total += f64::from(*sample).powi(2);
            }
            if FFT.process_with_scratch(&mut wave, &mut spectrum, &mut scratch).is_err() {
                return false;
            }
            for bin in &spectrum[(5000 * HOP).div_ceil(SR)..=10000 * HOP / SR] {
                high += f64::from(bin.norm_sqr());
            }
        }
        // Unnormalized real FFT. Double the positive-frequency band power.
        if 2. * high >= 0.01 * HOP as f64 * total {
            return false;
        }
    }
    true
}

// A centered spectrum can still see the burst after a quieter vowel starts.
// Trim only a contiguous quiet, lower-frequency ending supported by the
// following dry hop. Keep the full cue for leveling and at least 30 ms of Wet.
fn wet_end(x: &Audio, start: usize, end: usize) -> usize {
    const MS: usize = SR / 1000;
    if end <= start + 3 * HOP {
        return end;
    }
    let earliest = (start + 3 * HOP).max(end - 2 * HOP);
    let (burst, change) = local_power(x, end - 3 * HOP, HOP);
    if change < 0.25 * burst {
        return end;
    }
    let softer = |at, len| {
        let (power, change) = local_power(x, at, len);
        power > 0. && 4. * power <= burst && change <= 0.1 * power
    };
    if !softer(end, HOP) {
        return end;
    }
    let mut stop = end;
    while stop >= earliest + MS && softer(stop - MS, MS) {
        stop -= MS;
    }
    if stop < end && clear_of_highs(x, stop, end) { stop } else { end }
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

pub(super) fn select(
    x: &Audio,
    track: &super::Track,
    gate: f64,
    p: &MixPlan,
    events: &[(&Observation, f64)],
    typical_db: f64,
    range: &DeessRange,
) -> Selection {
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
    // Keep the screening counts separate from the actual Wet events.
    // A failed recurrence check must never reserve peaks for a missing insert.
    let mut result = Selection {
        candidates: Some(candidates.len()),
        ..Selection::default()
    };
    if candidates.len() < 3 {
        return result;
    }
    let threshold = (median(&candidates.iter().map(|&(_, db)| db).collect::<Vec<_>>()) - 4.)
        .clamp(range.threshold_floor_db, -12.)
        .round();
    let mut selected: Vec<_> = candidates
        .into_iter()
        .filter(|(_, db)| *db >= threshold + 2.)
        .map(|(span, _)| span)
        .collect();
    result.above_threshold = Some(selected.len());
    if selected.len() < 3 {
        return result;
    }
    // Check after the final margin so a veto can never lower the detector
    // threshold and enable another, quieter event.
    let count = selected.len();
    selected.retain(|&[start, end]| {
        super::review::supported_flank(&mut framer, track, gate, start, true)
            && super::review::supported_flank(&mut framer, track, gate, end - HOP, false)
    });
    result.confirmed = (selected.len() != count).then_some(selected.len());
    if selected.len() >= 3 {
        result.threshold = Some(threshold);
        result.events = selected;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prepare::{Source, review_with_inserts};
    use std::f64::consts::TAU;

    #[test]
    fn mixed_high_tails_keep_the_planned_end_across_lower_tone_phases() {
        let src = Source {
            rate: SR,
            frames: 8 * SR,
            channels: 2,
        };
        let mut voice = Audio::zeros(src.frames);
        let mut bed = Audio::zeros(src.frames);
        let body = 10_f64.powf(-0.9);
        let tail = body * 10_f64.powf(-0.5);
        // The 7 kHz tone falls to 10 dB below the 250 Hz tone but continues
        // for 100 ms. Try a held and a rising body, each at four phases.
        for i in 0..src.frames {
            let second = i / SR;
            let ms = (i % SR) as f64 * 1000. / SR as f64 - 560.;
            let low = (TAU * (ms / 4. + (second % 4) as f64 / 8.)).sin();
            let sample = if (-160.0..100.0).contains(&ms) {
                let high = (tail + (1. - tail) * (-ms / 5.).clamp(0., 1.)).min((ms + 160.) / 5.);
                let rise = if second < 4 { 1. } else { (ms / 5.).clamp(0., 1.) };
                high * (TAU * 7. * ms).sin() + body * rise * low
            } else {
                low
            };
            for ch in &mut voice.0 {
                ch[i] = (0.08 * sample) as f32;
            }
            for ch in &mut bed.0 {
                ch[i] = (0.12 * (TAU * 800. * i as f64 / SR as f64).sin()) as f32;
            }
        }
        let review = review_with_inserts(&voice, &bed, src.clone(), src, false, true).unwrap();
        assert!(review.plan.rides.is_empty());
        let spans = review.foundation.unwrap().response.unwrap().deess_spans;
        let cues: Vec<_> = review.observations.iter().filter(|n| n.kind == "possible_sibilance").collect();
        assert_eq!((cues.len(), spans.len()), (8, 8));
        for (i, [start, end]) in spans.into_iter().enumerate() {
            assert_eq!([start, end], [cues[i].start + HOP, cues[i].end - HOP]);
            assert_eq!(end, i * SR + 57 * HOP);
        }
    }

    #[test]
    fn wet_ends_at_the_quieter_tone_even_between_hops() {
        let src = Source {
            rate: SR,
            frames: 6 * SR,
            channels: 2,
        };
        let shifts = [0, 1, 3, 5, 7, 9];
        let mut voice = Audio::zeros(src.frames);
        let mut bed = Audio::zeros(src.frames);
        let ms = SR / 1000;
        for i in 0..src.frames {
            let t = TAU * i as f64 / SR as f64;
            let at = (i % SR) as f64 / ms as f64 - (400 + shifts[i / SR]) as f64;
            // A 160 ms burst with 5 ms fades, then 100 ms at -18 dB relative.
            let sample = if (0.0..160.0).contains(&at) {
                (7000. * t).sin() * (at.min(160. - at) / 5.).min(1.)
            } else {
                let gain = if (160.0..260.0).contains(&at) { 10_f64.powf(-0.9) } else { 1. };
                gain * (1000. * t).sin()
            };
            for ch in &mut voice.0 {
                ch[i] = (0.08 * sample) as f32;
            }
            for ch in &mut bed.0 {
                ch[i] = (0.12 * (800. * t).sin()) as f32;
            }
        }
        let review = review_with_inserts(&voice, &bed, src.clone(), src, false, true).unwrap();
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        assert_eq!(f.deess_threshold_db, Some(-29.));
        let spans = f.response.unwrap().deess_spans;
        let cues: Vec<_> = review.observations.iter().filter(|n| n.kind == "possible_sibilance").collect();
        assert_eq!((cues.len(), spans.len()), (6, 6));
        for (i, [start, end]) in spans.into_iter().enumerate() {
            let transition = i * SR + (560 + shifts[i]) * ms;
            assert_eq!(start, cues[i].start + HOP);
            assert!(start <= transition - 120 * ms);
            assert_eq!(end, transition);
            assert!(end < cues[i].end - HOP);
        }
    }

    #[test]
    fn wet_end_protects_short_spans_and_high_or_unconfirmed_endings() {
        let mut voice = Audio::zeros(8 * HOP);
        let end = 7 * HOP;
        for (hz, level, expected) in [(1000., 0.01, 6 * HOP), (7000., 0.01, end), (1000., 0.08, end), (1000., 0., end)] {
            for (i, sample) in voice.0[0].iter_mut().enumerate() {
                let (freq, amp) = if i < 6 * HOP { (7000., 0.08) } else { (hz, level) };
                *sample = (amp * (TAU * freq * i as f64 / SR as f64).sin()) as f32;
            }
            assert_eq!(wet_end(&voice, HOP, end), expected);
            assert_eq!(wet_end(&voice, 4 * HOP, end), end);
            // A brief dip before the original end lacks support if highs resume.
            voice.0[0].copy_within(5 * HOP..6 * HOP, end);
            assert_eq!(wet_end(&voice, HOP, end), end);
        }
    }

    #[test]
    fn high_energy_at_a_window_join_keeps_the_original_end() {
        let mut voice = Audio::zeros(8 * HOP);
        let end = 7 * HOP;
        for (i, sample) in voice.0[0].iter_mut().enumerate() {
            let ms = (i as f64 - end as f64) * 1000. / SR as f64;
            let high = (TAU * 7. * ms).sin();
            let edge = (2. - ms.abs()).clamp(0., 1.);
            *sample = if ms < -10. {
                (0.08 * high) as f32
            } else {
                (0.01 * ((TAU * ms).sin() + 0.28 * edge * high)) as f32
            };
        }
        assert!(clear_of_highs(&voice, end - HOP, end - HOP));
        assert!(clear_of_highs(&voice, end, end));
        assert!(!clear_of_highs(&voice, end - HOP, end));
        assert_eq!(wet_end(&voice, HOP, end), end);
    }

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
    fn borderline_context_cannot_switch_on_an_insert_with_a_change_of_origin() {
        // Shorten the lead-in to two of three identical bursts. At zero
        // shift six 10 ms centers pass on each, but fewer than 60 of 100
        // do on the finer grid. One more millisecond loses a coarse vote.
        const MS: usize = SR / 1000;
        for (lead, pad) in [(46, 0), (46, 1), (46, 5), (46, 10), (76, 0), (76, 1), (76, 5)] {
            let src = Source {
                rate: SR,
                frames: (4000 + pad) * MS,
                channels: 2,
            };
            let mut voice = Audio::zeros(src.frames);
            let mut bed = Audio::zeros(src.frames);
            for i in 0..4000 * MS {
                let ms = i / MS;
                let high = [1000, 2100, 3200].into_iter().any(|start| (start..start + 118).contains(&ms));
                let quiet = [1000, 2100].into_iter().any(|start| (start - 180..start - lead).contains(&ms));
                let t = TAU * (i % MS) as f64 / SR as f64;
                let hz = if high { 7000. } else { 1000. };
                for ch in &mut voice.0 {
                    ch[i + pad * MS] = ((if quiet { 0.0001 } else { 0.04 }) * (hz * t).sin()) as f32;
                }
                for ch in &mut bed.0 {
                    ch[i + pad * MS] = (0.04 * (800. * TAU * i as f64 / SR as f64).sin()) as f32;
                }
            }
            let review = review_with_inserts(&voice, &bed, src.clone(), src, false, true).unwrap();
            assert!(review.plan.rides.is_empty());
            let f = review.foundation.unwrap();
            let r = f.response.unwrap();
            if lead == 76 {
                assert_eq!(f.deess_threshold_db, Some(-35.));
                assert_eq!(r.deess_spans.len(), 3);
                assert_eq!(r.deess_confirmed, None);
            } else {
                if pad % 10 == 0 {
                    assert_eq!(f.sibilant_events, 3);
                    assert_eq!(r.deess_above_threshold, Some(3));
                    assert_eq!(r.deess_confirmed, Some(1));
                }
                assert_eq!((f.deess_threshold_db, r.deess_ratio, f.leveling_threshold_db), (None, None, None));
                assert!(r.deess_spans.is_empty());
            }
        }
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
