use super::{HOP, SR, median, rounded};

/// Largest measured gap AA corrects with the faders. Dry exports against a
/// mastered backing regularly differ by more than 12 dB. Beyond this limit a
/// wrong or damaged file is more likely, so AA leaves the balance alone.
pub(super) const LIMIT_DB: f64 = 24.;

/// The quietest voices on finished records sit this far under the backing. No target goes lower.
/// The matched balance above is the reference for every check. The step to the target comes after them.
pub(super) const MOST_UNDER_DB: f64 = 5.;

// Join zero trim at 1 dB to full trim at 1.5 dB without a fader jump.
pub(super) fn trim(delta: f64) -> f64 {
    if delta.abs() <= 1. {
        0.
    } else if delta.abs() < 1.5 {
        rounded(3. * (delta.abs() - 1.) * delta.signum())
    } else {
        rounded(delta.clamp(-LIMIT_DB, LIMIT_DB))
    }
}

// Try halfway back, or the nearest feasible hundredth in the preview helper's
// 0.10–1.00 dB range. Moving strictly between the two faders preserves both
// absolute and relative limits even after the shared headroom trim.
fn trial(full: f64, [low, high]: [f64; 2], planned: f64) -> Option<f64> {
    // A rounded zero trim can hide a raw gap just outside the deadband.
    if low < -1. || high > 1. {
        return None;
    }
    let amount = (planned.abs() * 100.).round() as i32;
    (10..=100)
        .filter(|&step| step < amount)
        .filter(|&step| {
            let moved = planned.signum() * f64::from(amount - step) / 100.;
            [full, low, high].iter().all(|gap| (gap - moved).abs() <= 1.)
        })
        .min_by_key(|step| (amount - 2 * step).abs())
        .map(|step| -planned.signum() * f64::from(step) / 100.)
}

/// Withhold paired measurements only. The gate and phrase boundaries stay fixed.
pub(super) fn check(offsets: &[f64], hops: &[usize], samples: usize, full: f64, planned: f64) -> Option<String> {
    const WINDOW: usize = 8 * SR / HOP;
    if samples < 16 * SR || offsets.len() <= WINDOW {
        return None;
    }
    // Sort once. Each omission removes a contiguous range of chronological indices.
    let mut order: Vec<_> = (0..offsets.len()).collect();
    order.sort_unstable_by(|&a, &b| offsets[a].total_cmp(&offsets[b]));
    let mut best = 0;
    let mut selected = None;
    let mut omitted = [0_f64; 2];
    for start in (0..=samples / HOP - WINDOW).step_by(WINDOW / 2) {
        let left = hops.partition_point(|&i| i < start);
        let right = hops.partition_point(|&i| i < start + WINDOW);
        let kept = offsets.len() - (right - left);
        if left == right || kept < WINDOW {
            continue;
        }
        let mut remaining = order.iter().copied().filter(|&i| i < left || i >= right);
        let lower = offsets[remaining.nth((kept - 1) / 2)?];
        let delta = if kept.is_multiple_of(2) {
            (lower + offsets[remaining.next()?]) / 2.
        } else {
            lower
        };
        let alternative = trim(delta);
        // Compare rounded changes, including equal moves in opposite directions.
        let change = ((alternative - planned).abs() * 100.).round() as i32;
        if change < 100 || change < best || delta.abs() > LIMIT_DB {
            continue;
        }
        let deviations: Vec<_> = offsets[..left].iter().chain(&offsets[right..]).map(|x| (x - delta).abs()).collect();
        if median(&deviations) > 6. {
            continue;
        }
        if change > best {
            best = change;
            selected = Some((start * HOP / SR, alternative));
            omitted = [delta; 2];
        } else {
            // Keep the earliest cue. A step fitting both extrema fits every tied median.
            omitted[0] = omitted[0].min(delta);
            omitted[1] = omitted[1].max(delta);
        }
    }
    let (t, alternative) = selected?;
    let mut note = format!(
        "Balance sensitivity | Without {t}-{} s the estimated relative vocal trim changes from {planned:+.2} to {alternative:+.2} dB. Compare that passage with the rest before moving the fader. The plan keeps the full recording estimate.",
        t + 8
    );
    if let Some(step) = trial(full, omitted, planned) {
        let gaps = if omitted[0] == omitted[1] {
            "Both estimated gaps"
        } else {
            "The full recording gap and all tied omission gaps"
        };
        note.push_str(&format!(
            " Optional vocal trial | Try {step:+.2} dB from the planned fader in scripts/preview.cjs (--trial-vocal-db={step:+.2}). {gaps} would be within 1 dB before rides and FX. Match loudness and check headroom."
        ));
    }
    Some(note)
}

#[cfg(test)]
mod tests {
    use super::{SR, check, median, trial, trim};

    #[test]
    fn fader_trial_fits_both_unrounded_gaps() {
        for sign in [-1., 1.] {
            let check = |full: f64, omitted: f64| trial(full * sign, [omitted * sign; 2], trim(full * sign));
            assert_eq!(check(1.637, 0.803), Some(-0.82 * sign));
            assert_eq!(check(1.637, -0.803), None);
            // An omitted gap just beyond 1 dB also produces a rounded zero trim.
            assert_eq!(check(1.637, 1.001), None);
            assert_eq!(check(1.644, -0.36), None);
            assert_eq!(check(1.637, -0.36), Some(-sign));
            assert_eq!(check(2.4, 0.6), Some(-sign));
            assert_eq!(check(3., 1.), Some(-sign));
            assert_eq!(check(3.01, 1.), None);
            assert_eq!(check(1.333, -0.66), Some(-0.66 * sign));
        }
    }

    #[test]
    fn non_neutral_ties_keep_the_earliest_warning_without_a_trial() {
        let hops: Vec<_> = (0..2000).collect();
        // +3.281 rounds to +3.28, just as far from the plan as zero.
        // +1.001 rounds to zero trim but is outside the raw deadband.
        for cells in [[(800, 3.281), (400, 1.64), (800, 0.8)], [(1050, 1.64), (625, 0.8), (325, 1.001)]] {
            let offsets: Vec<_> = cells.into_iter().flat_map(|(n, gap)| std::iter::repeat_n(gap, n)).collect();
            let full = median(&offsets);
            assert_eq!(full, 1.64);
            let note = check(&offsets, &hops, 20 * SR, full, trim(full)).unwrap();
            assert!(note.contains("Without 0-8 s") && note.contains("from +1.64 to +0.00 dB"), "{note}");
            assert!(!note.contains("--trial-vocal-db"), "{note}");
        }
    }

    #[test]
    fn weaker_or_unreliable_omissions_do_not_veto_the_trial() {
        let hops: Vec<_> = (0..2000).collect();
        // First case: the last omission leaves [-4, 3.28, 10] with MAD > 6.
        // Second case: two weaker 3 dB alternatives precede the winning ties.
        for (levels, cue) in [
            ([-4., 3.28, 10., 1.64, 0.8], "Without 4-12 s"),
            ([-0.5, 0.8, 1.64, 3., 3.], "Without 8-16 s"),
        ] {
            let offsets: Vec<_> = levels.into_iter().flat_map(|gap| std::iter::repeat_n(gap, 400)).collect();
            let full = median(&offsets);
            let note = check(&offsets, &hops, 20 * SR, full, trim(full)).unwrap();
            assert!(note.contains(cue) && note.contains("--trial-vocal-db=-0.82"), "{note}");
        }
    }
}
