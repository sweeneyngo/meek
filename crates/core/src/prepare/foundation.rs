//! Dry-input evidence for an optional audition. Never infer a target from another mixer.
use super::{Audio, HOP, MixPlan, Observation, Serialize, T, Track, db, median, rounded};
use crate::stats::percentile;

#[derive(Debug, Serialize, PartialEq)]
pub struct Foundation {
    pub paired_frames: usize,
    pub low_mid_overlap_percent: f64,
    pub active_range_db: f64,
    pub sibilant_events: usize,
    pub eq_gain_db: Option<f64>,
    pub leveling_threshold_db: Option<f64>,
    pub deess_threshold_db: Option<f64>,
}

fn low_mid(t: &Track, i: usize) -> f64 {
    T.centers
        .iter()
        .enumerate()
        .filter(|(_, hz)| (250.0..=500.).contains(*hz))
        .map(|(j, _)| f64::from(t.bands[i][j]) * T.k_band[j])
        .sum::<f64>()
        / f64::from(t.k[i])
}

pub(super) fn suggest(x: &Audio, v: &Track, b: &Track, p: &MixPlan, gate: f64, notes: &[Observation]) -> Option<Foundation> {
    let mut levels = vec![];
    let mut overlap = 0;
    let active = |i: usize| {
        i < x.len() / HOP && i < v.k.len() && db(v.k[i] as f64) >= gate.max(-85.) && b.k.get(i).is_some_and(|&k| db(k as f64) > -75.)
    };
    let rms = |i: usize| {
        let power =
            x.0.iter()
                .flat_map(|ch| &ch[i * HOP..(i + 1) * HOP])
                .map(|&s| f64::from(s).powi(2))
                .sum::<f64>();
        db(power / (2 * HOP) as f64)
    };
    for &[a, z] in &p.phrases {
        for i in a / HOP..z / HOP {
            if !active(i) {
                continue;
            }
            let level = rms(i);
            if level < -65. {
                continue;
            }
            levels.push(level);
            if low_mid(v, i) >= 0.25 && low_mid(b, i) >= 0.1 {
                overlap += 1
            }
        }
    }
    if levels.len() < 300 {
        return None;
    }
    let high = percentile(&levels, 85.);
    let range = high - percentile(&levels, 20.);
    let share = 100. * overlap as f64 / levels.len() as f64;
    let bursts: Vec<_> = notes
        .iter()
        .filter(|n| n.kind == "possible_sibilance")
        .filter_map(|n| {
            let frames = n.start / HOP..n.end / HOP;
            if !frames.clone().all(active) {
                return None;
            }
            let level = median(&frames.map(rms).collect::<Vec<_>>());
            (level >= -42.).then_some(level)
        })
        .collect();
    Some(Foundation {
        paired_frames: levels.len(),
        low_mid_overlap_percent: rounded(share),
        active_range_db: rounded(range),
        sibilant_events: bursts.len(),
        eq_gain_db: (share >= 15.).then_some(-1.),
        leveling_threshold_db: (range >= 5. && high >= -36.).then(|| (high - 1.).clamp(-32., -8.).round()),
        deess_threshold_db: (bursts.len() >= 3 && p.vocal.rate >= 24000).then(|| (median(&bursts) - 4.).clamp(-36., -12.).round()),
    })
}
