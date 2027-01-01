//! Measures the mix AA is about to hand over, corrects what the effects changed and measures it again.
//! Only level, steadiness, brightness, S sounds and dryness move, and only within the limits here.
use super::records::{BUILT_IN, Learned, Targets, fall_in, learn, range, read, typical};
use super::render::{Sends, Stems, consonants, leveled};
use super::watch::{LEAST_CLARITY, headroom, passages_for, planned, sharpness};
use super::{Audio, Foundation, MixPlan, Serialize, Tone, gauge, median, rounded, tone_toward};
use serde_json::{Value, json};

/// Listeners judged every mix with reverb at -9 LU or louder too wet, and -14 LU suited them best (De Man, McNally and
/// Reiss 2017). They heard whole mixes, so for one voice this is a limit and not a target.
pub const DESIRED_REVERB_LU: f64 = -14.;
/// Only a voice still drier than nine in ten records may go this far, 2 LU short of too wet.
pub const MOST_REVERB_LU: f64 = -11.;
const MOST_SPACE_DB: f64 = 6.;
/// As much clarity as one decibel of vocal level is worth.
const MOST_CLARITY_LOSS: f64 = 0.02;
const MOST_MAKEUP_DB: f64 = 3.;
/// Two ways of reading vocal level disagree by up to this much on the same mixes, so only the part beyond it is corrected.
const LEVEL_DOUBT_DB: f64 = 1.;

/// How much earlier leveling may start when the finished voice swings more than the middle of records. At 2:1 the last
/// step takes about 5 dB off the loudest moments, and engineers start at 2:1 with 2 to 5 dB.
const LEVELING_STEPS_DB: [f64; 2] = [3., 6.];

/// Engineers take 2 to 3 dB off a typical S and seldom more than 6. See docs/decisions/mixing-evidence.md.
const ESS_CUTS_DB: [f64; 2] = [3., 6.];
const ESS_RATIO: f64 = 2.;
/// Three in four of the 140 record excerpts read below the first, and nine in ten below the second. An engineer's mixes
/// of ten songs by one real singer read -7.7 in the middle.
pub const CALM_S_DB: f64 = -7.6;
pub const MOST_S_DB: f64 = -5.4;
/// Then the high shelf gives back up to the first amount, or the second for a voice still outside the range. On ten songs
/// by one real singer, 4 dB less shelf also brought the tone closer to the engineer's.
const SOME_SHELF_BACK_DB: f64 = 4.;
const MOST_SHELF_BACK_DB: f64 = 6.;

/// Nine in ten of the 140 record excerpts fall between these, by the formula in `gauge::steadiness`.
pub const STEADINESS: [f64; 2] = [3.4, 7.5];

/// What a finished voice reads. The first six follow `records::MEASURES`.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Finished {
    pub level_db: Option<f64>,
    pub range_db: Option<f64>,
    pub low_db: Option<f64>,
    pub mid_db: Option<f64>,
    pub air_db: Option<f64>,
    pub fall_db_per_s: Option<f64>,
    pub steadiness_db: Option<f64>,
    pub reverb_lu: Option<f64>,
    /// The middle of all 30 second passages.
    pub clarity: Option<f64>,
    /// How far the loudest S sounds stand out from the voice.
    pub sharp_s_db: Option<f64>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Refinement {
    pub before: Finished,
    pub after: Finished,
    pub space_change_db: f64,
    pub makeup_db: f64,
    /// How much lower the leveling threshold went to hold the voice as steady as records.
    pub leveling_deeper_db: f64,
    /// How far a typical S sound comes down, and how much high shelf was given back for them.
    pub sharp_s_cut_db: f64,
    pub shelf_back_db: f64,
    /// False when a correction pushed another measure out of the range of records, so AA kept the first version.
    pub kept: bool,
}

/// How far to trust each reading, from the research and tests in docs/decisions/mixing-evidence.md.
const TRUST: [(&str, &str); 10] = [
    ("level_db", "high"),
    ("range_db", "medium"),
    ("low_db", "medium"),
    ("mid_db", "medium"),
    ("air_db", "medium"),
    ("fall_db_per_s", "medium"),
    ("steadiness_db", "high_to_medium"),
    ("reverb_lu", "medium"),
    ("clarity", "low_to_medium"),
    ("sharp_s_db", "high"),
];
/// Parts of mixing AA has no reading for, or reads without judging.
const NOT_CHECKED: [&str; 9] = [
    "timing",
    "tuning",
    "clicks_and_noise",
    "room_in_the_backing",
    "width",
    "doubles_and_harmonies",
    "section_contrast",
    "colour",
    "creative_effects",
];

