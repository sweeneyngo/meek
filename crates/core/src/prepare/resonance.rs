//! A repeated narrow line is a listening cue, never a prescription for EQ.
use super::{Audio, HOP, MixPlan, Observation, SR, Serialize, Track, median, rounded};
use crate::dsp::{BINS, Framer, N, Pitcher};

const BIN: f64 = SR as f64 / N as f64;
const STEP: usize = 4; // One spectrum every 40 ms.
const MAX_HZ: f64 = 4500.;
const GRID: f64 = 2.; // Spacing for the stricter frequency test on short notes.

#[derive(Debug, Clone, Serialize)]
pub struct PeakSupport {
    pub start: usize,
    pub end: usize,
    pub pitch_hz: f64,
    pub frequency_hz: f64,
}

/// Centers of matching spectra on the plan clock. Gaps can include rejected
/// harmonics, silence or a missing tone. Never turn these points into an edit.
#[derive(Debug, Serialize)]
pub struct ToneEvidence {
    pub readings: usize,
    pub first_frame: usize,
    pub last_frame: usize,
    pub largest_spacing_frames: usize,
    pub audition_frame: usize,
}

struct Hit {
    pitch: f64,
    hz: f64,
    share: f64,
}

// Use a three-bin peak and check both flanks independently. A broad hill
// or the slope beside a louder partial is weak evidence for a narrow line.
fn narrow(power: &[f32], k: usize, total: f64) -> Option<f64> {
    let center = power[k];
    if center <= power[k - 1] || center < power[k + 1] || center <= 2. * power[k - 2].max(power[k + 2]) {
        return None;
    }
    let share = f64::from(power[k - 1] + center + power[k + 1]) / total;
    if share < 0.005 {
        return None;
    }
    for flank in [&power[k - 8..k - 1], &power[k + 2..k + 9]] {
        if flank.iter().filter(|&&v| center >= 10. * v).count() < 4 {
            return None;
        }
    }
    Some(share)
}

// Interpolate the log-power peak so a stationary tone near a bin edge
// does not alternate between adjacent frequency estimates.
fn frequency(power: &[f32], k: usize) -> f64 {
    let log = |i: usize| f64::from(power[i].max(f32::MIN_POSITIVE)).ln();
    let a = log(k - 1) - log(k);
    let b = log(k + 1) - log(k);
    (k as f64 + 0.5 * (a - b) / (a + b)) * BIN
}

fn pitch(power: &[f32], total: f64, pitcher: &mut Pitcher) -> Option<f64> {
    let hz = f64::from(pitcher.f0(power));
    if !(100.0..=900.).contains(&hz) {
        return None;
    }
    // Require the fundamental plus two other low partials. Reject octave
    // ambiguity rather than treating a lone stable sine as pitched support.
    for n in 1..=3 {
        let k = (hz * f64::from(n) / BIN).round() as usize;
        let fraction = power[k - 1..=k + 1].iter().map(|&p| f64::from(p)).sum::<f64>() / total;
        if fraction < if n == 1 { 0.02 } else { 0.003 } {
            return None;
        }
    }
    Some(hz)
}

// A strong upper line can bias autocorrelation. Reconsider a harmonic veto
// only when the first three partials agree within one bin at the target
// frequency and all three put the line safely between harmonics.
fn near_harmonic(power: &[f32], hz: f64, f0: f64) -> bool {
    let order = (hz / f0).round();
    let tolerance = 2. * BIN + 0.01 * hz;
    let close = |f: f64| (hz - (hz / f).round() * f).abs() <= tolerance;
    if !close(f0) {
        return false;
    }
    if order <= 3. {
        return true;
    }
    let mut low = f64::INFINITY;
    let mut high = 0.0_f64;
    for n in [1., 2., 3.] {
        let k = (f0 * n / BIN).round() as usize;
        let Some(j) = (k - 1..=k + 1).find(|&j| power[j] > power[j - 1] && power[j] >= power[j + 1]) else {
            return true;
        };
        let estimate = frequency(power, j) / n;
        if !(100.0..=900.).contains(&estimate) || close(estimate) {
            return true;
        }
        low = low.min(estimate);
        high = high.max(estimate);
    }
    (high - low) * order > BIN
}

