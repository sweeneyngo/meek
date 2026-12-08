use std::f64::consts::{LN_2, PI};

use serde::Serialize;

use crate::dsp::{NB, SR, T, biquad_power};
use crate::features::{Profile, SCALARS};
use crate::fmt::{g3, num, signed, stamp};
use crate::sections::Section;
use crate::space::{FLOOR, note_name};
use crate::stats::{db, mean, median, percentile, pymax};

const SECTION_MIN: f64 = 1.0;
const DELAY_LEVEL_TOL: f64 = 4.0;
const RIDE_MIN: f64 = 1.5;
const MISSING: f64 = 20.0;
const TAIL_ROOM: f64 = 16.0;
const SHELVES: [(Kind, &[f64]); 2] = [
    (Kind::LowShelf, &[200.0, 300.0, 400.0]),
    (Kind::HighShelf, &[3000.0, 5000.0, 8000.0, 10000.0]),
];
const BELL_WIDTHS: [f64; 3] = [0.5, 1.0, 2.0];

fn tol(key: &str) -> f64 {
    match key {
        "level" | "micro" => 1.0,
        "spread" => 1.5,
        "presence_p10" | "sib_peak" | "tail_highs" | "tail_lows" => 2.0,
        "tail_rt60" => 0.3,
        _ => 3.0,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub enum Kind {
    #[serde(rename = "bell")]
    Bell,
    #[serde(rename = "low shelf")]
    LowShelf,
    #[serde(rename = "high shelf")]
    HighShelf,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Bell => "bell",
            Kind::LowShelf => "low shelf",
            Kind::HighShelf => "high shelf",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Band {
    pub kind: Kind,
    pub freq: f64,
    pub gain: f64,
    pub bw: f64,
}

pub fn biquad(band: &Band) -> ([f64; 3], [f64; 3]) {
    let a_ = 10f64.powf(band.gain / 40.0);
    let w = 2.0 * PI * band.freq / SR as f64;
    let cw = w.cos();
    if band.kind == Kind::Bell {
        let alpha = w.sin() * (LN_2 / 2.0 * band.bw * w / w.sin()).sinh();
        return (
            [1.0 + alpha * a_, -2.0 * cw, 1.0 - alpha * a_],
            [1.0 + alpha / a_, -2.0 * cw, 1.0 - alpha / a_],
        );
    }
    let s = (2.0 * a_).sqrt() * w.sin();
    let sign = if band.kind == Kind::HighShelf { 1.0 } else { -1.0 };
    let b = [
        a_ * ((a_ + 1.0) + sign * (a_ - 1.0) * cw + s),
        a_ * (-2.0 * sign * ((a_ - 1.0) + sign * (a_ + 1.0) * cw)),
        a_ * ((a_ + 1.0) + sign * (a_ - 1.0) * cw - s),
    ];
    let a = [
        (a_ + 1.0) - sign * (a_ - 1.0) * cw + s,
        2.0 * sign * ((a_ - 1.0) - sign * (a_ + 1.0) * cw),
        (a_ + 1.0) - sign * (a_ - 1.0) * cw - s,
    ];
    (b, a)
}

pub fn response(band: &Band) -> [f64; NB] {
    let (b, a) = biquad(band);
    T.centers.map(|f| db(biquad_power(&b, &a, f)))
}

fn round1(x: f64) -> f64 {
    format!("{x:.1}").parse().unwrap_or(x)
}

fn rms(r: &[f64]) -> f64 {
    if r.is_empty() {
        0.0
    } else {
        (r.iter().map(|v| v * v).sum::<f64>() / r.len() as f64).sqrt()
    }
}

pub fn fit_eq(target: &[f64], mask: &[bool], floor_hz: f64) -> (Vec<Band>, f64, f64) {
    let mut candidates: Vec<Band> = (0..NB)
        .filter(|&b| mask[b])
        .flat_map(|b| {
            BELL_WIDTHS.map(|bw| Band {
                kind: Kind::Bell,
                freq: T.centers[b],
                gain: 0.0,
                bw,
            })
        })
        .collect();
    for (kind, freqs) in SHELVES {
        candidates.extend(freqs.iter().filter(|&&f| f >= floor_hz).map(|&freq| Band {
            kind,
            freq,
            gain: 0.0,
            bw: 1.0,
        }));
    }
    let centered = |r: &[f64]| -> Vec<f64> {
        let kept: Vec<f64> = (0..NB).filter(|&b| mask[b]).map(|b| r[b]).collect();
        let m = mean(&kept);
        kept.iter().map(|v| v - m).collect()
    };
    let units: Vec<Vec<f64>> = candidates
        .iter()
        .map(|c| centered(&response(&Band { gain: 6.0, ..c.clone() }).map(|v| v / 6.0)))
        .collect();
    let mut residual = centered(target);
    let (start, mut bands) = (rms(&residual), Vec::new());
    for _ in 0..4 {
        let scored = candidates.iter().zip(&units).map(|(c, u)| {
            let uu: f64 = u.iter().map(|v| v * v).sum();
            let g = (residual.iter().zip(u).map(|(a, b)| a * b).sum::<f64>() / uu.max(1e-9)).clamp(-12.0, 12.0);
            (rms(&residual.iter().zip(u).map(|(r, v)| r - g * v).collect::<Vec<_>>()), g, c)
        });
        let Some((err, gain, best)) = scored.fold(None, |acc: Option<(f64, f64, &Band)>, s| match acc {
            Some(a) if a.0 <= s.0 => Some(a),
            _ => Some(s),
        }) else {
            break;
        };
        if gain.abs() < 1.0 || rms(&residual) - err < 0.25 {
            break;
        }
        let band = Band {
            gain: round1(gain),
            ..best.clone()
        };
        residual = residual.iter().zip(centered(&response(&band))).map(|(r, v)| r - v).collect();
        bands.push(band);
    }
    let after = rms(&residual);
    (bands, start, after)
}

pub fn eq_level_change(bands: &[Band], band_power: &[f64]) -> f64 {
    let weighted: Vec<f64> = (0..NB).map(|b| 10f64.powf(band_power[b] / 10.0) * T.k_band[b]).collect();
    let mut gain = [0.0; NB];
    for band in bands {
        for (g, r) in gain.iter_mut().zip(response(band)) {
            *g += r;
        }
    }
    db(weighted.iter().zip(gain).map(|(w, g)| w * 10f64.powf(g / 10.0)).sum()) - db(weighted.iter().sum())
}

pub fn median_interval(x: &[f64]) -> (f64, f64) {
    let mut s = x.to_vec();
    s.sort_by(f64::total_cmp);
    let n = s.len();
    let (mut pmf, mut cdf) = (0.5f64.powi(n as i32), Vec::with_capacity(n + 1));
    for i in 0..=n {
        let prev = cdf.last().copied();
        cdf.push(prev.map_or(pmf, |c| c + pmf));
        pmf *= (n - i) as f64 / (i + 1) as f64;
    }
    let k = cdf.iter().filter(|&&c| c <= 0.025).count().max(1);
    (s[k - 1], s[n - k])
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Why {
    Fine,
    Mono,
    Unmeasured,
    Bleedy,
    BothDry,
    Dry,
}

fn state(key: &str, r: &Profile, u: &Profile) -> Why {
    let at_floor = |p: &Profile, k: &str| p.get(k) <= FLOOR + 0.5;
    if key == "width" {
        return if at_floor(u, "width") && !at_floor(r, "width") {
            Why::Mono
        } else {
            Why::Fine
        };
    }
    if !key.starts_with("tail") {
        return Why::Fine;
    }
    let (rs, us) = (&r.space, &u.space);
    if !(rs.tail_early.is_finite() && us.tail_early.is_finite()) {
        return Why::Unmeasured;
    }
    if rs.tail_early < rs.tail_floor + if key == "tail_early" { 6.0 } else { TAIL_ROOM } {
        return Why::Bleedy;
    }
    if at_floor(u, "tail_early") {
        return if at_floor(r, "tail_early") { Why::BothDry } else { Why::Dry };
    }
    if r.get(key).is_finite() && u.get(key).is_finite() {
        Why::Fine
    } else {
        Why::Unmeasured
    }
}

fn advise(key: &str, d: f64, r: f64, ratio: f64, why: Why) -> String {
    match why {
        Why::Unmeasured => return "can't measure (too few clean phrase gaps)".into(),
        Why::BothDry => return "ok (both dry)".into(),
        Why::Bleedy => return "reference too bleedy to judge this".into(),
        Why::Dry if key == "tail_early" => {
            return format!("yours is dry: add reverb until the tail sits ~{} dB under the phrase", num(-r, 0));
        }
        Why::Dry => return "n/a until there's a tail".into(),
        Why::Mono => return format!("yours is mono: add stereo returns (original side/mid {} dB)", num(r, 0)),
        Why::Fine => {}
    }
    if d.abs() < tol(key) {
        return "ok".into();
    }
    let up = d > 0.0;
    let pick = |a: &str, b: &str| if up { a.to_string() } else { b.to_string() };
    match key {
        "level" => format!("{} the vocal {} dB", pick("lower", "raise"), num(d.abs(), 1)),
        "spread" => pick(
            "phrase levels swing more than the original: ride the phrases below",
            "phrase levels are flatter than the original: ease the leveling",
        ),
        "micro" => {
            if up {
                format!(
                    "compress harder: ~{}x your current ratio, or ~{} dB more gain reduction on peaks",
                    num(ratio, 1),
                    num(d, 0)
                )
            } else {
                "more compressed than the original: ease ratio or threshold".into()
            }
        }
        "presence_p10" => pick(
            "pokes out of 1-5 kHz more than the original",
            "buried in 1-5 kHz at its quietest moments: apply the EQ, then duck the inst's 1-5 kHz under the vocal",
        ),
        "sib_peak" => {
            if up {
                format!("esses {} dB hotter than the original: de-ess more", num(d, 1))
            } else {
                "esses duller than the original: ease the de-esser or add air".into()
            }
        }
        "tail_early" => format!("{} reverb sends ~{} dB", pick("lower", "raise"), num(d.abs(), 0)),
        "tail_rt60" => format!("{} reverb decay to ~{} s", pick("shorten", "lengthen"), num(r, 1)),
        "tail_highs" => format!(
            "returns are {} dB {} above 4 kHz: {}",
            num(d.abs(), 0),
            pick("brighter", "darker"),
            pick("high-cut or shelf them down", "open up the high-cut")
        ),
        "tail_lows" => format!(
            "returns are {} dB {} below 400 Hz: {}",
            num(d.abs(), 0),
            pick("muddier", "thinner"),
            pick("raise the low-cut on the returns", "lower the low-cut on the returns")
        ),
        "tail_width" => pick(
            "reverb tail is wider than the original's",
            "reverb tail is narrower than the original's: use stereo/wider returns",
        ),
        _ => pick(
            "wider than the original: narrow the returns",
            "narrower than the original: wider/stereo returns or doubles",
        ),
    }
}

fn delay_line(r: &Profile, u: &Profile) -> String {
    let (rs, us) = (&r.space, &u.space);
    let describe = |p: &crate::space::Space| {
        format!(
            "every {} ms ({}), first echo {} dB under the phrase, repeats {} dB each",
            num(1000.0 * p.delay, 0),
            note_name(p.delay, r.tempo),
            num(p.delay_level, 0),
            num(p.delay_feedback, 0)
        )
    };
    let (has_r, has_u) = (rs.delay.is_finite(), us.delay.is_finite());
    if !has_r && rs.tail_early < rs.tail_floor + TAIL_ROOM {
        return format!(
            "Delay: the original's tail is within {TAIL_ROOM:.0} dB of the bleed, too close to hear echoes in; set the delay by ear"
        );
    }
    match (has_r, has_u) {
        (false, false) => return "Delay: neither has audible echoes in the phrase gaps: ok".into(),
        (false, true) => return format!("Delay: the original has no audible echoes; yours echoes {}", describe(us)),
        (true, false) => return format!("Delay: the original echoes {}; yours has none: add a delay send", describe(rs)),
        (true, true) => {}
    }
    let mut fixes = Vec::new();
    if (us.delay / rs.delay - 1.0).abs() > 0.05 {
        fixes.push(format!("set time to {} ms", num(1000.0 * rs.delay, 0)));
    }
    let level_gap = us.delay_level - rs.delay_level;
    if level_gap.abs() >= DELAY_LEVEL_TOL {
        fixes.push(format!(
            "{} the delay send ~{} dB",
            if level_gap > 0.0 { "lower" } else { "raise" },
            num(level_gap.abs(), 0)
        ));
    }
    let fb_gap = us.delay_feedback - rs.delay_feedback;
    if fb_gap.abs() >= 3.0 {
        fixes.push(format!("{} feedback", if fb_gap > 0.0 { "less" } else { "more" }));
    }
    let verdict = if fixes.is_empty() { "ok".to_string() } else { fixes.join("; ") };
    format!(
        "Delay: original {}\n       yours    {}\n       {verdict}",
        describe(rs),
        describe(us)
    )
}

type Pair = ([f64; 3], [f64; 3]);

struct SectionRow {
    start: f64,
    end: f64,
    name: String,
    inst_db: f64,
    orig: f64,
    yours: f64,
    diff: f64,
    advice: String,
}

fn section_rows(sections: &[Section], pairs: &[Pair], level_d: f64) -> Vec<SectionRow> {
    sections
        .iter()
        .map(|Section(a, b, name, inst_db)| {
            let inside: Vec<(f64, f64)> = pairs
                .iter()
                .filter(|(u, _)| *a <= (u[0] + u[1]) / 2.0 && (u[0] + u[1]) / 2.0 < *b)
                .map(|(u, r)| (u[2], r[2]))
                .collect();
            let row = |orig: f64, yours: f64, diff: f64, advice: String| SectionRow {
                start: *a,
                end: *b,
                name: name.clone(),
                inst_db: *inst_db,
                orig,
                yours,
                diff,
                advice,
            };
            if inside.is_empty() {
                return row(f64::NAN, f64::NAN, f64::NAN, "no vocal".into());
            }
            let orig = median(&inside.iter().map(|p| p.1).collect::<Vec<_>>());
            let yours = median(&inside.iter().map(|p| p.0).collect::<Vec<_>>()) - level_d;
            let d = yours - orig;
            let advice = if d.abs() < SECTION_MIN {
                "ok".into()
            } else {
                format!("{} this section {} dB", if d > 0.0 { "lower" } else { "raise" }, num(d.abs(), 1))
            };
            row(orig, yours, d, advice)
        })
        .collect()
}

#[derive(Clone, Debug, Serialize)]
pub struct TimelinePhrase {
    pub start: f64,
    pub end: f64,
    pub orig: f64,
    pub yours: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct TimelineSection {
    pub start: f64,
    pub end: f64,
    pub name: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Timeline {
    pub phrases: Vec<TimelinePhrase>,
    pub sections: Vec<TimelineSection>,
    pub level_change: f64,
}

pub type House = [f64; SCALARS.len()];

fn swing(offs: &[f64]) -> f64 {
    percentile(offs, 90.0) - percentile(offs, 10.0)
}

struct Metric {
    key: &'static str,
    label: &'static str,
    orig: f64,
    yours: f64,
    house: f64,
    diff: Option<f64>,
}

pub fn report(name: &str, r: &Profile, u: &Profile, house: Option<&House>, house_n: usize, lag_ms: f64, corr: f64) -> (String, Timeline) {
    let all: Vec<Pair> = u.phrases.iter().copied().zip(r.phrases.iter().copied()).collect();
    let missing: Vec<[f64; 3]> = all.iter().filter(|(a, b)| a[2] - b[2] < -MISSING).map(|p| p.0).collect();
    let pairs: Vec<Pair> = all.into_iter().filter(|(a, b)| a[2] - b[2] >= -MISSING).collect();
    let diffs: Vec<f64> = pairs.iter().map(|(a, b)| a[2] - b[2]).collect();
    let level_d = median(&diffs);
    let ref_offsets: Vec<f64> = pairs.iter().map(|p| p.1[2]).collect();
    let (ref_level, ref_swing) = (median(&ref_offsets), swing(&ref_offsets));

    let (rf0, uf0) = (r.f0, u.f0);
    let pitched = rf0[1].is_finite() && uf0[1].is_finite();
    let floor_hz = if pitched { 1.5 * pymax(rf0[1], uf0[1]) } else { 500.0 };
    let target: Vec<f64> = r.tone.iter().zip(&u.tone).map(|(a, b)| a - b).collect();
    let mask: Vec<bool> = (0..NB)
        .map(|b| T.centers[b] >= floor_hz && r.band_snr[b] - r.bleed_bands[b] >= 6.0)
        .collect();
    let (bands, before, after) = fit_eq(&target, &mask, floor_hz);
    let level_after_eq = level_d + eq_level_change(&bands, &u.band_power);

    let hv = |key: &str| house.map_or(f64::NAN, |h| SCALARS.iter().position(|k| *k == key).map_or(f64::NAN, |i| h[i]));
    let row = |key: &'static str, label: &'static str, diff: Option<f64>| Metric {
        key,
        label,
        orig: r.get(key),
        yours: u.get(key),
        house: hv(key),
        diff,
    };
    let dynamics = [
        Metric {
            key: "level",
            label: "Level vs inst, after the EQ below",
            orig: ref_level,
            yours: ref_level + level_d,
            house: hv("level"),
            diff: Some(level_after_eq),
        },
        Metric {
            key: "spread",
            label: "Phrase-to-phrase swing (p90-p10)",
            orig: ref_swing,
            yours: swing(&pairs.iter().map(|p| p.0[2]).collect::<Vec<_>>()),
            house: hv("spread"),
            diff: None,
        },
        row("micro", "Syllable dynamics (p90-p10)", None),
        row(
            "presence_p10",
            "Presence 1-5k, worst 10%, level-matched",
            Some(u.presence_p10 - r.presence_p10 - level_d),
        ),
        row(
            "sib_peak",
            "Esses 5-10k vs inst p99, level-matched",
            Some(u.sib_peak - r.sib_peak - level_d),
        ),
    ];
    let space = [
        row("tail_early", "Reverb level 0.1-0.3 s after phrase (dB)", None),
        row("tail_rt60", "Reverb decay, RT60 (s)", None),
        row("tail_highs", "Reverb tone: highs vs mids (dB)", None),
        row("tail_lows", "Reverb tone: lows vs mids (dB)", None),
        row("tail_width", "Reverb tail width, side/mid (dB)", None),
        row("width", "Vocal width while singing, side/mid (dB)", None),
    ];
    let ratio = u.micro / pymax(r.micro, 0.1);
    let table = |title: &str, metrics: &[Metric]| -> Vec<String> {
        let mut out = vec![
            String::new(),
            format!("{title:44} {:>7} {:>7} {:>7} {:>6}  action", "orig", "yours", "house", "diff"),
        ];
        for m in metrics {
            let d = m.diff.unwrap_or(m.yours - m.orig);
            let advice = advise(m.key, d, m.orig, ratio, state(m.key, r, u));
            out.push(format!(
                "{:44} {:>7} {:>7} {:>7} {:>6}  {advice}",
                format!("  {}", m.label),
                num(m.orig, 1),
                num(m.yours, 1),
                num(m.house, 1),
                signed(d, 1)
            ));
        }
        out
    };

    let mut lines = vec![format!("meek: {name}: your vocal vs the original"), String::new()];
    lines.push(format!(
        "alignment: your vocal shifted {} ms (onset match {}); measured over {} of the original's {} phrases",
        signed(lag_ms, 0),
        num(corr, 2),
        diffs.len(),
        r.phrases.len()
    ));
    if !missing.is_empty() {
        let mut stamps = missing
            .iter()
            .take(8)
            .map(|p| format!("{}-{}", stamp(p[0]), stamp(p[1])))
            .collect::<Vec<_>>()
            .join(", ");
        if missing.len() > 8 {
            stamps.push_str(" ...");
        }
        lines.push(format!(
            "skipped {} phrases where yours is >{MISSING:.0} dB quieter than the original (missing line, or bleed in the reference): {stamps}",
            missing.len()
        ));
    }
    lines.push(format!("reference bleed: {} dB vs inst (lower is cleaner)", num(r.bleed, 0)));
    let (lo, hi) = median_interval(&diffs);
    lines.push(format!(
        "level difference before EQ: {} dB (95% interval {} to {})",
        signed(level_d, 1),
        signed(lo, 1),
        signed(hi, 1)
    ));
    lines.extend(table("Level and dynamics", &dynamics));
    lines.extend(table("Space", &space));
    lines.extend([String::new(), delay_line(r, u)]);
    if house.is_some() {
        lines.push(format!("(house = median of your {house_n} reference songs)"));
    }

    let sections = section_rows(&r.sections, &pairs, level_d);
    lines.extend([
        String::new(),
        format!(
            "Sections (same letter = similar instrumental; name them with `reference --sections`). Yours is after the {} dB level change:",
            signed(-level_d, 1)
        ),
    ]);
    lines.push(format!(
        "  {:14} {:13} {:>6} {:>6} {:>6} {:>6}  action",
        "section", "time", "inst", "orig", "yours", "diff"
    ));
    for s in &sections {
        lines.push(format!(
            "  {:14} {:>6}-{:6} {:>6} {:>6} {:>6} {:>6}  {}",
            s.name.chars().take(14).collect::<String>(),
            stamp(s.start),
            stamp(s.end),
            signed(s.inst_db, 1),
            num(s.orig, 1),
            num(s.yours, 1),
            signed(s.diff, 1),
            s.advice
        ));
    }
    lines.push("  (inst = section loudness vs the song average; orig/yours = vocal vs inst, dB)".into());

    if !pitched {
        lines.extend([
            String::new(),
            "No pitch found in one of the vocals, so the EQ fit starts at a fixed 500 Hz.".into(),
        ]);
    }
    if !mask.contains(&true) {
        lines.extend([
            String::new(),
            "Tone: no bands where the original vocal clears the reference bleed by 6 dB; can't fit an EQ".into(),
        ]);
    } else {
        let top = (0..NB).filter(|&b| mask[b]).map(|b| T.centers[b]).fold(f64::NEG_INFINITY, f64::max);
        lines.extend([
            String::new(),
            format!(
                "Tone: EQ to match the original's balance, fitted {} Hz-{} kHz",
                num(floor_hz, 0),
                num(top / 1000.0, 1)
            ),
        ]);
        lines.push(format!(
            "  shape mismatch {} dB rms -> {} dB rms with these bands (ReaEQ):",
            num(before, 1),
            num(after, 1)
        ));
        for b in &bands {
            let width = if b.kind == Kind::Bell {
                format!("  bandwidth {} oct", num(b.bw, 1))
            } else {
                String::new()
            };
            lines.push(format!(
                "    {:10} {:>7} Hz  {:>5} dB{width}",
                b.kind.name(),
                num(b.freq, 0),
                signed(b.gain, 1)
            ));
        }
        if bands.is_empty() {
            lines.push("    none needed".into());
        }
        let m = mean(&(0..NB).filter(|&b| mask[b]).map(|b| target[b]).collect::<Vec<_>>());
        let label = |f: f64| if f >= 1000.0 { format!("{}k", g3(f / 1000.0)) } else { num(f, 0) };
        let by_band: Vec<String> = (0..NB)
            .filter(|&b| mask[b])
            .map(|b| format!("{}:{}", label(T.centers[b]), signed(-(target[b] - m), 0)))
            .collect();
        lines.push(format!("  yours minus original by band (dB): {}", by_band.join(" ")));
    }

    let semis = if pitched { 12.0 * (uf0[1] / rf0[1]).log2() } else { f64::NAN };
    lines.extend([
        String::new(),
        format!(
            "Voice: original {}-{} Hz, yours {}-{} Hz ({} semitones); below {} Hz tone depends on the voice, so it isn't matched",
            num(rf0[0], 0),
            num(rf0[2], 0),
            num(uf0[0], 0),
            num(uf0[2], 0),
            signed(semis, 0),
            num(floor_hz, 0)
        ),
    ]);
    if uf0[0].is_finite() {
        lines.push(format!(
            "  high-pass around {} Hz (your lowest note is {} Hz; energy below it is {} dB of the vocal)",
            num(0.8 * uf0[0], 0),
            num(uf0[0], 0),
            num(u.sub_bass, 0)
        ));
    }

    let rides: Vec<(f64, f64, f64)> = pairs
        .iter()
        .zip(&diffs)
        .filter(|(_, d)| (*d - level_d).abs() >= RIDE_MIN)
        .map(|((u, _), d)| (u[0], u[1], -(d - level_d)))
        .collect();
    lines.extend([
        String::new(),
        format!(
            "Phrase rides to apply after the level change ({} off by >= {RIDE_MIN} dB):",
            rides.len()
        ),
    ]);
    if rides.is_empty() {
        lines.push("  none".into());
    }
    lines.extend(
        rides
            .iter()
            .map(|(s, e, d)| format!("  {}-{}  {} dB", stamp(*s), stamp(*e), signed(*d, 1))),
    );
    let timeline = Timeline {
        phrases: pairs
            .iter()
            .map(|(u, r)| TimelinePhrase {
                start: u[0],
                end: u[1],
                orig: r[2],
                yours: u[2] - level_d,
            })
            .collect(),
        sections: sections
            .iter()
            .map(|s| TimelineSection {
                start: s.start,
                end: s.end,
                name: s.name.clone(),
            })
            .collect(),
        level_change: -level_d,
    };
    (lines.join("\n"), timeline)
}
