//! Dry-input evidence for an optional audition. Never infer a target from another mixer.
use super::compression::{Drive, LevelingCheck};
use super::gauge::timing;
use super::phrases::{before_inserts, clip_gain};
use super::render::{Compressor, DEESS_WET};
use super::{Audio, DeessRange, HOP, MixPlan, Observation, SR, Serialize, T, Track, db, median, rounded};
use crate::stats::percentile;

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Foundation {
    pub paired_frames: usize,
    pub low_mid_overlap_percent: f64,
    pub active_range_db: f64,
    pub sibilant_events: usize,
    pub eq_gain_db: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub eq_audition: Option<EqAudition>,
    /// A dry control to check against a later wet comparison when there is no sustained overlap.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub eq_control_candidate: Option<[usize; 2]>,
    pub leveling_threshold_db: Option<f64>,
    pub deess_threshold_db: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response: Option<Response>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Response {
    pub active_windows: usize,
    pub peak_windows: usize,
    pub first_peak_start: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub leveling_check: Option<LevelingCheck>,
    /// Post-ride 85th percentile when input level alone ruled out leveling.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub leveling_below_gate_dbfs: Option<f64>,
    pub post_ride_frames: usize,
    pub post_ride_range_db: Option<f64>,
    /// Finished records move at least this much, so a steadier voice is not compressed.
    pub typical_range_db: f64,
    pub estimated_crest_reduction_db: Option<f64>,
    pub burst_relative_db: Option<f64>,
    pub leveling_ratio: Option<f64>,
    /// Set by how spiky the voice is. See `gauge::timing`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub leveling_attack_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub leveling_release_ms: Option<f64>,
    pub deess_ratio: Option<f64>,
    pub deess_range: DeessRange,
    /// None means the pass never ran. A measured zero is distinct.
    pub deess_candidates: Option<usize>,
    pub deess_above_threshold: Option<usize>,
    /// Report only when the fine context check removed at least one event.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deess_confirmed: Option<usize>,
    pub deess_spans: Vec<[usize; 2]>,
    /// How far a typical S sound comes down, when the finished voice would be sharper than records.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deess_cut_db: Option<f64>,
}

/// Sample ranges in the dry sources. These are listening cues only.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct EqAudition {
    pub overlap: [usize; 2],
    pub control: Option<[usize; 2]>,
}

impl Foundation {
    /// The compressor that evens out loud words, if any.
    pub fn leveling(&self) -> Option<Compressor> {
        let response = self.response.as_ref();
        self.leveling_threshold_db.map(|threshold_db| Compressor {
            threshold_db,
            ratio: response.and_then(|r| r.leveling_ratio).unwrap_or(2.),
            attack_ms: response.and_then(|r| r.leveling_attack_ms).unwrap_or(18.),
            release_ms: response.and_then(|r| r.leveling_release_ms).unwrap_or(125.),
            window_ms: 5.,
            hears_hz: [0., 20000.],
        })
    }

    /// The share of the de-esser heard inside each marked consonant.
    pub fn deess_wet(&self) -> f64 {
        let cut = self.response.as_ref().and_then(|r| r.deess_cut_db);
        if cut.is_some() { 1. } else { DEESS_WET }
    }

    /// The de-esser, and the consonants it is faded into. Without places it works all the time.
    pub fn deessing(&self) -> Option<(Compressor, Option<&[[usize; 2]]>)> {
        let response = self.response.as_ref();
        let spans = response.map(|r| r.deess_spans.as_slice());
        self.deess_threshold_db
            .filter(|_| spans.is_none_or(|s| !s.is_empty()))
            .map(|threshold_db| {
                let compressor = Compressor {
                    threshold_db,
                    ratio: response.and_then(|r| r.deess_ratio).unwrap_or(1.35),
                    attack_ms: 0.5,
                    release_ms: 35.,
                    window_ms: 2.,
                    hears_hz: [5000., 10000.],
                };
                (compressor, spans)
            })
    }
}

// Find the longest uninterrupted run of qualifying frames. Ties favor
// the first run. An excluded frame or phrase break interrupts the run.
#[derive(Default)]
struct Passage {
    start: usize,
    end: usize,
    best: [usize; 2],
}

impl Passage {
    fn push(&mut self, i: usize) {
        if i != self.end {
            self.start = i;
        }
        self.end = i + 1;
        if self.end - self.start > self.best[1] - self.best[0] {
            self.best = [self.start, self.end];
        }
    }