// A second, quieter singer may supply the same overtone on several notes.
// Require two other partials to explain the line. For a second harmonic
// check the third partial so the candidate cannot support itself.
// The extra pitch is ambiguous, so leave it out of the report.
fn possible_harmony(power: &[f32], total: f64, hz: f64) -> bool {
    // Reuse the pitch search range and the supporting partial power floor.
    // Both peaks must project to the candidate within one bin.
    (2..=(hz / 100.) as usize).any(|n| {
        let f = hz / n as f64;
        let partials = if n == 2 { [1, 3] } else { [1, 2] };
        f <= 900.
            && partials.into_iter().all(|h| {
                let expected = f * f64::from(h);
                // Near a bin boundary, interpolation of the candidate can
                // put the predicted partial on the other side of the peak.
                let bin = expected / BIN;
                (bin.floor() as usize..=bin.ceil() as usize).any(|k| {
                    let share = f64::from(power[k - 1] + power[k] + power[k + 1]) / total;
                    share >= 0.003
                        && power[k] > power[k - 1]
                        && power[k] >= power[k + 1]
                        && (frequency(power, k) - expected).abs() * n as f64 <= BIN * f64::from(h)
                })
            })
    })
}

fn backing_line(bed: &mut Framer<'_>, i: usize, hz: f64, power: &mut [f32]) -> bool {
    let bins = bed.at(i);
    for (j, p) in power.iter_mut().enumerate() {
        *p = bins[0][j].norm_sqr() + bins[1][j].norm_sqr();
    }
    let k = (hz / BIN).round() as usize;
    let shared = |spectrum: &[f32]| {
        let total = spectrum.iter().map(|&p| f64::from(p)).sum::<f64>();
        total > 1e-8 && (k - 1..=k + 1).any(|j| narrow(spectrum, j, total).is_some())
    };
    // A loud unrelated part on one side can mask a matching peak on the other.
    // Keep the pooled check too, including its absolute power floor.
    shared(power)
        || bins.iter().any(|channel| {
            for (p, bin) in power.iter_mut().zip(channel) {
                *p = bin.norm_sqr();
            }
            shared(power)
        })
}

fn stable(frames: &[Option<Hit>]) -> Vec<(PeakSupport, f64)> {
    let mut notes = vec![];
    let mut i = 0;
    while i < frames.len() {
        let Some(first) = &frames[i] else {
            i += 1;
            continue;
        };
        let start = i;
        let mut pitches = vec![];
        let mut frequencies = vec![];
        let mut shares = vec![];
        while let Some(Some(hit)) = frames.get(i) {
            if (hit.hz - first.hz).abs() > BIN || 1200. * (hit.pitch / first.pitch).log2().abs() > 40. {
                break;
            }
            pitches.push(hit.pitch);
            frequencies.push(hit.hz);
            shares.push(hit.share);
            i += 1;
        }
        // Six successive spectra span 200 ms between the first and last centers.
        if i - start >= 6 {
            notes.push((
                PeakSupport {
                    start: start * STEP * HOP,
                    end: (i - 1) * STEP * HOP,
                    pitch_hz: rounded(median(&pitches)),
                    frequency_hz: rounded(median(&frequencies)),
                },
                median(&shares),
            ));
        }
    }
    notes.sort_by(|a, b| b.1.total_cmp(&a.1));
    notes
}

#[derive(Clone, Default)]
struct Band {
    count: usize,
    shared: usize,
}

struct Unpitched {
    hz: f64,
    share: f64,
    power: f64,
}

// A second sound (e.g. low hum) can mask a continuous tone in a gap.
// Check the line's own power as well as its share of the whole spectrum.
fn interference(window: &[Option<Unpitched>], center: f64) -> bool {
    let mut low = f64::INFINITY;
    let mut high = 0.0_f64;
    let mut dominant = true;
    for reading in window {
        let Some(f) = reading else { return false };
        if (f.hz - center).abs() > BIN {
            return false;
        }
        dominant &= f.share > 0.5;
        low = low.min(f.power);
        high = high.max(f.power);
    }
    dominant || high <= low * 1.01
}

// A fixed line may outlast many rapid pitch changes. Count all narrow peaks
// before the harmonic veto, but require independent evidence after every veto.
// A peak votes once per overlapping 6 Hz band. Adjacent maxima in one
// spectrum are too far apart to vote twice for the same band.
fn bands(histogram: &mut [Band], hz: f64) -> &mut [Band] {
    let k = (hz / GRID).round() as usize;
    &mut histogram[k - 1..=k + 1]
}

