//! Measures the mix AA is about to hand over, corrects what the effects changed and measures it again.
//! Only level, brightness and dryness move, and only within the limits here.
use super::records::{BUILT_IN, Learned, Targets, fall_in, learn, range, read, typical};
use super::render::{Sends, Stems};
use super::watch::{LEAST_CLARITY, headroom, passages, planned};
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
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Refinement {
    pub before: Finished,
    pub after: Finished,
    pub space_change_db: f64,
    pub makeup_db: f64,
    /// False when a correction pushed another measure out of the range of records, so AA kept the first version.
    pub kept: bool,
}

/// How far to trust each reading, from the research and tests in docs/decisions/mixing-evidence.md.
const TRUST: [(&str, &str); 9] = [
    ("level_db", "high"),
    ("range_db", "medium"),
    ("low_db", "medium"),
    ("mid_db", "medium"),
    ("air_db", "medium"),
    ("fall_db_per_s", "medium"),
    ("steadiness_db", "high_to_medium"),
    ("reverb_lu", "medium"),
    ("clarity", "low_to_medium"),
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
            "kept":self.kept,"not_checked":NOT_CHECKED,"source":"model_of_reaper_effects"
        })
    }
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

fn middle(mix: &[Audio; 2]) -> Option<f64> {
    let found: Vec<f64> = passages(mix).into_iter().filter_map(|p| p.1).collect();
    (!found.is_empty()).then(|| (median(&found) * 1000.).round() / 1000.)
}

fn finished(mix: &[Audio; 2], stems: &Stems, sends: Option<Sends>) -> (Finished, [Option<f64>; 6]) {
    let values = typical(&read(&mix[0], &mix[1])).values;
    let [level_db, range_db, low_db, mid_db, air_db, fall_db_per_s] = values;
    let reading = Finished {
        level_db,
        range_db,
        low_db,
        mid_db,
        air_db,
        fall_db_per_s,
        steadiness_db: gauge::steadiness(&mix[0]),
        reverb_lu: sends.and_then(|s| gauge::reverb(stems.direct(), &stems.space(s))),
        clarity: middle(mix),
    };
    (reading, values)
}

/// The level by the measure that set the target. Room leaves quiet tails that count as singing. They count on records
/// too, so only a reading of the finished voice can be held against them.
fn level(mix: &[Audio; 2]) -> Option<f64> {
    typical(&read(&mix[0], &mix[1])).values[0]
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

/// Corrects `tone` and `sends` until the finished voice reads like the plan meant it to, then makes headroom.
pub fn refine(
    v: &Audio,
    b: &Audio,
    p: &mut MixPlan,
    foundation: Option<&Foundation>,
    tone: &mut Option<Tone>,
    sends: &mut Option<Sends>,
    goal: &Goal<'_>,
) -> Outcome {
    let stems = Stems::new(v, p, foundation, sends.map(|s| s.delay_ms));
    let [plan, bed] = planned(v, b, p, tone.as_ref());
    let mix = |tone: Option<&Tone>, sends| [stems.voice(p, tone, sends), bed.clone()];
    let first = mix(tone.as_ref(), *sends);
    let (before, was) = finished(&first, &stems, *sends);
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
            let clarity = middle(&[at(space), bed.clone()]);
            if before.clarity.zip(clarity).is_none_or(|(a, z)| a - z <= MOST_CLARITY_LOSS) {
                break;
            }
            space = (space).floor() / 2.;
        }
    }
    let new_sends = sends.map(|s| louder(s, space));
    // The EQ is the last insert, so choose it for the voice that reaches it. Compression and room both change its tone.
    let mut new_tone = tone
        .as_ref()
        .and_then(|_| tone_toward(&stems.mixed(new_sends), b, p, goal.targets))
        .or_else(|| tone.clone());
    let mut makeup = 0.;
    if let Some(t) = &mut new_tone {
        let gap = level(&[plan, bed.clone()])
            .zip(level(&mix(Some(t), new_sends)))
            .map_or(0., |(meant, now)| meant - now);
        let sure = gap - gap.clamp(-LEVEL_DOUBT_DB, LEVEL_DOUBT_DB);
        makeup = (sure.clamp(-MOST_MAKEUP_DB, MOST_MAKEUP_DB) * 10.).round() / 10.;
        t.trim_db = rounded(t.trim_db + makeup);
    }

    let second = mix(new_tone.as_ref(), new_sends);
    let (after, now) = finished(&second, &stems, new_sends);
    let outside = |values: &[Option<f64>; 6], m: usize| {
        let [least, most] = range(m, learned).0;
        values[m].is_some_and(|x| least.is_some_and(|l| x < l) || most.is_some_and(|h| x > h))
    };
    let kept = (0..BUILT_IN.len()).all(|m| outside(&was, m) || !outside(&now, m));
    let (mut mix, after) = if kept {
        (*tone, *sends) = (new_tone, new_sends);
        (second, after)
    } else {
        (space, makeup) = (0., 0.);
        (first, before.clone())
    };
    headroom(p, &mut mix);
    Outcome {
        mix,
        refinement: Refinement {
            before,
            after,
            space_change_db: space,
            makeup_db: makeup,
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
