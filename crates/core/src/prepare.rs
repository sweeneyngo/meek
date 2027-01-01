//! AA v1. All time coordinates below are samples at 48 kHz, except Source.frames.
use crate::{
    dsp::{Audio, HOP, SR, T},
    features::{Track, track},
    stats::{db, median},
};
use serde::{Deserialize, Serialize};
mod ambience;
pub use ambience::{Ambience, SpaceCheck, ambience, ambience_toward};
mod compression;
pub use compression::LevelingCheck;
mod deess;
pub use deess::DeessRange;
mod foundation;
pub use foundation::{EqAudition, Foundation, Response};
pub mod gauge;
pub mod records;
pub mod refine;
pub mod render;
use records::Targets;
pub mod phrases;
mod resonance;
pub use resonance::{PeakSupport, ToneEvidence};
mod review;
mod rides;
mod sections;
mod sensitivity;
pub use review::Observation;
pub use sections::Section;
mod tone;
pub use tone::{SHELF_WIDTH, Tone, tone, tone_toward};
pub mod watch;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Source {
    pub rate: usize,
    pub frames: usize,
    pub channels: usize,
}
#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Ride {
    pub start: usize,
    pub end: usize,
    pub gain_db: f64,
}
impl Ride {
    /// A whole passage fades in and out over 600 ms, a short accent over 20 ms.
    pub fn ramp(&self) -> usize {
        if self.passage() { SR * 3 / 5 } else { SR / 50 }
    }
    pub fn passage(&self) -> bool {
        self.end - self.start >= rides::PASSAGE
    }
}
/// Ordered index of applied and bypassed changes. IDs survive a folder move.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Action {
    id: String,
    stage: String,
    unit: String,
    bypass: bool,
    confidence: String,
    reason: String,
}
#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct MixPlan {
    pub schema: u32,
    pub algorithm: String,
    pub clock: usize,
    pub vocal: Source,
    pub instrumental: Source,
    pub phrases: Vec<[usize; 2]>,
    /// First active stereo vocal phrase with near-total mono loss, [start, end) at 48 kHz.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mono_cancellation: Option<[usize; 2]>,
    pub vocal_db: f64,
    pub instrumental_db: f64,
    /// Clip gain for loud and soft phrases, before the rides. Empty when the song needs none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub phrase_levels: Vec<phrases::Level>,
    pub rides: Vec<Ride>,
    pub reasons: Vec<String>,
    pub neutral: bool,
    pub actions: Vec<Action>,
}

impl MixPlan {
    fn action_index(&self) -> Vec<Action> {
        let mut actions: Vec<_> = self
            .rides
            .iter()
            .map(|r| Action {
                id: format!("vocal.pre_fx.{}", r.start),
                stage: "pre_fx".into(),
                unit: "dB".into(),
                bypass: false,
                confidence: "provisional".into(),
                reason: match (r.passage(), r.gain_db > 0.) {
                    (false, _) => "isolated_jump",
                    (true, true) => "buried_passage",
                    (true, false) => "exposed_passage",
                }
                .into(),
            })
            .collect();
        if !self.phrase_levels.is_empty() {
            actions.push(Action {
                id: "vocal.phrase_levels".into(),
                stage: "clip_gain".into(),
                unit: "dB".into(),
                bypass: false,
                confidence: "provisional".into(),
                reason: "uneven_phrases".into(),
            });
        }
        for (role, db) in [("vocal", self.vocal_db), ("instrumental", self.instrumental_db)] {
            let relative = role == "vocal" && self.vocal_db != self.instrumental_db;
            let reason = if self.neutral {
                "neutral"
            } else if relative {
                "active_balance"
            } else if db != 0. {
                "headroom"
            } else {
                "unity"
            };
            actions.push(Action {
                id: format!("{role}.fader"),
                stage: "fader".into(),
                unit: "dB".into(),
                bypass: self.neutral,
                confidence: if relative {
                    "provisional"
                } else if db == 0. {
                    "none"
                } else {
                    "peak_bound"
                }
                .into(),
                reason: reason.into(),
            });
        }
        actions
    }