fn persistent(histogram: &[Band], active: usize, frames: &[Option<Hit>], rests: &[Option<Unpitched>], limit: usize) -> Option<Observation> {
    let (k, band) = histogram.iter().enumerate().max_by_key(|(_, b)| b.count)?;
    if active < 25 || band.count * 100 < active * 65 {
        return None;
    }
    let center = k as f64 * GRID;
    let matches = |hz: f64| ((hz / GRID).round() - k as f64).abs() <= 1.;
    if rests.windows(4).any(|w| interference(w, center)) {
        return None;
    }
    let hits: Vec<_> = frames
        .iter()
        .enumerate()
        .filter_map(|(i, item)| {
            let hit = item.as_ref()?;
            matches(hit.hz).then_some((i * STEP * HOP, hit))
        })
        .collect();
    if hits.len() < 5 || hits.len() <= band.shared || hits.last()?.0 - hits.first()?.0 < SR {
        return None;
    }
    tone_observation(&hits, limit, false)
}

// Search only accepted readings. Keep one candidate, then check the entire
// recording once so clipping the search window cannot hide interference.
fn local_tone(histogram: &[Band], frames: &[Option<Hit>], rests: &[Option<Unpitched>], limit: usize) -> Option<Observation> {
    const STRIDE: usize = STEP * HOP;
    const WINDOW: usize = 6 * SR / STRIDE;
    if limit < 9 * SR {
        return None;
    }
    let mut votes = vec![0usize; histogram.len()];
    let mut best = None;
    let mut strongest = 24;
    for (index, window) in frames.windows(WINDOW).step_by(WINDOW / 2).enumerate() {
        let offset = index * (WINDOW / 2);
        if (offset + WINDOW) * STRIDE > limit {
            break;
        }
        votes.fill(0);
        for hit in window.iter().flatten() {
            let k = (hit.hz / GRID).round() as usize;
            for count in &mut votes[k - 1..=k + 1] {
                *count += 1;
            }
        }
        let (k, &count) = votes.iter().enumerate().max_by_key(|&(_, n)| n)?;
        if count <= strongest {
            continue;
        }
        let mut thirds = [0usize; 3];
        let hits: Vec<_> = window
            .iter()
            .enumerate()
            .filter_map(|(i, item)| {
                let hit = item.as_ref()?;
                if ((hit.hz / GRID).round() - k as f64).abs() > 1. {
                    return None;
                }
                thirds[i / (WINDOW / 3)] += 1;
                Some(((offset + i) * STRIDE, hit))
            })
            .collect();
        if thirds.iter().any(|&n| n < 4) || hits.last()?.0 - hits.first()?.0 < 3 * SR {
            continue;
        }
        if let Some(cue) = tone_observation(&hits, limit, true) {
            strongest = count;
            best = Some(cue);
        }
    }
    let cue = best?;
    if histogram
        .iter()
        .enumerate()
        .any(|(k, b)| b.shared > 0 && (k as f64 * GRID - cue.value).abs() <= BIN)
        || rests.windows(3).any(|w| interference(w, cue.value))
    {
        return None;
    }
    Some(cue)
}

fn tone_observation(hits: &[(usize, &Hit)], limit: usize, local: bool) -> Option<Observation> {
    // Require three pitches at least two semitones apart. Min and max
    // leave the widest possible interval for a third pitch between them.
    let (low, high) = hits
        .iter()
        .fold((f64::INFINITY, 0.0_f64), |(lo, hi), (_, h)| (lo.min(h.pitch), hi.max(h.pitch)));
    let (pos, _) = hits
        .iter()
        .filter(|(_, h)| (h.pitch / low).log2() >= 2. / 12. && (high / h.pitch).log2() >= 2. / 12.)
        .max_by(|a, b| a.1.share.total_cmp(&b.1.share))?;
    Some(Observation {
        start: pos.saturating_sub(SR),
        end: (pos + SR).min(limit),
        kind: if local { "local_tone" } else { "persistent_tone" },
        confidence: "tentative",
        metric: "frequency_hz",
        value: rounded(median(&hits.iter().map(|(_, h)| h.hz).collect::<Vec<_>>())),
        cue: if local {
            "Listen here for a fixed tone. The readings come from one six-second analysis window. Compare nearby words and check the backing for bleed. This cue adds no EQ."
        } else {
            "Solo the vocal here. Listen for a fixed tone as the pitch changes. Check the backing for bleed before editing. This cue adds no EQ."
        },
        tone_evidence: Some(ToneEvidence {
            readings: hits.len(),
            first_frame: hits.first()?.0,
            last_frame: hits.last()?.0,
            largest_spacing_frames: hits.windows(2).map(|w| w[1].0 - w[0].0).max()?,
            audition_frame: *pos,
        }),
        support: vec![],
    })
}

