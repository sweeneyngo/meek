//! Conservative send auditions. Dry input levels predict exposure, not wet loudness.
use super::{Audio, HOP, MixPlan, Observation, SR, Serialize, Targets, db, rounded};
use crate::dsp::Filter;
use crate::stats::percentile;

#[derive(Debug, Serialize, PartialEq)]
pub struct Ambience {
    pub room_db: Option<f64>,
    pub echo_db: Option<f64>,
    /// How fast the vocal falls after loud moments. Reverb already in the recording slows it.
    pub fall_db_per_s: Option<f64>,
    pub room_exposure_db: Option<f64>,
    pub echo_exposure_db: Option<f64>,
    pub room_gap: Option<SpaceCheck>,
    pub echo_entry: Option<SpaceCheck>,
    pub tested_starts: usize,
    /// Both windows contain activity, possibly at different offsets. Drives the send policy.
    pub overlapping_starts: usize,
    /// Subsets with activity at matching offsets in one or more hops, then two consecutive hops.
    pub coincident_starts: usize,
    pub sustained_coincident_starts: usize,
    pub reason: &'static str,
}

/// A comparison on the 48 kHz plan clock, not a measurement of a wet return.
/// The earlier dry window has the same length as [start, end).
#[derive(Debug, Serialize, PartialEq)]
pub struct SpaceCheck {
    pub source_start: usize,
    pub start: usize,
    pub end: usize,
    pub dry_gap_db: f64,
}

impl SpaceCheck {
    fn consider(best: &mut Option<Self>, source_start: usize, start: usize, len: usize, gap: f64) {
        let dry_gap_db = rounded(gap);
        if best.as_ref().is_none_or(|old| dry_gap_db > old.dry_gap_db) {
            *best = Some(Self {
                source_start,
                start,
                end: start + len,
                dry_gap_db,
            });
        }
    }
}

// On finished records the voice typically falls about 120 dB per second, and the
// driest tenth about 40 faster. Separation makes them look slightly drier than they are.
const DRY_FALL: f64 = 40.;
const MOST_EXTRA_DB: f64 = 6.;

/// Median drop over 40 ms wherever a band falls from within 20 dB of its loud level. Mean of four bands.
pub(super) fn fall(x: &Audio) -> Option<f64> {
    let pass = |hz: f64, high: bool| {
        let w = std::f64::consts::TAU * hz / SR as f64;
        let (c, alpha) = (w.cos(), w.sin() * std::f64::consts::FRAC_1_SQRT_2);
        let edge = if high { 1. + c } else { 1. - c };
        let b = [edge / 2., if high { -edge } else { edge }, edge / 2.];
        (
            b.map(|v| v / (1. + alpha)),
            [1., -2. * c / (1. + alpha), (1. - alpha) / (1. + alpha)],
        )
    };
    // Add channel power, not samples, so opposite polarity cannot hide a phrase.
    let sides = if x.0[0] == x.0[1] { &x.0[..1] } else { &x.0[..] };
    let speed = &|low: f64| {
        let mut power = vec![0.; x.len() / HOP];
        for side in sides {
            let fresh = || [pass(low, true), pass(low, true), pass(2. * low, false), pass(2. * low, false)].map(Filter::new);
            let mut chain = fresh();
            for (p, hop) in power.iter_mut().zip(side.chunks_exact(HOP)) {
                let sum: f64 = hop
                    .iter()
                    .map(|&s| chain.iter_mut().fold(f64::from(s), |s, f| f.next(s)).powi(2))
                    .sum();
                *p += sum / (HOP * sides.len()) as f64;
                // In silence the filters would decay into subnormal numbers, which run about 100 times slower.
                // Wait for silence in the recording. Resetting under a steady sound would add a click.
                if sum < 1e-28 && hop.iter().all(|&s| s == 0.) {
                    chain = fresh();
                }
            }
        }
        let levels: Vec<f64> = power.into_iter().map(|p| db(p + 1e-10)).collect();
        if levels.is_empty() {
            return None;
        }
        let top = percentile(&levels, 95.);
        let drops: Vec<f64> = levels
            .windows(5)
            .filter(|w| w[0] > top - 20. && w[4] < w[0] - 1.5)
            .map(|w| (w[0] - w[4]) / 0.04)
            .collect();
        (top >= -60. && drops.len() > 20).then(|| super::median(&drops))
    };
    let bands: Vec<f64> = std::thread::scope(|s| {
        let runs = [300., 600., 1200., 2400.].map(|low| s.spawn(move || speed(low)));
        runs.into_iter().filter_map(|r| r.join().expect("band")).collect()
    });
    (bands.len() >= 2).then(|| rounded(bands.iter().sum::<f64>() / bands.len() as f64))
}

fn level(power: &[f64]) -> f64 {
    db(power.iter().sum::<f64>() / power.len() as f64)
}

// Look for a pause with a real backing to compare against. The +100 ms
// offset is a listening window, not ReaVerbate's onset or decay time.
fn room_gap(p: &MixPlan, active: &[bool], voice: &[f64], bed: &[f64]) -> Option<SpaceCheck> {
    let mut best = None;
    for &[a, z] in &p.phrases {
        let end = z / HOP;
        if end < a / HOP + 10 || end + 10 > voice.len().min(bed.len()) {
            continue;
        }
        let source = end - 10;
        if active[source..end].iter().filter(|&&on| on).count() < 5 || active[end..end + 10].contains(&true) {
            continue;
        }
        let last_word = level(&voice[source..end]);
        let backing = level(&bed[end..end + 10]) + p.instrumental_db;
        if backing > -65. && level(&voice[end..end + 10]) <= last_word - 12. {
            SpaceCheck::consider(&mut best, source * HOP, end * HOP, 10 * HOP, last_word + p.vocal_db - backing);
        }
    }
    best
}