    pub fn validate(&self) -> Result<(), String> {
        let valid =
            |s: &Source| (8000..=192000).contains(&s.rate) && (1..=2).contains(&s.channels) && (1..=900 * s.rate).contains(&s.frames);
        if self.schema != 1
            || self.algorithm != "aa-1"
            || self.clock != SR
            || !valid(&self.vocal)
            || !valid(&self.instrumental)
            || !(-60.0..=6.0).contains(&self.vocal_db)
            || !(-60.0..=0.0).contains(&self.instrumental_db)
            || (self.vocal_db - self.instrumental_db).abs() > sensitivity::LIMIT_DB + sensitivity::MOST_UNDER_DB + 0.001
            || (self.neutral
                && (self.vocal_db != 0. || self.instrumental_db != 0. || !self.rides.is_empty() || !self.phrase_levels.is_empty()))
        {
            return Err("invalid AA plan or version".into());
        }
        let limit = (self.vocal.frames as u64 * SR as u64).div_ceil(self.vocal.rate as u64) as usize;
        let mut last = 0;
        for &[a, b] in &self.phrases {
            if a < last || a >= b || b > limit {
                return Err("invalid phrase".into());
            }
            last = b;
        }
        if self
            .mono_cancellation
            .is_some_and(|phrase| self.neutral || self.vocal.channels != 2 || !self.phrases.contains(&phrase))
        {
            return Err("invalid mono cancellation phrase".into());
        }
        if !phrases::valid(&self.phrase_levels, limit) {
            return Err("invalid phrase level".into());
        }
        last = 0;
        for r in &self.rides {
            if r.start <= last || r.end <= r.start {
                return Err("invalid ride".into());
            }
            let gain = if r.passage() {
                r.gain_db != 0. && (-rides::MOST_RIDE_DB..=sections::MAX_LIFT_DB).contains(&r.gain_db)
            } else {
                (-3.0..0.0).contains(&r.gain_db)
            };
            if r.end - r.start < 6 * HOP || r.end > limit || !gain {
                return Err("invalid ride".into());
            }
            last = r.end;
        }
        if self.actions != self.action_index() {
            return Err("inconsistent AA action IDs or settings".into());
        }
        Ok(())
    }
}

fn peak(x: &Audio) -> f64 {
    x.0.iter().flatten().fold(0.0_f64, |a, &b| a.max(b.abs() as f64))
}
fn amp(db: f64) -> f64 {
    10f64.powf(db / 20.)
}
fn rounded(db: f64) -> f64 {
    (db * 100.).round() / 100.
}

pub fn plan(v: &Audio, b: &Audio, vocal: Source, instrumental: Source, neutral: bool) -> Result<MixPlan, String> {
    analyze(v, b, vocal, instrumental, neutral).map(|(plan, _)| plan)
}

/// Input measurements only. These listening cues never become plan actions.
#[derive(Debug, PartialEq, Serialize)]
pub struct Placement {
    pub start: usize,
    pub end: usize,
    pub kind: &'static str,
    pub confidence: &'static str,
    pub vocal_minus_bed_db: f64,
    pub shared_percent: f64,
    pub cue: &'static str,
}

fn placement(phrases: &[[usize; 2]], vocal: &Track, backing: &Track, gate: f64) -> Vec<Placement> {
    let mut notes = Vec::new();
    for &[start, end] in phrases {
        let stop = end.div_ceil(HOP).min(backing.k.len()).min(vocal.k.len());
        for first in (start / HOP..stop).step_by(200) {
            let last = (first + 200).min(stop);
            let mut levels = Vec::new();
            let mut overlap = Vec::new();
            for i in first..last {
                let v = db(vocal.k[i] as f64);
                let b = db(backing.k[i] as f64);
                if v < gate || v <= -85. || b <= -75. {
                    continue;
                }
                // Intersection of normalized spectra. A gain change alone cannot increase it.
                let mut shared = 0.;
                for (j, &hz) in T.centers.iter().enumerate() {
                    if (250.0..=4000.0).contains(&hz) {
                        let fraction = |x: &Track| x.bands[i][j] as f64 * T.k_band[j] / x.k[i] as f64;
                        shared += fraction(vocal).min(fraction(backing));
                    }
                }
                levels.push(v - b);
                overlap.push(shared.min(1.));
            }
            if levels.len() < 50 || levels.len() * 4 < (last - first) * 3 {
                continue;
            }
            let difference = median(&levels);
            let shared = median(&overlap);
            let (kind, cue, count) = if (-12.0..=-5.0).contains(&difference) {
                (
                    "low_vocal",
                    "Listen after the suggested changes. If words still recede, audition a small vocal ride here.",
                    levels.iter().filter(|&&d| (-12.0..=-5.0).contains(&d)).count(),
                )
            } else if difference.abs() <= 3. && shared >= 0.60 {
                (
                    "possible_masking",
                    "Listen for words obscured by the backing at similar levels. Compare with the vocal solo before changing EQ.",
                    levels.iter().zip(&overlap).filter(|(d, s)| d.abs() <= 3. && **s >= 0.60).count(),
                )
            } else {
                continue;
            };
            if count * 4 < levels.len() * 3 {
                continue;
            }
            notes.push(Placement {
                start: first * HOP,
                end: end.min(last * HOP),
                kind,
                confidence: if count * 10 >= levels.len() * 9 {
                    "consistent"
                } else {
                    "tentative"
                },
                vocal_minus_bed_db: rounded(difference),
                shared_percent: rounded(shared * 100.),
                cue,
            });
        }
    }
    notes
}