pub(super) fn listen(x: &Audio, b: &Audio, vt: &Track, plan: &MixPlan, levels: &[f64], gate: f64, limit: usize) -> Option<Observation> {
    let upper = (0.5 * plan.vocal.rate as f64 - 8. * BIN).min(MAX_HZ);
    if upper <= 1000. || plan.phrases.is_empty() {
        return None;
    }
    let mut voice = Framer::new(x);
    let mut bed = Framer::new(b);
    let mut pitcher = Pitcher::default();
    let mut power = vec![0.; BINS];
    let mut frames = vec![];
    let mut rests = vec![];
    let mut histogram = vec![Band::default(); (MAX_HZ / GRID) as usize + 2];
    let mut active = 0;
    for i in (0..limit / HOP).step_by(STEP) {
        let pos = i * HOP;
        frames.push(None);
        rests.push(None);
        if pos < N / 2 || pos + N / 2 > limit || levels[i] < gate - 18. || vt.side[i] > vt.mid[i] {
            continue;
        }
        let bins = voice.at(i);
        for (j, p) in power.iter_mut().enumerate() {
            *p = ((bins[0][j] + bins[1][j]) * 0.5).norm_sqr();
        }
        let total = power.iter().map(|&p| f64::from(p)).sum::<f64>();
        if total <= 1e-8 {
            continue;
        }
        let eligible = levels[i] >= gate.max(-85.) && pos + N / 2 <= b.len();
        active += usize::from(eligible);
        let f0 = pitch(&power, total, &mut pitcher);
        let line = ((1000.0 / BIN).floor() as usize..=(upper / BIN).ceil() as usize)
            .filter_map(|k| {
                let share = narrow(&power, k, total)?;
                let hz = frequency(&power, k);
                if !(1000.0..=upper).contains(&hz) {
                    return None;
                }
                if eligible {
                    for band in bands(&mut histogram, hz) {
                        band.count += 1;
                    }
                }
                if f0.is_some_and(|f| near_harmonic(&power, hz, f) || possible_harmony(&power, total, hz)) {
                    return None;
                }
                Some((hz, share))
            })
            .max_by(|a, b| a.1.total_cmp(&b.1));
        let Some((hz, share)) = line else {
            continue;
        };
        let Some(pitch) = f0 else {
            *rests.last_mut()? = Some(Unpitched {
                hz,
                share,
                power: share * total,
            });
            continue;
        };
        if eligible {
            if backing_line(&mut bed, i, hz, &mut power) {
                for band in bands(&mut histogram, hz) {
                    band.shared += 1;
                }
            } else {
                *frames.last_mut()? = Some(Hit { pitch, hz, share });
            }
        }
    }
    stationary(&frames, &rests)
        .or_else(|| persistent(&histogram, active, &frames, &rests, limit.min(b.len())))
        .or_else(|| local_tone(&histogram, &frames, &rests, limit.min(b.len())))
}

fn stationary(frames: &[Option<Hit>], rests: &[Option<Unpitched>]) -> Option<Observation> {
    let notes = stable(frames);
    for (candidate, _) in &notes {
        let hz = candidate.frequency_hz;
        let mut support: Vec<&PeakSupport> = vec![candidate];
        for (other, _) in &notes {
            // Comparing each frequency to the strongest one alone allows a
            // spread of two bins when that example lies in the middle.
            if support
                .iter()
                .all(|s| (other.frequency_hz - s.frequency_hz).abs() <= BIN && (other.pitch_hz / s.pitch_hz).log2().abs() >= 0.25)
            {
                support.push(other);
                if support.len() == 3 {
                    break;
                }
            }
        }
        if support.len() != 3 {
            continue;
        }
        // A line persisting without a supported pitch could be interference.
        if rests
            .windows(3)
            .any(|w| w.iter().all(|f| f.as_ref().is_some_and(|v| (v.hz - hz).abs() <= BIN)))
        {
            continue;
        }
        return Some(Observation {
            start: candidate.start,
            end: candidate.end,
            kind: "stationary_peak",
            confidence: "tentative",
            metric: "frequency_hz",
            value: hz,
            cue: "Listen for a whistle on all three notes with the backing muted. Leave the tone alone if it follows the voice. This cue adds no EQ.",
            tone_evidence: None,
            support: support.into_iter().cloned().collect(),
        });
    }
    None
}
