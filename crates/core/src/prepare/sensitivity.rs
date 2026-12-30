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

/// Withhold paired measurements only. The gate and phrase boundaries stay fixed.
pub(super) fn check(offsets: &[f64], hops: &[usize], samples: usize, planned: f64) -> Option<String> {
    const WINDOW: usize = 8 * SR / HOP;
    if samples < 16 * SR || offsets.len() <= WINDOW {
        return None;
    }
    // Sort once. Each omission removes a contiguous range of chronological indices.
    let mut order: Vec<_> = (0..offsets.len()).collect();
    order.sort_unstable_by(|&a, &b| offsets[a].total_cmp(&offsets[b]));
    let mut best = 0;
    let mut note = None;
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
        let t = start * HOP / SR;
        note = Some(format!(
            "Balance sensitivity | Without {t}-{} s the estimated relative vocal trim changes from {planned:+.2} to {alternative:+.2} dB. Compare that passage with the rest before moving the fader. The plan keeps the full recording estimate.",
            t + 8
        ));
    }
    note
}