impl Refinement {
    /// Every reading with the range of finished records, how far to trust it, and what nobody checked.
    pub fn report(&self, learned: Option<&Learned>) -> Value {
        let nothing = learn(&[]);
        let learned = learned.unwrap_or(&nothing);
        let (before, after) = (json!(self.before), json!(self.after));
        let measures: Vec<_> = TRUST
            .iter()
            .enumerate()
            .map(|(m, (name, trust))| {
                let [least, most] = match *name {
                    "steadiness_db" => STEADINESS.map(Some),
                    "reverb_lu" => [None, Some(MOST_REVERB_LU)],
                    "clarity" => [Some(LEAST_CLARITY), None],
                    "sharp_s_db" => [None, Some(MOST_S_DB)],
                    _ => range(m, learned).0,
                };
                let inside = after[name]
                    .as_f64()
                    .map(|x| least.is_none_or(|l| x >= l) && most.is_none_or(|h| x <= h));
                json!({"measure":name,"before":before[name],"after":after[name],"least":least,"most":most,"in_range":inside,"trust":trust})
            })
            .collect();
        json!({
            "measures":measures,"space_change_db":self.space_change_db,"makeup_db":self.makeup_db,
            "leveling_deeper_db":self.leveling_deeper_db,
            "sharp_s_cut_db":self.sharp_s_cut_db,"shelf_back_db":self.shelf_back_db,
            "kept":self.kept,"not_checked":NOT_CHECKED,"source":"model_of_reaper_effects"
        })
    }
}

/// One candidate voice. All candidates share the same backing until the final headroom adjustment.
struct Settled {
    tone: Option<Tone>,
    makeup: f64,
    voice: Audio,
    values: [Option<f64>; 6],
}

/// The finished voice and the backing, with what AA learned about them.
pub struct Outcome {
    pub mix: [Audio; 2],
    pub refinement: Refinement,
}

/// What may move. Space stays put when its sends were asked for by number.
pub struct Goal<'a> {
    pub targets: &'a Targets,
    pub learned: Option<&'a Learned>,
    pub move_space: bool,
}

fn middle(voice: &Audio, bed: &Audio) -> Option<f64> {
    let found: Vec<f64> = passages_for(voice, bed).into_iter().filter_map(|p| p.1).collect();
    (!found.is_empty()).then(|| (median(&found) * 1000.).round() / 1000.)
}

fn finished(voice: &Audio, bed: &Audio, values: [Option<f64>; 6], stems: &Stems, sends: Option<Sends>) -> Finished {
    let [level_db, range_db, low_db, mid_db, air_db, fall_db_per_s] = values;
    Finished {
        level_db,
        range_db,
        low_db,
        mid_db,
        air_db,
        fall_db_per_s,
        steadiness_db: gauge::steadiness(voice),
        reverb_lu: sends.and_then(|s| gauge::reverb(stems.direct(), &stems.space(s))),
        clarity: middle(voice, bed),
        sharp_s_db: sharpness(voice).map(rounded),
    }
}

/// The level by the measure that set the target. Room leaves quiet tails that count as singing. They count on records
/// too, so only a reading of the finished voice can be held against them.
fn level(voice: &Audio, bed: &Audio) -> Option<f64> {
    typical(&read(voice, bed)).values[0]
}

/// The least extra space, in half decibels, that brings a dry voice to the middle of finished records. It stops early
/// at the loudness listeners preferred, and goes past that only to come inside the range at all.
fn more_space(fall: impl Fn(f64) -> Option<f64>, reverb: f64, ([_, most], middle): ([Option<f64>; 2], Option<f64>)) -> f64 {
    let (Some(most), Some(middle)) = (most, middle) else { return 0. };
    let steps = |limit: f64| ((limit - reverb).clamp(0., MOST_SPACE_DB) * 2.).floor() as usize;
    // More space never makes a voice drier, so halve the gap instead of trying every step.
    let least = |goal: f64, mut low: usize, last: usize| {
        let mut high = last;
        while low < high {
            let half = usize::midpoint(low, high);
            if fall(half as f64 / 2.).is_none_or(|f| f <= goal) {
                high = half;
            } else {
                low = half + 1;
            }
        }
        low
    };
    let wanted = least(middle, 0, steps(DESIRED_REVERB_LU));
    let further = steps(MOST_REVERB_LU);
    let still_dry = further > wanted && fall(wanted as f64 / 2.).is_some_and(|f| f > most);
    (if still_dry { least(most, wanted, further) } else { wanted }) as f64 / 2.
}

