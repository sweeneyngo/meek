//! Confirm short pre-FX cuts on nearby analysis grids before writing automation.

use super::{Audio, HOP, MixPlan, Ride, SR, amp, db, median, sections::Section};
use crate::dsp::{Framer, T};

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

// Shifted checks only need K power. Match features::band_power's f32 products,
// bin order, f64 sum and final f32 rounding. Check channel identity once, on
// the first candidate, so a later stereo passage cannot be mistaken for mono.
fn levels(audio: &Audio) -> impl FnMut(usize) -> f64 + '_ {
    let [left, right] = &audio.0;
    let identical = left.len() == right.len() && left.iter().zip(right).all(|(l, r)| l.to_bits() == r.to_bits());
    let mut framer = Framer::new(audio);
    let weights = &T.k_weight;
    move |at| {
        let (left, right) = if identical {
            let one = framer.left_at_sample(at);
            (one, one)
        } else {
            let [l, r] = framer.at_sample(at);
            (l.as_slice(), r.as_slice())
        };
        let mut k = 0f64;
        for ((l, r), w) in left.iter().zip(right).zip(weights) {
            k += f64::from((l.norm_sqr() + r.norm_sqr()) * w);
        }
        db(f64::from(k as f32).max(1e-20))
    }
}

/// Moves may never touch, or the later one is refused.
fn apart(a: &Ride, b: &Ride) -> bool {
    a.end < b.start || a.start > b.end
}

/// Anything this long is a passage, not an accent.
pub(super) const PASSAGE: usize = 4 * SR;
/// Across 12 finished songs the voice typically stays within about 4 dB of its usual
/// distance from the backing, measured over four seconds. Only the excess is ridden.
const WANDER_DB: f64 = 4.;
pub(super) const MOST_RIDE_DB: f64 = 6.;
/// Smaller moves are hardly noticeable, so they stay suggestions.
const LEAST_RIDE_DB: f64 = 1.5;

/// Ease the voice down where the backing falls away, and up where it is still covered.
pub(super) fn follow(p: &mut MixPlan, sections: &mut Vec<Section>, (voice, bed): (&[f64], &[f64]), gate: f64, limit: usize) {
    const SECOND: usize = SR / HOP;
    let count = voice.len().min(bed.len());
    let mut gaps = vec![None; count];
    for &[a, z] in &p.phrases {
        for i in a / HOP..(z / HOP).min(count) {
            if voice[i] >= gate && voice[i] > -85. && bed[i] > -75. {
                let at = i * HOP;
                let lift: f64 = p
                    .rides
                    .iter()
                    .filter(|r| r.passage() && (r.start..r.end).contains(&at))
                    .map(|r| r.gain_db)
                    .sum();
                gaps[i] = Some(voice[i] + lift - bed[i]);
            }
        }
    }
    let all: Vec<_> = gaps.iter().flatten().copied().collect();
    // A short clip cannot show what is usual for the song.
    if all.len() < 30 * SECOND {
        return;
    }
    let usual = median(&all);
    // One value per second, from the four seconds around it.
    let need: Vec<f64> = (0..count / SECOND)
        .map(|s| {
            let from = (s * SECOND).saturating_sub(3 * SECOND / 2);
            let near: Vec<_> = gaps[from..(from + 4 * SECOND).min(count)].iter().flatten().copied().collect();
            let taken = p.rides.iter().any(|r| r.passage() && r.start < (s + 1) * SR && r.end > s * SR);
            if near.len() * 3 < 4 * SECOND || taken {
                return 0.;
            }
            let away = median(&near) - usual;
            (away.clamp(-WANDER_DB, WANDER_DB) - away).clamp(-MOST_RIDE_DB, MOST_RIDE_DB)
        })
        .collect();
    // Change gain at the quietest moment within a second, so it falls between words.
    let quiet = |second: usize| {
        let at = second * SECOND;
        (at.saturating_sub(SECOND)..(at + SECOND).min(count))
            .min_by(|&a, &b| voice[a].total_cmp(&voice[b]))
            .unwrap_or(at)
            * HOP
    };
    let mut s = 0;
    while s < need.len() {
        let first = s;
        while s < need.len() && need[s] != 0. && need[s].signum() == need[first].signum() {
            s += 1;
        }
        if s > first {
            let gain = (median(&need[first..s]) * 10.).round() / 10.;
            let floor = p
                .rides
                .iter()
                .filter(|r| r.passage() && r.end <= (s + 1) * SR)
                .map(|r| r.end + HOP)
                .max()
                .unwrap_or(HOP);
            let ceiling = p
                .rides
                .iter()
                .filter(|r| r.passage() && r.start > first * SR)
                .map(|r| r.start - HOP)
                .min()
                .unwrap_or(limit);
            let ride = Ride {
                start: quiet(first).max(floor),
                end: quiet(s).min(ceiling).min(limit),
                gain_db: gain,
            };
            if gain.abs() >= LEAST_RIDE_DB && ride.end >= ride.start + PASSAGE {
                p.rides.retain(|r| apart(r, &ride));
                sections.retain(|x| x.end <= ride.start || x.start >= ride.end);
                p.reasons.push(format!(
                    "{:.2}-{:.2} s. The voice {} here than usual for this song. Moved {gain:+.1} dB before FX. Lower or bypass the pre-FX envelope if that is deliberate.",
                    ride.start as f64 / SR as f64,
                    ride.end as f64 / SR as f64,
                    if gain < 0. { "stands out further" } else { "sits further back" }
                ));
                p.rides.push(ride);
            }
        } else {
            s += 1;
        }
    }
    p.rides.sort_by_key(|r| r.start);
}

