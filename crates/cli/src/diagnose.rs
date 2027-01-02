//! Where a mix reads unlike finished records. Every finding gives the number, the place and what it is held against.
//! Advice is something to test, and never the reason for a finding.
use crate::records::{Files, learned, passages};
use clap::Args;
use meek_core::{
    dsp::SR,
    records::{Learned, MEASURES, NOT_CHECKED, Song, TRUST, excerpts, learn, range, typical},
    voice::Unread,
};
use serde::Serialize;
use serde_json::json;

#[derive(Args)]
pub struct Options {
    #[command(flatten)]
    files: Files,
    /// Print one JSON object with every passage. Times are seconds into your mix
    #[arg(long)]
    json: bool,
    /// Compare with the built-in records only
    #[arg(long)]
    no_records: bool,
}

/// How one measure is put into words.
struct Words {
    name: &'static str,
    unit: &'static str,
    /// What the number is, in full.
    what: &'static str,
    /// What is unusual when it reads under and over the range, and what to test then.
    low: [&'static str; 2],
    high: [&'static str; 2],
    /// A difference this large is as unusual as any other measure's. About half the range of records.
    scale: f64,
}

/// In the order of `MEASURES`.
const WORDS: [Words; 9] = [
    Words {
        name: "Voice level",
        unit: "dB",
        what: "loudness of the voice minus the backing while you sing",
        low: ["The voice sits further back than usual", "Raise the voice"],
        high: ["The voice sits further forward than usual", "Lower the voice"],
        scale: 3.2,
    },
    Words {
        name: "Loudness movement",
        unit: "dB",
        what: "loud moments of the voice minus quiet ones",
        low: ["The voice moves less than usual", "Ease the compression"],
        high: [
            "The voice jumps in loudness more than usual",
            "Ride the volume, or compress a little more",
        ],
        scale: 4.2,
    },
    Words {
        name: "Low end",
        unit: "dB",
        what: "110 to 240 Hz in the voice against its 240 to 900 Hz",
        low: ["", ""],
        high: ["The voice has more low end than usual", "Cut the voice below about 200 Hz"],
        scale: 4.,
    },
    Words {
        name: "Clarity band",
        unit: "dB",
        what: "1.2 to 2.6 kHz in the voice against its 240 to 900 Hz",
        low: ["The voice has less around 2 kHz than usual", "Raise the voice around 2 kHz"],
        high: ["The voice has more around 2 kHz than usual", "Cut the voice around 2 kHz"],
        scale: 6.,
    },
    Words {
        name: "Brightness",
        unit: "dB",
        what: "8 to 14 kHz in the voice against its 240 to 900 Hz",
        low: ["The voice is darker than usual", "Raise the voice above about 5 kHz"],
        high: ["The voice is brighter than usual", "Lower the voice above about 5 kHz"],
        scale: 7.3,
    },
    Words {
        name: "Dryness",
        unit: "dB/s",
        what: "how fast the voice fades after loud moments",
        low: ["The voice fades slower than usual", "Use less reverb and echo"],
        high: ["The voice fades faster than usual", "Add a little room or echo"],
        scale: 30.,
    },
    Words {
        name: "Word peaks",
        unit: "dB",
        what: "how far single words jump above the running loudness of the voice",
        low: ["Words are flatter than usual", "Ease the compression"],
        high: [
            "Single words jump out more than usual",
            "Compress a little more, or ride those words",
        ],
        scale: 2.,
    },
    Words {
        name: "S sounds",
        unit: "dB",
        what: "the loudest 5 to 10 kHz moments against the typical voice level",
        low: ["", ""],
        high: ["S sounds stand out more than usual", "De-ess a little more"],
        scale: 3.,
    },
    Words {
        name: "Word clarity",
        unit: "",
        what: "how much of the voice's movement survives under the backing, from 0 to 1",
        low: [
            "The backing covers more of the words than usual",
            "Raise the voice, or make room in the backing",
        ],
        high: ["", ""],
        scale: 0.1,
    },
];

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Is {
    Low,
    InRange,
    High,
}

#[derive(Serialize)]
struct Place {
    start: f64,
    end: f64,
    value: f64,
    is: Is,
}

#[derive(Serialize)]
struct Check {
    measure: &'static str,
    value: f64,
    range: [Option<f64>; 2],
    middle: Option<f64>,
    is: Is,
    /// How far past the nearest edge of the range.
    outside_by: Option<f64>,
    /// What the range comes from.
    source: &'static str,
    trust: &'static str,
    trust_why: &'static str,
    /// The passages outside the range.
    passages: Vec<Place>,
    #[serde(skip)]
    m: usize,
}

impl Check {
    fn strength(&self) -> f64 {
        self.outside_by.unwrap_or(0.) / WORDS[self.m].scale
    }
}

fn side(value: f64, [least, most]: [Option<f64>; 2]) -> Is {
    if least.is_some_and(|l| value < l) {
        Is::Low
    } else if most.is_some_and(|h| value > h) {
        Is::High
    } else {
        Is::InRange
    }
}

/// Every measure of a mix against the range, the most unusual first. `offset` is where the song begins in the mix.
fn checks(song: &Song, offset: usize, learned: &Learned) -> Vec<Check> {
    let seconds = |at: usize| (at + offset) as f64 / SR as f64;
    let whole = typical(&song.read);
    let mut all: Vec<_> = (0..MEASURES.len())
        .filter_map(|m| {
            let value = whole.values[m]?;
            let (range, middle) = range(m, learned);
            let is = side(value, range);
            let edge = if is == Is::Low { range[0] } else { range[1] };
            let passages = song.read.iter().filter_map(|p| {
                let value = p.values[m]?;
                let is = side(value, range);
                (is != Is::InRange).then(|| Place {
                    start: seconds(p.start),
                    end: seconds(song.until(p.start)),
                    value,
                    is,
                })
            });
            Some(Check {
                measure: MEASURES[m],
                value,
                range,
                middle,
                is,
                outside_by: edge
                    .filter(|_| is != Is::InRange)
                    .map(|e| ((value - e).abs() * 1000.).round() / 1000.),
                source: excerpts(m),
                trust: TRUST[m][0],
                trust_why: TRUST[m][1],
                passages: passages.collect(),
                m,
            })
        })
        .collect();
    all.sort_by(|a, b| b.strength().total_cmp(&a.strength()));
    all
}

fn clock(seconds: f64) -> String {
    let s = seconds.round() as usize;
    format!("{}:{:02}", s / 60, s % 60)
}

fn span(start: f64, end: f64) -> String {
    format!("{}-{}", clock(start), clock(end))
}

fn number(x: f64, m: usize) -> String {
    let unit = WORDS[m].unit;
    if unit.is_empty() {
        format!("{x:.2}")
    } else {
        format!("{x:.1} {unit}")
    }
}

fn between([least, most]: [Option<f64>; 2], m: usize) -> String {
    match (least, most) {
        (Some(l), Some(h)) => format!("{} to {}", number(l, m).replace(&format!(" {}", WORDS[m].unit), ""), number(h, m)),
        (None, Some(h)) => format!("up to {}", number(h, m)),
        (Some(l), None) => format!("{} or more", number(l, m)),
        (None, None) => "any".into(),
    }
}

fn why(unread: Unread) -> &'static str {
    match unread {
        Unread::Short => "under ten seconds",
        Unread::LittleSinging => "too little singing over the backing",
        Unread::UnevenBalance => "the balance between voice and backing changes too much to have one typical level",
    }
}

fn told(all: &[Check], song: &Song, offset: usize, learned: &Learned) -> String {
    let seconds = |at: usize| (at + offset) as f64 / SR as f64;
    let places = |c: &Check, is: Is| -> String {
        let at: Vec<_> = c.passages.iter().filter(|p| p.is == is).map(|p| span(p.start, p.end)).collect();
        at.join(", ")
    };
    let read: Vec<_> = song
        .read
        .iter()
        .map(|p| span(seconds(p.start), seconds(song.until(p.start))))
        .collect();
    let mut lines = vec![
        "Your mix beside finished records".to_string(),
        format!("Measured {}", read.join(", ")),
    ];
    for &(start, reason) in &song.unread {
        lines.push(format!(
            "Not measured {}: {}",
            span(seconds(start), seconds(song.until(start))),
            why(reason)
        ));
    }
    let added = match learned.records {
        0 => String::new(),
        n => format!(", moved by the {n} you added"),
    };
    let (unusual, usual): (Vec<_>, Vec<_>) = all.iter().partition(|c| c.is != Is::InRange);
    if !unusual.is_empty() {
        lines.extend([String::new(), "Unusual, strongest first".into()]);
    }
    for (n, c) in unusual.iter().enumerate() {
        let (w, low) = (&WORDS[c.m], c.is == Is::Low);
        let [claim, test] = if low { w.low } else { w.high };
        let edge = c.range[usize::from(!low)].unwrap_or_default();
        lines.extend([
            String::new(),
            format!("{}. {claim}", n + 1),
            format!("   Measured  {}: {}", number(c.value, c.m), w.what),
            format!("   Where     {}", places(c, c.is)),
            format!(
                "   Compared  nine in ten of {} from finished records read {} or {}{added}. Yours is {} past that",
                c.source,
                number(edge, c.m),
                if low { "more" } else { "less" },
                number(c.outside_by.unwrap_or_default(), c.m)
            ),
            format!("   Trust     {}: {}", c.trust, c.trust_why),
            format!("   Test      {test}, then compare both at the same loudness"),
        ]);
    }
    let partly: Vec<_> = usual.iter().filter(|c| !c.passages.is_empty()).collect();
    if !partly.is_empty() {
        lines.extend([String::new(), "Unusual in some places only".into()]);
        for c in partly {
            for p in &c.passages {
                lines.push(format!(
                    "  {:<18} {}  {} against {}",
                    WORDS[c.m].name,
                    span(p.start, p.end),
                    number(p.value, c.m),
                    between(c.range, c.m)
                ));
            }
        }
    }
    if !usual.is_empty() {
        lines.extend([String::new(), "Like finished records".into()]);
        for c in usual {
            lines.push(format!(
                "  {:<18} {:>10}  records {}",
                WORDS[c.m].name,
                number(c.value, c.m),
                between(c.range, c.m)
            ));
        }
    }
    lines.extend([
        String::new(),
        format!("Not checked: {}.", NOT_CHECKED.join(", ")),
        "Unusual doesn't mean wrong. It means few finished records measure this way, and it can be on purpose.".into(),
    ]);
    lines.join("\n")
}

pub fn run(options: &Options) -> Result<String, String> {
    let learned = if options.no_records { learn(&[]) } else { learned()? };
    let (song, offset) = passages(&options.files)?;
    let all = checks(&song, offset, &learned);
    if !options.json {
        return Ok(told(&all, &song, offset, &learned));
    }
    let seconds = |at: usize| (at + offset) as f64 / SR as f64;
    let place = |start: usize| json!({"start":seconds(start),"end":seconds(song.until(start))});
    let unread: Vec<_> = song
        .unread
        .iter()
        .map(|&(start, why)| json!({"start":seconds(start),"end":seconds(song.until(start)),"why":why}))
        .collect();
    Ok(json!({
        "ok":true,"records":learned.records,"read":song.read.iter().map(|p| place(p.start)).collect::<Vec<_>>(),
        "unread":unread,"checks":all,"not_checked":NOT_CHECKED
    })
    .to_string())
}
