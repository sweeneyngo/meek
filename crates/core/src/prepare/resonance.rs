//! A repeated narrow line is a listening cue, never a prescription for EQ.
use super::{Audio, HOP, MixPlan, Observation, SR, Serialize, Track, median, rounded};
use crate::dsp::{BINS, Framer, N, Pitcher};

const BIN: f64 = SR as f64 / N as f64;
const STEP: usize = 4; // One spectrum every 40 ms.

#[derive(Debug, Clone, Serialize)]
pub struct PeakSupport {
    pub start: usize,
    pub end: usize,
    pub pitch_hz: f64,
    pub frequency_hz: f64,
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
// Veto this cue when a fundamental and second partial also explain the line.
// The extra pitch is ambiguous, so leave it out of the report.
fn possible_harmony(power: &[f32], total: f64, hz: f64) -> bool {
    // Reuse the pitch search range and the supporting partial power floor.
    // Both lower peaks must project to the candidate within one bin.
    (3..=(hz / 100.) as usize).any(|n| {
        let f = hz / n as f64;
        f <= 900.
            && (1..=2).all(|h| {
                let expected = f * f64::from(h);
                let k = (expected / BIN).round() as usize;
                let share = f64::from(power[k - 1] + power[k] + power[k + 1]) / total;
                share >= 0.003
                    && power[k] > power[k - 1]
                    && power[k] >= power[k + 1]
                    && (frequency(power, k) - expected).abs() * n as f64 <= BIN * f64::from(h)
            })
    })
}

fn backing_line(bed: &mut Framer<'_>, i: usize, hz: f64, power: &mut [f32]) -> bool {
    let bins = bed.at(i);
    for (j, p) in power.iter_mut().enumerate() {
        *p = bins[0][j].norm_sqr() + bins[1][j].norm_sqr();
    }
    let total = power.iter().map(|&p| f64::from(p)).sum::<f64>();
    let k = (hz / BIN).round() as usize;
    total > 1e-8 && (k - 1..=k + 1).any(|j| narrow(power, j, total).is_some())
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

pub(super) fn listen(x: &Audio, b: &Audio, vt: &Track, plan: &MixPlan, levels: &[f64], gate: f64, limit: usize) -> Option<Observation> {
    let upper = (0.5 * plan.vocal.rate as f64 - 8. * BIN).min(4500.);
    if upper <= 1000. || plan.phrases.is_empty() {
        return None;
    }
    let mut voice = Framer::new(x);
    let mut bed = Framer::new(b);
    let mut pitcher = Pitcher::default();
    let mut power = vec![0.; BINS];
    let mut frames = vec![];
    let mut rests = vec![];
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
        let f0 = pitch(&power, total, &mut pitcher);
        let line = ((1000.0 / BIN).floor() as usize..=(upper / BIN).ceil() as usize)
            .filter_map(|k| {
                let share = narrow(&power, k, total)?;
                let hz = frequency(&power, k);
                if !(1000.0..=upper).contains(&hz) {
                    return None;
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
            *rests.last_mut()? = Some(hz);
            continue;
        };
        if levels[i] >= gate.max(-85.) && pos + N / 2 <= b.len() && !backing_line(&mut bed, i, hz, &mut power) {
            *frames.last_mut()? = Some(Hit { pitch, hz, share });
        }
    }

    let notes = stable(&frames);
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
        if rests.windows(3).any(|w| w.iter().all(|f| f.is_some_and(|v| (v - hz).abs() <= BIN))) {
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
            support: support.into_iter().cloned().collect(),
        });
    }
    None
}