/// Smaller moves stay suggestions. A quieter passage is often deliberate.
pub(super) const LEAST_LIFT_DB: f64 = 3.;

/// Raise a passage whose voice drops at least 6 dB under a steady backing.
/// Every shifted grid must agree. The rest of the drop stays in place.
pub(super) fn lift(p: &mut MixPlan, sections: &mut Vec<Section>, limit: usize) {
    sections.retain(|s| {
        let steady = s.shifted_auditions_db.iter().all(|x| x.is_some_and(|db| db >= LEAST_LIFT_DB));
        let start = s.start.max(HOP);
        let meets = p.rides.iter().any(|r| r.passage() && r.end == start);
        let ride = Ride {
            start: if meets { start + HOP } else { start },
            end: s.end.min(limit),
            gain_db: s.audition_db,
        };
        if s.basis != "vocal" || s.audition_db < LEAST_LIFT_DB || !steady || ride.end < ride.start + 4 * ride.ramp() {
            return true;
        }
        p.rides.retain(|r| apart(r, &ride));
        p.reasons.push(format!(
            "{:.2}-{:.2} s. The voice drops {:.1} dB while the backing holds. Raised {:.1} dB before FX. Lower or bypass the pre-FX envelope if the drop is deliberate.",
            ride.start as f64 / SR as f64,
            ride.end as f64 / SR as f64,
            -s.vocal_change_db,
            ride.gain_db
        ));
        p.rides.push(ride);
        false
    });
    p.rides.sort_by_key(|r| r.start);
}

/// Sample peak with the lifts applied. Cuts never raise it.
pub(super) fn peak(v: &Audio, rides: &[Ride]) -> f64 {
    let lifted = rides.iter().filter(|r| r.gain_db > 0.).map(|r| {
        let top =
            v.0.iter()
                .flat_map(|c| &c[r.start.min(c.len())..r.end.min(c.len())])
                .fold(0f64, |a, &x| a.max(f64::from(x).abs()));
        top * amp(r.gain_db)
    });
    lifted.fold(super::peak(v), f64::max)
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
        let (v, b) = frames.get_or_insert_with(|| (levels(vocal), levels(backing)));
        let step = SR / 2000;
        let offsets = (step..HOP).step_by(step).filter(|&offset| offset != HOP / 2);
        for offset in std::iter::once(HOP / 2).chain(offsets) {
            let shifted: Vec<_> = (a..z).map(|i| v(i * HOP + offset)).collect();
            let matches = jumps(
                &shifted,
                |j| {
                    let at = (a + j) * HOP + offset;
                    (at <= backing.len()).then(|| b(at))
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::band_power;

    #[test]
    fn shifted_levels_match_full_band_analysis_bit_for_bit() {
        let mut audio = Audio::zeros(13 * HOP + 37);
        let mut seed = 7_u32;
        for i in 0..audio.len() {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let sample = (seed as i32) as f32 / i32::MAX as f32;
            audio.0[0][i] = sample;
            audio.0[1][i] = sample;
        }
        let check = |audio: &Audio| {
            let mut original = Framer::new(audio);
            let mut shifted = levels(audio);
            for at in (0..audio.len())
                .step_by(SR / 2000)
                .chain([audio.len(), audio.len() + crate::dsp::N])
            {
                let expected = db(f64::from(band_power(original.at_sample(at)).0).max(1e-20));
                assert_eq!(shifted(at).to_bits(), expected.to_bits(), "at sample {at}");
            }
        };
        check(&audio);
        // A single unequal sample at the very end must take the stereo path.
        *audio.0[1].last_mut().unwrap() = 0.;
        check(&audio);
        audio.0[1].fill(0.);
        check(&audio);
    }
}
