//! Observations about the dry export. They never change the plan.
use super::{Audio, HOP, MixPlan, T, Track, median, rounded};
use crate::dsp::{Framer, NB, SR};
use crate::features::band_power;
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct Observation {
    pub start: usize,
    pub end: usize,
    pub kind: &'static str,
    pub confidence: &'static str,
    pub metric: &'static str,
    pub value: f64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub support: Vec<super::PeakSupport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tone_evidence: Option<super::ToneEvidence>,
    pub cue: &'static str,
}

fn runs(mask: &[bool]) -> impl Iterator<Item = (usize, usize)> + '_ {
    let mut i = 0;
    std::iter::from_fn(move || {
        while i < mask.len() && !mask[i] {
            i += 1;
        }
        let first = i;
        while i < mask.len() && mask[i] {
            i += 1;
        }
        (first < i).then_some((first, i))
    })
}

// A fixed pan can produce strong side energy from just one waveform.
// Require more than 0.01% residual power after fitting a constant gain.
// The cross-product form also rejects silence without dividing by zero.
fn stereo_tail(x: &Audio, start: usize, end: usize) -> bool {
    let [left, right] = &x.0;
    let (mut ll, mut rr, mut lr) = (0., 0., 0.);
    for i in start..end {
        let (l, r) = (f64::from(left[i]), f64::from(right[i]));
        ll += l * l;
        rr += r * r;
        lr += l * r;
    }
    lr * lr < 0.9999 * ll * rr
}

const HISS: f64 = 0.55;
const LOW: f64 = 0.25;

fn shares(k: f32, bands: &[f32; NB]) -> (f64, f64) {
    let t = &*T;
    let (mut presence, mut top) = (0., 0.);
    for (j, &hz) in t.centers.iter().enumerate() {
        let share = f64::from(bands[j]) * t.k_band[j] / f64::from(k);
        if (2000.0..5000.0).contains(&hz) {
            presence += share;
        }
        if (5000.0..=10080.0).contains(&hz) {
            top += share;
        }
    }
    (presence, top)
}

fn active_level(level: f64, gate: f64) -> bool {
    level >= gate && level > -85.
}

// Six supporting centers on the 10 ms grid can represent less than 60 ms.
// Only recheck borderline sides of otherwise selected events. Move outward
// from the first or last bright center to the edge of the same run, then
// count the nearest 100 centers at 1 ms spacing. Never promote a dry cue.
pub(super) fn supported_flank(framer: &mut Framer<'_>, track: &Track, gate: f64, edge: usize, before: bool) -> bool {
    let at = |offset| {
        if before {
            edge.checked_sub(offset)
        } else {
            edge.checked_add(offset)
        }
    };
    let high_share = |k: f32, bands: &[f32; NB]| active_level(super::db(f64::from(k)), gate).then(|| shares(k, bands).1);
    let votes = (1..=10)
        .filter(|i| {
            at(i * HOP).is_some_and(|sample| {
                let j = sample / HOP;
                j < track.k.len() && high_share(track.k[j], &track.bands[j]).is_some_and(|s| s < LOW)
            })
        })
        .count();
    if votes != 6 {
        return votes > 6;
    }
    let mut measure = |ms| {
        let (k, bands) = band_power(framer.at_sample(at(ms * (SR / 1000))?));
        high_share(k, &bands)
    };
    let extra = (1..10).take_while(|&ms| measure(ms).is_some_and(|s| s >= HISS)).count();
    let mut support = 0;
    for ms in 1..=100 {
        if measure(extra + ms).is_some_and(|s| s < LOW) {
            support += 1;
            if support == 60 {
                return true;
            }
        } else if ms - support > 40 {
            return false;
        }
    }
    false
}

