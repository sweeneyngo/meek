//! Conservative send auditions. Dry input levels predict exposure, not wet loudness.
use super::{Audio, HOP, MixPlan, Observation, Serialize, db, rounded};
use crate::stats::percentile;

#[derive(Debug, Serialize, PartialEq)]
pub struct Ambience {
    pub room_db: Option<f64>,
    pub echo_db: Option<f64>,
    pub room_exposure_db: Option<f64>,
    pub echo_exposure_db: Option<f64>,
    pub tested_starts: usize,
    pub overlapping_starts: usize,
    pub reason: &'static str,
}

fn power(x: &Audio) -> Vec<f64> {
    x.0[0]
        .chunks_exact(HOP)
        .zip(x.0[1].chunks_exact(HOP))
        .map(|(l, r)| l.iter().chain(r).map(|&s| f64::from(s).powi(2)).sum::<f64>() / (2 * HOP) as f64)
        .collect()
}

/// Use the same validated inputs as review_inputs. Delays are rounded to the nearest analysis hop.
pub fn ambience(v: &Audio, b: &Audio, p: &MixPlan, notes: &[Observation], delay_ms: f64) -> Ambience {
    let mut result = Ambience {
        room_db: None,
        echo_db: None,
        room_exposure_db: None,
        echo_exposure_db: None,
        tested_starts: 0,
        overlapping_starts: 0,
        reason: "insufficient_activity",
    };
    if p.neutral || !(120.0..=750.0).contains(&delay_ms) || p.phrases.is_empty() {
        return result;
    }
    if notes.iter().any(|n| n.kind == "possible_ambience") {
        result.reason = "check_existing_tail";
        return result;
    }
    let voice = power(v);
    let bed = power(b);
    let threshold = (db(voice.iter().copied().fold(0., f64::max)) - 24.).max(-65.);
    let mut active = vec![false; voice.len()];
    for &[a, z] in &p.phrases {
        for i in a / HOP..(z / HOP).min(active.len()) {
            active[i] = db(voice[i]) >= threshold;
        }
    }
    // Compare the earlier vocal with the following 100 ms of backing at arrival.
    let exposure = |lag: usize| {
        let mut gaps = Vec::new();
        for (i, &on) in active.iter().enumerate() {
            if !on || i + lag + 10 > bed.len() || db(bed[i]) <= -75. {
                continue;
            }
            let backing = db(bed[i + lag..i + lag + 10].iter().sum::<f64>() / 10.) + p.instrumental_db;
            gaps.push(db(voice[i]) + p.vocal_db - backing.max(-65.));
        }
        (gaps.len() >= 200).then(|| rounded(percentile(&gaps, 90.)))
    };
    let delay = (delay_ms / 10.).round() as usize;
    result.room_exposure_db = exposure(10);
    result.echo_exposure_db = exposure(delay);
    let Some(room) = result.room_exposure_db else { return result };
    let reduction = |x: f64| ((x - 4.) * 0.65).round().clamp(0., 6.);
    result.room_db = Some(-21. - reduction(room));
    // Count distinct returns into the first 80 ms of a new phrase, never the same sustained note.
    for pair in p.phrases.windows(2) {
        let i = pair[1][0] / HOP;
        if i < delay || i + 8 > active.len().min(bed.len()) || !active[i..i + 8].contains(&true) {
            continue;
        }
        result.tested_starts += 1;
        if active[i - delay..i - delay + 8].contains(&true) {
            result.overlapping_starts += 1
        }
    }
    result.reason = "few_phrase_starts";
    if result.tested_starts >= 5 {
        let share = result.overlapping_starts as f64 / result.tested_starts as f64;
        result.reason = if share >= 0.75 {
            "echo_overlaps_entries"
        } else if let Some(echo) = result.echo_exposure_db {
            result.echo_db = Some((-28. - reduction(echo) - (share * 6.).round()).max(-36.));
            "filtered_room_and_echo"
        } else {
            "insufficient_echo_overlap"
        };
    }
    result
}