/// Marks every S sound and sets the de-esser to take `cut` off a typical one. False when there are none to mark.
fn soften(f: &mut Foundation, found: &[([usize; 2], f64)], cut: f64) -> bool {
    let Some(r) = f.response.as_mut().filter(|_| !found.is_empty()) else {
        return false;
    };
    let usual = median(&found.iter().map(|s| s.1).collect::<Vec<_>>());
    // Above the threshold, a ratio of 2 takes off half. REAPER confirms whole decibels.
    f.deess_threshold_db = Some((usual - cut / (1. - 1. / ESS_RATIO)).clamp(-60., 0.).round());
    (r.deess_ratio, r.deess_cut_db) = (Some(ESS_RATIO), Some(cut));
    r.deess_spans = found.iter().map(|s| s.0).collect();
    true
}

/// Starts leveling `by` decibels earlier than `held` did.
fn deepen(f: &mut Foundation, held: &Foundation, by: f64) {
    f.leveling_threshold_db = held.leveling_threshold_db.map(|t| rounded((t - by).max(-60.)));
    if let Some((r, held)) = f.response.as_mut().zip(held.response.as_ref()) {
        let share = 1. - 1. / held.leveling_ratio.unwrap_or(2.);
        r.estimated_crest_reduction_db = held.estimated_crest_reduction_db.map(|x| rounded(x + by * share));
        // The listening cue straddled the old threshold.
        r.leveling_check = None;
    }
}

