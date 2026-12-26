pub fn db(x: f64) -> f64 {
    10.0 * x.max(1e-12).log10()
}

pub fn mean(v: &[f64]) -> f64 {
    if v.is_empty() {
        f64::NAN
    } else {
        v.iter().sum::<f64>() / v.len() as f64
    }
}

pub fn mean32(v: &[f32]) -> f64 {
    if v.is_empty() {
        f64::NAN
    } else {
        v.iter().map(|&x| f64::from(x)).sum::<f64>() / v.len() as f64
    }
}

fn sorted(v: &[f64]) -> Option<Vec<f64>> {
    if v.is_empty() || v.iter().any(|x| x.is_nan()) {
        return None;
    }
    let mut s = v.to_vec();
    s.sort_by(f64::total_cmp);
    Some(s)
}

fn lerp(a: f64, b: f64, t: f64) -> f64 {
    let d = b - a;
    if t >= 0.5 { b - d * (1.0 - t) } else { a + d * t }
}

pub fn percentile(v: &[f64], q: f64) -> f64 {
    let Some(s) = sorted(v) else { return f64::NAN };
    let (n, q) = (s.len(), q / 100.0);
    let virt = n as f64 * q + (1.0 - q) - 1.0;
    let lo = virt.floor();
    let at = |i: f64| s[(i.max(0.0) as usize).min(n - 1)];
    lerp(at(lo), at(lo + 1.0), virt - lo)
}

pub fn median(v: &[f64]) -> f64 {
    let Some(s) = sorted(v) else { return f64::NAN };
    let n = s.len();
    if n % 2 == 1 { s[n / 2] } else { (s[n / 2 - 1] + s[n / 2]) / 2.0 }
}

pub fn nanmedian(v: &[f64]) -> f64 {
    median(&v.iter().copied().filter(|x| !x.is_nan()).collect::<Vec<_>>())
}

pub fn nanmean(v: &[f64]) -> f64 {
    mean(&v.iter().copied().filter(|x| !x.is_nan()).collect::<Vec<_>>())
}

pub fn argmax(v: &[f64]) -> usize {
    v.iter().enumerate().fold(0, |best, (i, &x)| if x > v[best] { i } else { best })
}

/// Where the top of the curve through `v[i]` and its two neighbours lies, which can be between them.
pub fn peak(v: &[f64], i: usize) -> f64 {
    let (Some(before), Some(after)) = (i.checked_sub(1).map(|b| v[b]), v.get(i + 1)) else {
        return i as f64;
    };
    let bend = before - 2.0 * v[i] + after;
    i as f64 + if bend < 0.0 { 0.5 * (before - after) / bend } else { 0.0 }
}

pub fn pymax(a: f64, b: f64) -> f64 {
    if b > a { b } else { a }
}

pub fn clip<T>(v: &[T], a: isize, b: isize) -> &[T] {
    let n = v.len() as isize;
    let a = a.clamp(0, n) as usize;
    let b = b.clamp(0, n) as usize;
    if a < b { &v[a..b] } else { &[] }
}

pub fn smooth(x: &[f32], n: usize) -> Vec<f64> {
    let half = (n / 2) as isize;
    (0..x.len() as isize)
        .map(|i| clip(x, i - half, i + half + 1).iter().map(|&v| f64::from(v)).sum::<f64>() / n as f64)
        .collect()
}

pub fn runs(mask: &[bool]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut start = None;
    for (i, &m) in mask.iter().chain(std::iter::once(&false)).enumerate() {
        match (m, start) {
            (true, None) => start = Some(i),
            (false, Some(s)) => {
                out.push((s, i));
                start = None;
            }
            _ => {}
        }
    }
    out
}

/// Pearson's r of two equally long series; 0 if either is flat.
pub fn correlation(x: &[f64], y: &[f64]) -> f64 {
    // Both at once: every turn of a knob asks for hundreds of these.
    let (sx, sy) = x.iter().zip(y).fold((0.0, 0.0), |(sx, sy), (a, b)| (sx + a, sy + b));
    let (mx, my) = (sx / x.len() as f64, sy / y.len() as f64);
    let (mut dot, mut xx, mut yy) = (0.0, 0.0, 0.0);
    for (a, b) in x.iter().zip(y) {
        let (a, b) = (a - mx, b - my);
        dot += a * b;
        xx += a * a;
        yy += b * b;
    }
    let norm = (xx * yy).sqrt();
    if norm > 0.0 { dot / norm } else { 0.0 }
}

pub fn polyfit_slope(x: &[f64], y: &[f64]) -> f64 {
    let (mx, my) = (mean(x), mean(y));
    let sxy: f64 = x.iter().zip(y).map(|(a, b)| (a - mx) * (b - my)).sum();
    let sxx: f64 = x.iter().map(|a| (a - mx) * (a - mx)).sum();
    sxy / sxx
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percentile_matches_numpy_linear() {
        let v = [3.0, 1.0, 4.0, 1.0, 5.0, 9.0, 2.0, 6.0];
        assert!((percentile(&v, 90.0) - 6.899_999_999_999_999).abs() < 1e-12);
        assert!((percentile(&v, 10.0) - 1.0).abs() < 1e-12);
        assert_eq!(median(&v), 3.5);
        assert!(percentile(&[], 50.0).is_nan());
    }

    #[test]
    fn runs_find_true_stretches() {
        assert_eq!(runs(&[false, true, true, false, true]), vec![(1, 3), (4, 5)]);
    }

    #[test]
    fn smooth_is_centred_with_zero_padding() {
        assert_eq!(smooth(&[3.0, 3.0, 3.0], 3), vec![2.0, 3.0, 2.0]);
    }
}