pub(super) fn listen(x: &Audio, track: &Track, db: &[f64], p: &MixPlan, gate: f64, limit: usize) -> Vec<Observation> {
    let mut out = vec![];
    if p.phrases.is_empty() {
        return out;
    }
    let db = &db[..db.len().min(limit / HOP)];
    let active = |x: f64| active_level(x, gate);
    let mut bright = vec![false; db.len()];
    let mut hiss = bright.clone();
    let mut top = vec![0.; db.len()];
    let mut presence = top.clone();
    for i in 0..db.len() {
        if !active(db[i]) {
            continue;
        }
        (presence[i], top[i]) = shares(track.k[i], &track.bands[i]);
        bright[i] = presence[i] >= 0.60;
        hiss[i] = top[i] >= HISS;
    }
    // Require a return to less high-frequency energy. Sustained brightness is not a consonant.
    for (a, z) in runs(&hiss) {
        if !(5..=28).contains(&(z - a)) || a < 10 || z + 10 > db.len() {
            continue;
        }
        let adjacent = |i: usize| active(db[i]) && top[i] < LOW;
        if (a - 10..a).filter(|&i| adjacent(i)).count() < 6 || (z..z + 10).filter(|&i| adjacent(i)).count() < 6 {
            continue;
        }
        out.push(Observation {
            tone_evidence: None,
            support: vec![],
            start: a * HOP,
            end: z * HOP,
            kind: "possible_sibilance",
            confidence: "tentative",
            metric: "high_band_percent",
            value: rounded(median(&top[a..z]).min(1.) * 100.),
            cue: "Listen to the consonant with the backing. Keep it if it helps the word read clearly.",
        });
    }
    for (a, z) in runs(&bright) {
        if z - a < 60 {
            continue;
        }
        out.push(Observation {
            tone_evidence: None,
            support: vec![],
            start: a * HOP,
            end: z * HOP,
            kind: "sustained_brightness",
            confidence: "consistent",
            metric: "presence_band_percent",
            value: rounded(median(&presence[a..z]).min(1.) * 100.),
            cue: "Compare this vowel with a neighboring line at equal loudness. Brightness can be intentional.",
        });
    }
    for &[start, end] in &p.phrases {
        let (a, z) = (start / HOP, (end / HOP).min(db.len()));
        if z < a + 60 {
            continue;
        }
        let local = median(&db[a..z]);
        let raised: Vec<_> = db[a..z].iter().map(|&x| x >= local + 5.).collect();
        for (first, last) in runs(&raised) {
            let (s, e) = (first + a, last + a);
            if first < 15 || e + 15 > z {
                continue;
            }
            let mut before = median(&db[s - 15..s]);
            let mut after = median(&db[e..e + 15]);
            if !active(before) || !active(after) {
                continue;
            }
            let level = median(&db[s..e]);
            let supported = |l: f64, r: f64| (l - r).abs() <= 2. && level - l.max(r) >= 5.;
            if !supported(before, after) {
                // A slow entrance or exit can raise one adjacent median enough
                // to disagree with the other, even when both sides return to normal.
                if e - s < 60 || first < 30 || e + 30 > z {
                    continue;
                }
                let left = &db[s - 30..s];
                let right = &db[e..e + 30];
                let outer_left = median(&left[..15]);
                let outer_right = median(&right[15..]);
                // Do not bridge quiet gaps, an unrelated level change or
                // an independent crest on the plateau.
                if left.iter().chain(right).any(|&x| !active(x))
                    || (outer_left - outer_right).abs() > 2.
                    || (outer_left - local).abs() > 2.
                    || (outer_right - local).abs() > 2.
                    || db[s..e].iter().any(|&x| x - level >= 3.)
                {
                    continue;
                }
                // Replace only a sloping side. Three successive 50 ms medians
                // must climb toward the hold. A flat shoulder stays in the comparison.
                let slopes = |far: f64, mid: f64, near: f64| far < mid && mid < near && near - far >= 2.;
                if outer_left < before && slopes(median(&left[15..20]), median(&left[20..25]), median(&left[25..])) {
                    before = outer_left;
                }
                if outer_right < after && slopes(median(&right[10..15]), median(&right[5..10]), median(&right[..5])) {
                    after = outer_right;
                }
                if !supported(before, after) {
                    continue;
                }
            }
            let contrast = level - before.max(after);
            let (kind, cue) = match e - s {
                8..=35 => (
                    "short_peak",
                    "Check the word against its neighbors and audition any proposed ride before adding compression.",
                ),
                60.. => (
                    "sustained_lift",
                    "Listen for an intentional phrase or chorus lift. Preserve the contrast if it supports the performance.",
                ),
                _ => continue,
            };
            out.push(Observation {
                tone_evidence: None,
                support: vec![],
                start: s * HOP,
                end: e * HOP,
                kind,
                confidence: "consistent",
                metric: "rise_db",
                value: rounded(contrast),
                cue,
            });
        }
    }
    // A falling, stereo tail can also be breath or room noise. Never infer a wet/dry setting.
    let mut i = 15;
    while i + 30 <= db.len() {
        let anchor = db[i - 1];
        if !active(anchor) || anchor - db[i + 3] < 10. {
            i += 1;
            continue;
        }
        let previous = median(&db[i - 15..i]);
        let tail = &db[i + 4..i + 30];
        let fall = median(&tail[..8]) - median(&tail[18..]);
        let wide = (i + 4..i + 30).filter(|&j| track.side[j] > 0.1 * track.mid[j]).count();
        if wide >= 20
            && fall >= 5.
            && tail.iter().all(|&x| x > -85. && (8.0..=45.0).contains(&(previous - x)))
            && stereo_tail(x, (i + 4) * HOP, (i + 30) * HOP)
        {
            out.push(Observation {
                tone_evidence: None,
                support: vec![],
                start: i * HOP,
                end: (i + 30) * HOP,
                kind: "possible_ambience",
                confidence: "tentative",
                metric: "tail_decay_db",
                value: rounded(fall),
                cue: "Solo the gap for a stereo tail or breath. Check the dry export before adding reverb.",
            });
            i += 30;
        } else {
            i += 1;
        }
    }
    out.sort_by_key(|note| note.start);
    out
}