    fn interval(&self) -> Option<[usize; 2]> {
        let [start, end] = self.best;
        let length = end - start;
        if length < 50 {
            return None;
        }
        // Center the audition within the run and show up to two seconds.
        let width = length.min(200);
        let a = start + (length - width) / 2;
        Some([a * HOP, (a + width) * HOP])
    }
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

pub(super) fn hop_rms(x: &Audio, start: usize) -> f64 {
    let power =
        x.0.iter()
            .flat_map(|ch| &ch[start..start + HOP])
            .map(|&s| f64::from(s).powi(2))
            .sum::<f64>();
    db(power / (2 * HOP) as f64)
}

pub(super) fn suggest(
    x: &Audio,
    v: &Track,
    (bed_audio, b): (&Audio, &Track),
    p: &MixPlan,
    gate: f64,
    notes: &[Observation],
    typical_range_db: Option<f64>,
) -> Option<Foundation> {
    let responsive = typical_range_db.is_some();
    let mut levels = vec![];
    let mut drive = Drive::default();
    let mut overlap = 0;
    let mut busy = Passage::default();
    let mut clear = Passage::default();
    let bed_end = (p.instrumental.frames as u64 * SR as u64 / p.instrumental.rate as u64) as usize;
    let active = |i: usize| {
        i < x.len() / HOP && i < v.k.len() && db(v.k[i] as f64) >= gate.max(-85.) && b.k.get(i).is_some_and(|&k| db(k as f64) > -75.)
    };
    let clip = (!p.phrase_levels.is_empty()).then(|| clip_gain(x.len(), &p.phrase_levels));
    let rms = |i: usize| hop_rms(x, i * HOP) + clip.as_ref().map_or(0., |g| 20. * f64::from(g[i * HOP + HOP / 2]).log10());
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
            if responsive {
                drive.push(i, level, &p.rides);
            }
            let vocal = low_mid(v, i);
            if vocal >= 0.25 {
                let backing = low_mid(b, i);
                // Fractions alone are unchanged if a backing passage fades
                // almost to silence. Compare weighted band power at planned
                // faders, before inserts and rides. Keep quiet frames paired.
                let shared = backing >= 0.1
                    && db(backing * f64::from(b.k[i])) + p.instrumental_db >= db(vocal * f64::from(v.k[i])) + p.vocal_db - 30.;
                if shared {
                    overlap += 1;
                }
                // Only full, paired frames can anchor a listening comparison.
                if (i + 1) * HOP <= bed_end {
                    if shared {
                        busy.push(i);
                    } else if backing <= 0.05 {
                        clear.push(i);
                    }
                }
            }
        }
    }
    if levels.len() < 300 {
        return None;
    }
    let high = percentile(&levels, 85.);
    let range = high - percentile(&levels, 20.);
    let share = 100. * overlap as f64 / levels.len() as f64;
    let detector = responsive.then(|| {
        let typical = median(&levels);
        (typical, DeessRange::new(typical))
    });
    let event_floor = detector.as_ref().map_or(-42., |(_, range)| range.event_floor_db);
    let events: Vec<_> = notes
        .iter()
        .filter(|n| n.kind == "possible_sibilance")
        .filter_map(|n| {
            let frames = n.start / HOP..n.end / HOP;
            if !frames.clone().all(active) {
                return None;
            }
            let level = median(&frames.map(rms).collect::<Vec<_>>());
            (level >= event_floor).then_some((n, level))
        })
        .collect();
    let bursts: Vec<_> = events.iter().map(|&(_, level)| level).collect();
    let eq_gain_db = (share >= 15.).then_some(-1.);
    let overlap = eq_gain_db.and(busy.interval());
    let control = eq_gain_db.and(clear.interval());
    let mut result = Foundation {
        response: None,
        paired_frames: levels.len(),
        low_mid_overlap_percent: rounded(share),
        active_range_db: rounded(range),
        sibilant_events: bursts.len(),
        eq_gain_db,
        eq_audition: overlap.map(|overlap| EqAudition { overlap, control }),
        eq_control_candidate: control.filter(|_| overlap.is_none()),
        leveling_threshold_db: (range >= 5. && high >= -36.).then(|| (high - 1.).clamp(-32., -8.).round()),
        deess_threshold_db: (bursts.len() >= 3 && p.vocal.rate >= 24000).then(|| (median(&bursts) - 4.).clamp(-36., -12.).round()),
    };
    if let Some(((typical, deess_range), typical_range_db)) = detector.zip(typical_range_db) {
        let relative = (!bursts.is_empty()).then(|| rounded(median(&bursts) - typical));
        let selection = super::deess::select(x, v, gate, p, &events, typical, &deess_range);
        let leveling = drive.evaluate(&selection, notes, bed_end, &b.k, bed_audio, typical_range_db);
        result.leveling_threshold_db = leveling.threshold;
        result.deess_threshold_db = selection.threshold;
        result.eq_gain_db = result.eq_gain_db.map(|_| -((share / 20.).round() * 0.5).clamp(0.5, 1.5));
        result.response = Some(Response {
            active_windows: leveling.active,
            peak_windows: leveling.peaks,
            first_peak_start: leveling.first_peak_start,
            leveling_check: leveling.leveling_check,
            leveling_below_gate_dbfs: leveling.below_gate_dbfs,
            post_ride_frames: leveling.frames,
            post_ride_range_db: leveling.range_db,
            typical_range_db,
            estimated_crest_reduction_db: leveling.estimated_crest_reduction_db,
            burst_relative_db: relative,
            deess_range,
            deess_candidates: selection.candidates,
            deess_above_threshold: selection.above_threshold,
            deess_confirmed: selection.confirmed,
            deess_spans: selection.wet_spans(x),
            deess_cut_db: None,
            leveling_ratio: leveling.ratio,
            leveling_attack_ms: None,
            leveling_release_ms: None,
            deess_ratio: result
                .deess_threshold_db
                .zip(relative)
                .map(|(_, db)| rounded((1.35 + (db + 5.) * 0.015).clamp(1.2, 1.35))),
        });
        // The compressor hears the voice after the phrase levels and rides.
        let timing = result.leveling().map(|c| {
            let gain = before_inserts(x.len(), p);
            let after = |side: &Vec<f32>| side.iter().zip(&gain).map(|(x, g)| x * g).collect();
            timing(&Audio(x.0.each_ref().map(after)), &c)
        });
        if let Some((r, [attack, release])) = result.response.as_mut().zip(timing) {
            (r.leveling_attack_ms, r.leveling_release_ms) = (Some(attack), Some(release));
        }
    }
    Some(result)
}