fn stereo_power(l: &[f32], r: &[f32]) -> f64 {
    l.iter().chain(r).map(|&s| f64::from(s).powi(2)).sum::<f64>() / (l.len() + r.len()) as f64
}

fn power(x: &Audio) -> Vec<f64> {
    x.0[0]
        .chunks_exact(HOP)
        .zip(x.0[1].chunks_exact(HOP))
        .map(|(l, r)| stereo_power(l, r))
        .collect()
}

/// Use the same validated inputs as review_inputs. Policy and eligibility use the nearest analysis hop.
pub fn ambience(v: &Audio, b: &Audio, p: &MixPlan, notes: &[Observation], delay_ms: f64) -> Ambience {
    ambience_toward(v, b, p, notes, delay_ms, &Targets::default())
}

/// The same with targets that added records have moved.
pub fn ambience_toward(v: &Audio, b: &Audio, p: &MixPlan, notes: &[Observation], delay_ms: f64, targets: &Targets) -> Ambience {
    let mut result = Ambience {
        room_db: None,
        echo_db: None,
        fall_db_per_s: None,
        room_exposure_db: None,
        echo_exposure_db: None,
        room_gap: None,
        echo_entry: None,
        tested_starts: 0,
        overlapping_starts: 0,
        coincident_starts: 0,
        sustained_coincident_starts: 0,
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
        let mut supported = Vec::new();
        let mut all = Vec::new();
        for (i, &on) in active.iter().enumerate() {
            if !on || i + lag + 10 > bed.len() {
                continue;
            }
            let backing = db(bed[i + lag..i + lag + 10].iter().sum::<f64>() / 10.) + p.instrumental_db;
            let gap = db(voice[i]) + p.vocal_db - backing.max(-65.);
            all.push(gap);
            if db(bed[i]) > -75. {
                supported.push(gap);
            }
        }
        // A backing break can expose the return, even for a word that starts in silence.
        // It must never establish coverage or justify turning the send up.
        (supported.len() >= 200).then(|| rounded(percentile(&supported, 90.).max(percentile(&all, 90.))))
    };
    let delay = (delay_ms / 10.).round() as usize;
    let tap = (delay_ms * SR as f64 / 1000.).round() as usize;
    result.room_exposure_db = exposure(10);
    result.echo_exposure_db = exposure(delay);
    let Some(room) = result.room_exposure_db else { return result };
    result.fall_db_per_s = fall(v);
    let extra = result
        .fall_db_per_s
        .map_or(0., |f| MOST_EXTRA_DB * ((f - targets.fall_db_per_s) / DRY_FALL).clamp(0., 1.));
    // A whole-dB step here can change a later tail for a 0.01 dB exposure shift.
    let reduction = |x: f64| ((x - 4.) * 0.65).clamp(0., 6.);
    // Only a recording drier than typical records goes above -18 dB.
    result.room_db = Some(rounded((-16. - reduction(room)).min(-18.) + extra));
    result.room_gap = room_gap(p, &active, &voice, &bed);
    let mut echo_entry = None;
    // Count distinct returns into the first 80 ms of a new phrase, never the same sustained note.
    for pair in p.phrases.windows(2) {
        let i = pair[1][0] / HOP;
        if i < delay || i + 8 > active.len().min(bed.len()) || !active[i..i + 8].contains(&true) {
            continue;
        }
        result.tested_starts += 1;
        if active[i - delay..i - delay + 8].contains(&true) {
            result.overlapping_starts += 1;
            // Rounding the delay can put a brief collision on opposite sides
            // of a hop boundary. Report stronger evidence without relaxing
            // onset protection. Count each entry once, even if echo is omitted.
            let shared = |j: usize| active[j] && active[j - delay];
            if !(i..i + 8).any(shared) {
                continue;
            }
            result.coincident_starts += 1;
            if !(i..i + 7).any(|j| shared(j) && shared(j + 1)) {
                continue;
            }
            result.sustained_coincident_starts += 1;
            if level(&bed[i..i + 8]) + p.instrumental_db > -65. {
                // Rank eligible examples on the exported tap clock. A source
                // before frame zero cannot supply a complete listening window.
                let Some(source) = (i * HOP).checked_sub(tap) else { continue };
                let earlier = if tap == delay * HOP {
                    level(&voice[i - delay..i - delay + 8])
                } else {
                    let window = source..source + 8 * HOP;
                    db(stereo_power(&v.0[0][window.clone()], &v.0[1][window]))
                };
                let gap = earlier - level(&voice[i..i + 8]);
                SpaceCheck::consider(&mut echo_entry, source, i * HOP, 8 * HOP, gap);
            }
        }
    }
    result.reason = "few_phrase_starts";
    if result.tested_starts >= 5 {
        let share = result.overlapping_starts as f64 / result.tested_starts as f64;
        result.reason = if share >= 0.75 {
            "echo_overlaps_entries"
        } else if let Some(echo) = result.echo_exposure_db {
            result.echo_entry = echo_entry;
            result.echo_db = Some(rounded((-22. - reduction(echo) - (share * 6.).round()).clamp(-30., -26.) + extra));
            "filtered_room_and_echo"
        } else {
            "insufficient_echo_overlap"
        };
    }
    result
}