pub fn analyze(v: &Audio, b: &Audio, vocal: Source, instrumental: Source, neutral: bool) -> Result<(MixPlan, Vec<Placement>), String> {
    review_inputs(v, b, vocal, instrumental, neutral).map(|r| (r.plan, r.placement))
}

pub struct Review {
    pub plan: MixPlan,
    pub placement: Vec<Placement>,
    pub observations: Vec<Observation>,
    pub sections: Vec<Section>,
    pub foundation: Option<Foundation>,
}

pub fn review_inputs(v: &Audio, b: &Audio, vocal: Source, instrumental: Source, neutral: bool) -> Result<Review, String> {
    review_with_inserts(v, b, vocal, instrumental, neutral, false)
}

pub fn review_with_inserts(
    v: &Audio,
    b: &Audio,
    vocal: Source,
    instrumental: Source,
    neutral: bool,
    responsive: bool,
) -> Result<Review, String> {
    review_toward(v, b, [vocal, instrumental], neutral, responsive, &Targets::default())
}

/// The same with targets that added records have moved.
pub fn review_toward(
    v: &Audio,
    b: &Audio,
    [vocal, instrumental]: [Source; 2],
    neutral: bool,
    responsive: bool,
    targets: &Targets,
) -> Result<Review, String> {
    for (x, s) in [(v, &vocal), (b, &instrumental)] {
        if x.is_empty() || x.0[1].len() != x.len() || s.rate == 0 || x.0.iter().flatten().any(|s| !s.is_finite() || s.abs() > 8.) {
            return Err("invalid decoded audio".into());
        }
    }
    let mut p = MixPlan {
        schema: 1,
        algorithm: "aa-1".into(),
        clock: SR,
        vocal,
        instrumental,
        phrases: vec![],
        mono_cancellation: None,
        vocal_db: 0.,
        instrumental_db: 0.,
        phrase_levels: vec![],
        rides: vec![],
        reasons: vec![],
        neutral,
        actions: vec![],
    };
    p.actions = p.action_index();
    p.validate()?;
    for (x, s) in [(v, &p.vocal), (b, &p.instrumental)] {
        if x.len().abs_diff((s.frames as u64 * SR as u64).div_ceil(s.rate as u64) as usize) > 1 {
            return Err("analysis length does not match source".into());
        }
    }
    if neutral {
        p.reasons.push("Neutral requested. Check summed peaks before playback.".into());
        return Ok(Review {
            plan: p,
            placement: vec![],
            observations: vec![],
            sections: vec![],
            foundation: None,
        });
    }
    let levels = |x: &Track| x.k.iter().map(|&k| db((k as f64).max(1e-20))).collect::<Vec<_>>();
    let vt = track(v, false);
    let bt = track(b, false);
    let voice = levels(&vt);
    let bed = levels(&bt);
    let gate = voice.iter().copied().fold(f64::NEG_INFINITY, f64::max) - 28.;
    let limit = v
        .len()
        .min((p.vocal.frames as u64 * SR as u64).div_ceil(p.vocal.rate as u64) as usize);
    // A short gap may belong to a consonant. Never include its quiet frames in the balance.
    let mut spans: Vec<[usize; 2]> = vec![];
    for (i, &level) in voice.iter().enumerate() {
        if i * HOP >= limit || level < gate || level <= -85. {
            continue;
        }
        match spans.last_mut() {
            Some(s) if i <= s[1] + 8 => s[1] = i + 1,
            _ => spans.push([i, i + 1]),
        }
    }
    let mut offsets = vec![];
    let mut paired_hops = vec![];
    let (mut estimated_frames, mut supported_frames) = (0, 0);
    for [a, z] in spans {
        if z - a < 18 {
            continue;
        }
        let phrase = [a * HOP, (z * HOP).min(limit)];
        p.phrases.push(phrase);
        estimated_frames += z - a;
        let (mut mid, mut side) = (0., 0.);
        for i in a..z {
            if voice[i] < gate || voice[i] <= -85. {
                continue;
            }
            supported_frames += 1;
            mid += f64::from(vt.mid[i]);
            side += f64::from(vt.side[i]);
            if bed.get(i).is_some_and(|&x| x > -75.) {
                paired_hops.push(i);
                offsets.push(bed[i] - voice[i])
            }
        }
        // Mid is the mono fold, mid + side is mean channel power. Match the
        // preview's -60 dB fold threshold on active vocal hops only.
        if p.vocal.channels == 2 && p.mono_cancellation.is_none() && mid < 1e-6 * (mid + side) {
            p.mono_cancellation = Some(phrase);
        }
    }
    if estimated_frames > 0 {
        p.reasons.push(format!(
            "Estimated activity from vocal level alone. {} of {} phrase frames bridge quiet gaps. Check breaths and soft syllables by ear.",
            estimated_frames - supported_frames,
            estimated_frames
        ));
    } else {
        p.reasons
            .push("No sustained vocal activity detected. Short or quiet sounds may be missed.".into());
    }
    if let Some([start, end]) = p.mono_cancellation {
        p.reasons.push(format!(
            "{:.3}-{:.3} s. The dry vocal nearly cancels in mono. Check channel polarity and routing.",
            start as f64 / SR as f64,
            end as f64 / SR as f64
        ));
    }
    let mut sections = vec![];
    let mut reliable = false;
    let delta = if offsets.is_empty() { 0. } else { median(&offsets) };
    let spread: Vec<_> = offsets.iter().map(|x| (x - delta).abs()).collect();
    if peak(v) < 0.001 || peak(b) < 0.001 || offsets.len() < 50 {
        p.reasons
            .push("Insufficient sustained overlap. Check silence and start times.".into());
    } else if delta.abs() > sensitivity::LIMIT_DB || median(&spread) > 6. {
        p.reasons.push("Inconsistent or extreme balance. Set the faders manually.".into());
    } else {
        p.vocal_db = sensitivity::trim(delta);
        if delta.abs() <= 1. {
            p.reasons.push("Balance within 1 dB. No relative trim.".into())
        } else if delta.abs() < 1.5 {
            p.reasons.push(format!(
                "Median K-weighted power difference over active frames {delta:+.3} dB. Between 1 and 1.5 dB, the relative trim is three times the excess above 1 dB in the measured direction, rounded to 0.01 dB."
            ))
        } else {
            p.reasons.push(format!(
                "Median K-weighted power difference over active frames {delta:+.2} dB. The relative trim follows it in full."
            ))
        }
        if let Some(note) = sensitivity::check(&offsets, &paired_hops, v.len().min(b.len()), delta, p.vocal_db) {
            p.reasons.push(note);
        }
        reliable = true;
        sections = sections::compare(&p, &voice, &bed, gate);
        rides::plan(&mut p, v, b, &voice, &bed, gate);
        rides::lift(&mut p, &mut sections, limit);
        rides::follow(&mut p, &mut sections, (&voice, &bed), gate, limit);
        p.vocal_db = rounded(p.vocal_db + targets.level_db);
        p.reasons.push(format!(
            "The voice then sits {} dB {} a matched balance, as on typical finished records.",
            targets.level_db.abs(),
            if targets.level_db > 0. { "over" } else { "under" }
        ));
        watch::uncover(&mut p, &mut sections, [v, b], (&voice, &bed), gate, limit, targets);
        phrases::even(&mut p, &voice, gate);
    }
    if p.rides.is_empty() {
        p.reasons.push("No confident isolated jump. Pre-FX gain stays at unity.".into())
    } else if p.rides.iter().any(|r| !r.passage()) {
        p.reasons
            .push("Short isolated jumps cut 3 dB before FX. Check word endings.".into())
    }
    // Worst-case coherent sum at sample peaks, including unequal tails.
    let bound = phrases::peak(v, &p) * amp(p.vocal_db) + peak(b);
    if bound > amp(-1.) {
        let trim = ((-1. - 20. * bound.log10()) * 100.).floor() / 100.;
        p.instrumental_db = trim;
        p.vocal_db = rounded(p.vocal_db + trim);
        p.reasons
            .push("Both faders lowered for 1 dB estimated sample headroom. Check rendered peaks.".into());
    }
    // Keep the lead fader within its range. Lower the backing to hold the balance.
    if p.vocal_db > 6. {
        p.instrumental_db = rounded(p.instrumental_db - (p.vocal_db - 6.));
        p.vocal_db = 6.;
        p.reasons
            .push("Vocal fader held at +6 dB. The backing fader is lowered to keep the same balance.".into());
    }
    p.actions = p.action_index();
    p.validate()?;
    let notes = placement(&p.phrases, &vt, &bt, gate);
    let mut observations = review::listen(v, &vt, &voice, &p, gate, limit);
    let foundation = if reliable {
        foundation::suggest(v, &vt, (b, &bt), &p, gate, &observations, responsive.then_some(targets.range_db))
    } else {
        None
    };
    if let Some(cue) = resonance::listen(v, b, &vt, &p, &voice, gate, limit) {
        observations.push(cue);
        observations.sort_by_key(|n| n.start);
    }
    Ok(Review {
        foundation,
        plan: p,
        placement: notes,
        observations,
        sections,
    })
}