/// Corrects `tone`, `sends`, leveling and the de-esser until the finished voice reads like the plan meant it to, then makes headroom.
pub fn refine(
    v: &Audio,
    b: &Audio,
    p: &mut MixPlan,
    mut foundation: Option<&mut Foundation>,
    tone: &mut Option<Tone>,
    sends: &mut Option<Sends>,
    goal: &Goal<'_>,
) -> Outcome {
    let delay = sends.map(|s| s.delay_ms);
    let mut stems = Stems::new(v, p, foundation.as_deref(), delay);
    let (meant, bed) = {
        let [plan, bed] = planned(v, b, p, tone.as_ref());
        (level(&plan, &bed), bed)
    };
    let first = stems.voice(p, tone.as_ref(), *sends);
    let was = typical(&read(&first, &bed)).values;
    let before = finished(&first, &bed, was, &stems, *sends);
    let nothing = learn(&[]);
    let learned = goal.learned.unwrap_or(&nothing);

    let louder = |s: Sends, by: f64| Sends {
        room_db: rounded(s.room_db + by),
        echo_db: s.echo_db.map(|e| rounded(e + by)),
        ..s
    };
    let mut space = 0.;
    if let (true, Some(now), Some(reverb)) = (goal.move_space, *sends, before.reverb_lu) {
        let at = |by: f64| stems.voice(p, tone.as_ref(), Some(louder(now, by)));
        space = more_space(|by| fall_in(&at(by), bed.len()), reverb, range(5, learned));
        // Words come first. Give back half of the added space until they are as clear as before.
        while space > 0. {
            let clarity = middle(&at(space), &bed);
            if before.clarity.zip(clarity).is_none_or(|(a, z)| a - z <= MOST_CLARITY_LOSS) {
                break;
            }
            space = (space).floor() / 2.;
        }
    }
    let new_sends = sends.map(|s| louder(s, space));
    // The EQ is the last insert, so choose it for the voice that reaches it. Compression and room both change its tone.
    let choose = |stems: &Stems| {
        tone.as_ref()
            .and_then(|_| tone_toward(&stems.mixed(new_sends), b, p, goal.targets))
            .or_else(|| tone.clone())
    };
    let settle = |stems: &Stems, chosen: &Option<Tone>, shelf_back: f64| {
        let mut tone = chosen.clone();
        if let Some(t) = &mut tone {
            t.shelf_gain_db = (t.shelf_gain_db - shelf_back).max(0.);
        }
        let mut voiced = stems.voice(p, tone.as_ref(), new_sends);
        let mut values = typical(&read(&voiced, &bed)).values;
        let mut makeup = 0.;
        if let Some(t) = &mut tone {
            let gap = meant.zip(values[0]).map_or(0., |(meant, now)| meant - now);
            let sure = gap - gap.clamp(-LEVEL_DOUBT_DB, LEVEL_DOUBT_DB);
            makeup = (sure.clamp(-MOST_MAKEUP_DB, MOST_MAKEUP_DB) * 10.).round() / 10.;
            t.trim_db = rounded(t.trim_db + makeup);
        }
        if makeup != 0. {
            voiced = stems.voice(p, tone.as_ref(), new_sends);
            values = typical(&read(&voiced, &bed)).values;
        }
        Settled {
            tone,
            makeup,
            voice: voiced,
            values,
        }
    };
    let outside = |values: &[Option<f64>; 6], m: usize| {
        let [least, most] = range(m, learned).0;
        values[m].is_some_and(|x| least.is_some_and(|l| x < l) || most.is_some_and(|h| x > h))
    };
    // No correction may push another reading out of the range of records.
    let safe = |values: &[Option<f64>; 6]| (0..BUILT_IN.len()).all(|m| outside(&was, m) || !outside(values, m));
    let sharper = |voice: &Audio, than: f64| sharpness(voice).is_some_and(|s| s > than);
    let mut chosen = choose(&stems);
    let mut best = settle(&stems, &chosen, 0.);
    let (mut deeper, mut cut, mut shelf_back) = (0., 0., 0.);
    let gentle = foundation.as_deref().cloned();
    // Steadiness first, because leveling changes how far S sounds stand out.
    if let Some(f) = foundation
        .as_deref_mut()
        .filter(|f| f.response.is_some() && f.leveling_threshold_db.is_some())
    {
        let held = f.clone();
        let wide = |x: &Settled| x.values[1].zip(range(1, learned).1).is_some_and(|(x, middle)| x > middle);
        let words = if wide(&best) { middle(&best.voice, &bed) } else { None };
        for by in LEVELING_STEPS_DB {
            if !wide(&best) {
                break;
            }
            let last = f.clone();
            deepen(f, &held, by);
            let trial = Stems::new(v, p, Some(f), delay);
            let tone = choose(&trial);
            let next = settle(&trial, &tone, 0.);
            let clear = words.zip(middle(&next.voice, &bed)).is_none_or(|(a, z)| a - z <= MOST_CLARITY_LOSS);
            if !clear || !safe(&next.values) {
                *f = last;
                break;
            }
            (deeper, stems, chosen, best) = (by, trial, tone, next);
        }
    }
    if let Some(f) = foundation
        .as_deref_mut()
        .filter(|f| f.response.is_some() && sharper(&best.voice, CALM_S_DB))
    {
        let even = leveled(v, p, Some(f));
        let found = consonants(&even);
        for by in ESS_CUTS_DB {
            let held = f.clone();
            if !sharper(&best.voice, CALM_S_DB) || !soften(f, &found, by) {
                break;
            }
            let trial = Stems::from_leveled(even.clone(), Some(f), delay);
            let tone = choose(&trial);
            let next = settle(&trial, &tone, 0.);
            if !safe(&next.values) {
                *f = held;
                break;
            }
            (cut, stems, chosen, best) = (by, trial, tone, next);
        }
        // Less high shelf softens S sounds and darkens the voice, so it comes last and stops before anything else suffers.
        while cut > 0. && best.tone.as_ref().is_some_and(|t| t.shelf_gain_db > 0.) {
            let (goal, most) = if sharper(&best.voice, MOST_S_DB) {
                (MOST_S_DB, MOST_SHELF_BACK_DB)
            } else {
                (CALM_S_DB, SOME_SHELF_BACK_DB)
            };
            if shelf_back >= most || !sharper(&best.voice, goal) {
                break;
            }
            let next = settle(&stems, &chosen, shelf_back + 1.);
            if !safe(&next.values) {
                break;
            }
            shelf_back += 1.;
            best = next;
        }
    }

    let after = finished(&best.voice, &bed, best.values, &stems, new_sends);
    let kept = safe(&best.values);
    let Settled {
        tone: new_tone,
        mut makeup,
        voice: second,
        ..
    } = best;
    let (voice, after) = if kept {
        (*tone, *sends) = (new_tone, new_sends);
        (second, after)
    } else {
        (space, makeup, deeper, cut, shelf_back) = (0., 0., 0., 0., 0.);
        if let Some((f, was)) = foundation.zip(gentle) {
            *f = was;
        }
        (first, before.clone())
    };
    let mut mix = [voice, bed];
    headroom(p, &mut mix);
    Outcome {
        mix,
        refinement: Refinement {
            before,
            after,
            space_change_db: space,
            makeup_db: makeup,
            leveling_deeper_db: deeper,
            sharp_s_cut_db: cut,
            shelf_back_db: shelf_back,
            kept,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn space_stops_at_the_middle_of_records_or_the_loudness_listeners_preferred() {
        let records = ([Some(89.), Some(149.6)], Some(111.5));
        let falls = |start: f64| move |by: f64| Some(start - 4. * by);
        assert_eq!(more_space(falls(121.5), -20., records), 2.5);
        assert_eq!(more_space(falls(100.), -20., records), 0.);
        // Listeners' preference comes before the middle of records.
        assert_eq!(more_space(falls(140.), -16., records), 2.);
        // A voice outside the range may go further, but never near what was judged too wet.
        assert_eq!(more_space(falls(161.6), -14., records), 3.);
        assert_eq!(more_space(falls(300.), -14., records), 3.);
        assert_eq!(more_space(falls(300.), -30., records), MOST_SPACE_DB);
        assert_eq!(more_space(falls(300.), -10., records), 0.);
        assert_eq!(more_space(|_| None, -20., records), 0.);
    }
}
