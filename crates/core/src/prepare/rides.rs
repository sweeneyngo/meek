//! Confirm short pre-FX cuts on nearby analysis grids before writing automation.

use super::{Audio, HOP, MixPlan, Ride, SR, db, median};
use crate::{dsp::Framer, features::band_power};

// Search one phrase. Use identical duration, level and backing checks on
// every grid. Only the original grid supplies times to the project.
fn jumps(
    voice: &[f64],
    mut bed: impl FnMut(usize) -> Option<f64>,
    gate: f64,
    origin: usize,
    mut skipped: impl FnMut(&Ride, &str),
) -> Vec<Ride> {
    let local = median(voice);
    let mut out = vec![];
    let mut i = 20;
    while i + 20 < voice.len() {
        if voice[i] < local + 5. {
            i += 1;
            continue;
        }
        let first = i;
        while i < voice.len() && voice[i] >= local + 5. {
            i += 1;
        }
        if !(8..=35).contains(&(i - first)) || i + 20 >= voice.len() {
            continue;
        }
        let before = median(&voice[first - 20..first]);
        let after = median(&voice[i..i + 20]);
        if (before - after).abs() > 2. || (before - local).abs() > 2. || (after - local).abs() > 2. {
            continue;
        }
        // Only fetch backing spectra for plausible jumps. Require a
        // majority of paired active frames in each of the three windows.
        let mut relative = |a: usize, z: usize| {
            let paired: Vec<_> = (a..z)
                .filter(|&j| voice[j] >= gate && voice[j] > -85.)
                .filter_map(|j| bed(j).filter(|&x| x > -75.).map(|b| voice[j] - b))
                .collect();
            (paired.len() * 2 > z - a).then(|| median(&paired))
        };
        let cut = Ride {
            start: origin + first * HOP,
            end: origin + i * HOP,
            gain_db: -3.,
        };
        match (relative(first - 20, first), relative(first, i), relative(i, i + 20)) {
            (Some(left), Some(center), Some(right)) if center - left.max(right) >= 3. => {
                out.push(cut);
                i += 20;
            }
            (Some(_), Some(_), Some(_)) => skipped(&cut, "Vocal rise relative to the backing is below the proposed 3 dB cut."),
            _ => skipped(&cut, "Too little paired audio around this accent."),
        }
    }
    out
}

fn level(framer: &mut Framer<'_>, at: usize) -> f64 {
    db(f64::from(band_power(framer.at_sample(at)).0).max(1e-20))
}

pub(super) fn plan(p: &mut MixPlan, vocal: &Audio, backing: &Audio, voice: &[f64], bed: &[f64], gate: f64) {
    let mut report = |cut: &Ride, why: &str| {
        p.reasons.push(format!(
            "{:.3}-{:.3} s kept at unity. {why}",
            cut.start as f64 / SR as f64,
            cut.end as f64 / SR as f64
        ));
    };
    let mut frames = None;
    for &[start, end] in &p.phrases {
        let (a, z) = (start / HOP, end / HOP);
        if z - a < 60 {
            continue;
        }
        let mut cuts = jumps(&voice[a..z], |j| bed.get(a + j).copied(), gate, start, &mut report);
        if cuts.is_empty() {
            continue;
        }

        // The 10 ms clock can hide a dip or move a neighboring median
        // across a cutoff. Keep the original phrase and activity gate,
        // but remeasure it every 0.5 ms within a hop. A second grid can
        // only veto an edit. Test half a hop first for a quick rejection.
        let (v, b) = frames.get_or_insert_with(|| (Framer::new(vocal), Framer::new(backing)));
        let step = SR / 2000;
        let offsets = (step..HOP).step_by(step).filter(|&offset| offset != HOP / 2);
        for offset in std::iter::once(HOP / 2).chain(offsets) {
            let shifted: Vec<_> = (a..z).map(|i| level(v, i * HOP + offset)).collect();
            let matches = jumps(
                &shifted,
                |j| {
                    let at = (a + j) * HOP + offset;
                    (at <= backing.len()).then(|| level(b, at))
                },
                gate,
                start + offset,
                |_, _| {},
            );
            cuts.retain(|cut| {
                let stable = matches
                    .iter()
                    .any(|r| r.start.abs_diff(cut.start) <= HOP && r.end.abs_diff(cut.end) <= HOP);
                if !stable {
                    report(cut, "The proposed cut depends on analysis timing. Check the accent by ear.");
                }
                stable
            });
            if cuts.is_empty() {
                break;
            }
        }
        p.rides.extend(cuts);
    }
}
