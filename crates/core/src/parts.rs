//! What is off in only one part of the song. Every unit is set once for the whole song, so nothing there can put it right.

use serde::Serialize;

use crate::compare::{Delay, Fit, Row, Status, WORTH, delay, measured, tone};
use crate::features::Profile;

/// How often what counts as the same a part has to be off by. Its few lines are less sure than a whole song, and half of this
/// is only `Close` on a lamp.
const CLEARLY: f64 = 2.0;
/// The same for a tone, as the gain of its largest EQ band in dB.
const TONE_CLEARLY: f64 = 3.0;

/// One reading that is off in one part of the song, and not in the rest of it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Odd {
    /// The part's name. All parts with the same name are one.
    pub part: String,
    pub key: &'static str,
    pub label: &'static str,
    /// How far off yours is there.
    pub diff: f64,
    /// How many times what counts as the same that is.
    #[serde(skip)]
    pub by: f64,
    pub advice: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fit: Option<Fit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delay: Option<Delay>,
}

/// Everything a lamp goes by, over some lines. The level isn't here: it has its own row for each part, and moves with them.
struct Heard {
    rows: Vec<Row>,
    fit: Option<Fit>,
    delay: Delay,
}

const ROWS: [(&str, &str); 7] = [
    ("micro", "Syllable dynamics"),
    ("tail_early", "Reverb level"),
    ("tail_rt60", "Reverb decay"),
    ("tail_highs", "Reverb highs"),
    ("tail_lows", "Reverb lows"),
    ("tail_width", "Reverb width"),
    ("width", "Vocal width"),
];

fn hear(r: &Profile, u: &Profile, lines: &[bool]) -> Heard {
    let (r, u) = (r.some(lines), u.some(lines));
    Heard {
        rows: ROWS
            .iter()
            .map(|&(key, label)| measured(key, label, [r.get(key), u.get(key)], None, (&r, &u)))
            .collect(),
        fit: tone(&r, &u, WORTH).fit,
        delay: delay(&r, &u),
    }
}

/// How far off a reading is, and which way. Nothing where it is close enough, or where nobody can tell.
fn off(x: &Heard, key: &str) -> Option<f64> {
    match key {
        "tone" => x.fit.as_ref().filter(|f| !f.bands.is_empty()).map(|f| {
            let gains = f.bands.iter().map(|b| b.gain);
            gains.fold(0.0, |most: f64, x| if x.abs() > most.abs() { x } else { most })
        }),
        "delay" => (x.delay.status == Status::Fix).then_some(1.0),
        _ => x.rows.iter().find(|r| r.key == key && r.status == Status::Fix).map(|r| r.diff),
    }
}

/// Whether two readings are off the same way. Then the song is off, and not one of its parts.
fn alike(a: &Heard, b: &Heard, key: &str) -> bool {
    match (off(a, key), off(b, key)) {
        (Some(_), Some(_)) if key == "tone" => {
            let shape = |x: &Heard| x.fit.as_ref().map_or_else(Vec::new, |f| f.by_band.clone());
            let (a, b) = (shape(a), shape(b));
            let both = a.iter().filter_map(|x| Some(x[1] * b.iter().find(|y| y[0] == x[0])?[1]));
            both.sum::<f64>() > 0.0
        }
        (Some(a), Some(b)) => a.signum() == b.signum(),
        _ => false,
    }
}

/// How many times what counts as the same a reading is off by, if that is clear.
fn clearly(x: &Heard, key: &str) -> Option<f64> {
    let far = match key {
        "tone" => CLEARLY * off(x, key)?.abs() / TONE_CLEARLY,
        "delay" => off(x, key).map(|_| x.delay.far())?,
        _ => x
            .rows
            .iter()
            .find(|r| r.key == key && r.status == Status::Fix)
            .map(|r| (r.diff / r.tol).abs())?,
    };
    (far >= CLEARLY).then_some(far)
}

/// What is off in only one part, the furthest first. `counts` are the lines that you sing. A part counts as off if it still
/// is without any one of its lines, so a part of one line never does.
pub fn odd(r: &Profile, u: &Profile, counts: &[bool]) -> Vec<Odd> {
    if r.lines.len() != counts.len() || u.lines.len() != counts.len() {
        return Vec::new();
    }
    let mut names: Vec<&str> = r.sections.iter().map(|s| s.2.as_str()).collect();
    names.sort_unstable();
    names.dedup();
    let within = |p: usize, name: &str| {
        let middle = f64::midpoint(r.phrases[p][0], r.phrases[p][1]);
        r.sections.iter().any(|s| s.2 == name && s.0 <= middle && middle < s.1)
    };
    let mut found: Vec<Odd> = names
        .iter()
        .flat_map(|name| {
            let lines = |inside: bool| -> Vec<bool> { (0..counts.len()).map(|p| counts[p] && within(p, name) == inside).collect() };
            let (here, others) = (lines(true), lines(false));
            let count = here.iter().filter(|x| **x).count();
            if count < 2 || !others.contains(&true) {
                return Vec::new();
            }
            let (part, rest) = (hear(r, u, &here), hear(r, u, &others));
            let mut without: Option<Vec<Heard>> = None;
            let keys = ROWS.iter().map(|x| x.0).chain(["tone", "delay"]);
            keys.filter_map(|key| {
                let by = clearly(&part, key).filter(|_| !alike(&part, &rest, key))?;
                let without = without.get_or_insert_with(|| {
                    let one = |p: usize| hear(r, u, &(0..here.len()).map(|q| here[q] && q != p).collect::<Vec<_>>());
                    (0..here.len()).filter(|&p| here[p]).map(one).collect()
                });
                without.iter().all(|x| alike(&part, x, key)).then(|| Odd::of(name, key, by, &part))
            })
            .collect()
        })
        .collect();
    found.sort_by(|a, b| b.by.total_cmp(&a.by));
    found
}

impl Odd {
    fn of(part: &str, key: &'static str, by: f64, heard: &Heard) -> Odd {
        let row = heard.rows.iter().find(|r| r.key == key);
        let (label, advice) = match (key, row) {
            ("tone", _) => ("Tone", heard.fit.as_ref().map_or_else(String::new, Fit::asks)),
            (_, Some(row)) => (row.label, row.advice.clone()),
            _ => ("Delay", heard.delay.advice.clone()),
        };
        Odd {
            part: part.to_string(),
            key,
            label,
            diff: off(heard, key).unwrap_or(f64::NAN),
            by,
            advice,
            fit: heard.fit.clone().filter(|_| key == "tone"),
            delay: (key == "delay").then(|| heard.delay.clone()),
        }
    }
}
