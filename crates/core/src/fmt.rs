pub fn num(x: f64, prec: usize) -> String {
    special(x, false).unwrap_or_else(|| format!("{x:.prec$}"))
}

pub fn signed(x: f64, prec: usize) -> String {
    special(x, true).unwrap_or_else(|| format!("{x:+.prec$}"))
}

fn special(x: f64, plus: bool) -> Option<String> {
    let sign = if x.is_sign_negative() {
        "-"
    } else if plus {
        "+"
    } else {
        ""
    };
    if x.is_nan() {
        Some(format!("{}nan", if plus { "+" } else { "" }))
    } else if x.is_infinite() {
        Some(format!("{sign}inf"))
    } else {
        None
    }
}

pub fn g3(x: f64) -> String {
    let exp: i32 = format!("{x:.2e}").split('e').nth(1).and_then(|e| e.parse().ok()).unwrap_or(0);
    let s = format!("{x:.*}", (2 - exp).max(0) as usize);
    if s.contains('.') {
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    } else {
        s
    }
}

pub fn stamp(t: f64) -> String {
    format!("{}:{:04.1}", (t / 60.0).floor() as i64, t.rem_euclid(60.0))
}

/// A time in a song the way a player shows it, and the way `go` takes it.
pub fn clock(seconds: f64) -> String {
    format!("{}:{:02}", seconds as u64 / 60, seconds as u64 % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_python_format() {
        assert_eq!(format!("{:>7}", num(f64::NAN, 1)), "    nan");
        assert_eq!(signed(f64::NAN, 1), "+nan");
        assert_eq!(signed(-0.04, 1), "-0.0");
        assert_eq!(g3(1.0), "1");
        assert_eq!(g3(1.2599), "1.26");
        assert_eq!(g3(10.079), "10.1");
        assert_eq!(g3(12.699), "12.7");
        assert_eq!(stamp(75.25), "1:15.2");
        assert_eq!(stamp(5.0), "0:05.0");
    }
}
