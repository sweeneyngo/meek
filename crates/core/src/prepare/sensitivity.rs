use super::{HOP, SR, median, rounded};

// Join zero trim at 1 dB to full trim at 1.5 dB without a fader jump.
pub(super) fn trim(delta: f64) -> f64 {
    if delta.abs() <= 1. {
        0.
    } else if delta.abs() < 1.5 {
        rounded(3. * (delta.abs() - 1.) * delta.signum())
    } else {
        rounded(delta.clamp(-6., 6.))
    }
}

// Try halfway back, or the nearest feasible hundredth in the preview helper's
// 0.10–1.00 dB range. Moving strictly between the two faders preserves both
// absolute and relative limits even after the shared headroom trim.
fn trial(full: f64, omitted: f64, planned: f64) -> Option<f64> {
    if omitted.abs() > 1. {
        return None;
    }
    let amount = (planned.abs() * 100.).round() as i32;
    (10..=100)
        .filter(|&step| step < amount)
        .filter(|&step| {
            let moved = planned.signum() * f64::from(amount - step) / 100.;
            (full - moved).abs() <= 1. && (omitted - moved).abs() <= 1.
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
        // Compare hundredths so ties keep the first window.
        let change = ((alternative - planned).abs() * 100.).round() as i32;
        if change < 100 || change <= best || delta.abs() > 12. {
            continue;
        }
        let deviations: Vec<_> = offsets[..left].iter().chain(&offsets[right..]).map(|x| (x - delta).abs()).collect();
        if median(&deviations) > 6. {
            continue;
        }
        best = change;
        selected = Some((start * HOP / SR, delta, alternative));
    }
    let (t, omitted, alternative) = selected?;
    let mut note = format!(
        "Balance sensitivity | Without {t}-{} s the estimated relative vocal trim changes from {planned:+.2} to {alternative:+.2} dB. Compare that passage with the rest before moving the fader. The plan keeps the full recording estimate.",
        t + 8
    );
    if let Some(step) = trial(full, omitted, planned) {
        note.push_str(&format!(
            " Optional vocal trial | Try {step:+.2} dB from the planned fader in scripts/preview.cjs (--trial-vocal-db={step:+.2}). Both estimated gaps would be within 1 dB before rides and FX. Match loudness and check headroom."
        ));
    }
    Some(note)
}

#[cfg(test)]
mod tests {
    use super::{trial, trim};

    #[test]
    fn fader_trial_fits_both_unrounded_gaps() {
        for sign in [-1., 1.] {
            let check = |full: f64, omitted: f64| trial(full * sign, omitted * sign, trim(full * sign));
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
}
