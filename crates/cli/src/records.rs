//! Finished records that AA learns from, and how a mix compares with them. Only the numbers are kept, never the sound.
use crate::{load, store};
use clap::{Args, Subcommand};
use meek_core::{
    align::{locate, separate_at},
    dsp::{Audio, shift},
    features::track,
    files::{alike, wrong},
    prepare::records::{FEWEST, Learned, MEASURES, Reading, learn, range, read, typical},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

#[derive(Subcommand)]
pub enum Cmd {
    /// Learn from a finished record. `prepare` then aims closer to it
    Add {
        #[command(flatten)]
        files: Files,
        /// what to call it in the list (default: the file's name)
        #[arg(long)]
        name: Option<String>,
    },
    /// Show the added records and how far they move each target
    List {
        #[arg(long)]
        json: bool,
    },
    /// Take a record out again, by its number in the list
    Forget { number: usize },
    /// Show where a mix differs from finished records
    Compare {
        #[command(flatten)]
        files: Files,
        #[arg(long)]
        json: bool,
        /// compare with the built-in records only
        #[arg(long)]
        no_records: bool,
    },
}

#[derive(Args)]
pub struct Files {
    /// the finished song. The instrumental is subtracted to find the voice
    #[arg(long, required_unless_present = "vocal", conflicts_with = "vocal")]
    mix: Option<PathBuf>,
    /// the finished voice alone with its effects, from the same time zero as the instrumental
    #[arg(long)]
    vocal: Option<PathBuf>,
    /// its instrumental, at the level it has in the song if you give --vocal
    #[arg(long)]
    inst: PathBuf,
}

#[derive(Serialize, Deserialize)]
struct Record {
    name: String,
    added: String,
    /// Of both files, so the same song isn't counted twice.
    files: [String; 2],
    reading: Reading,
}

#[derive(Serialize, Deserialize)]
struct Library {
    /// The way of measuring. Numbers from another one cannot be compared.
    schema: u32,
    records: Vec<Record>,
}

fn path() -> PathBuf {
    store::home().join("records.json")
}

fn library() -> Result<Library, String> {
    let text = match fs::read_to_string(path()) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Ok(Library {
                schema: 1,
                records: vec![],
            });
        }
        text => text.map_err(|e| format!("the added records can't be read: {e}"))?,
    };
    let library: Library = serde_json::from_str(&text).map_err(|e| {
        format!(
            "{} is damaged ({e}). Move it away, or pass --no-records to go on without it",
            path().display()
        )
    })?;
    if library.schema != 1 {
        return Err("another version of meek measured the added records. Update meek, or pass --no-records".into());
    }
    Ok(library)
}

// Lock a stable sibling because replacing records.json changes its file identity.
// Read the latest library only after acquiring the lock, including for removals.
fn update(change: impl FnOnce(&mut Library) -> Result<String, String>) -> Result<String, String> {
    let path = path();
    fs::create_dir_all(store::home()).map_err(|e| store::cant_save(&path, e))?;
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path.with_extension("lock"))
        .map_err(|e| store::cant_save(&path, e))?;
    fs2::FileExt::lock_exclusive(&lock).map_err(|e| store::cant_save(&path, e))?;
    let mut library = library()?;
    let message = change(&mut library)?;
    store::replace(&path, |tmp| {
        let text = serde_json::to_vec_pretty(&library).map_err(|e| e.to_string())?;
        fs::write(tmp, text).map_err(|e| store::cant_save(&path, e))
    })?;
    Ok(format!("{message}\n\n{}", listed(&library)))
}

fn learned_from(library: &Library) -> Learned {
    learn(&library.records.iter().map(|r| r.reading.clone()).collect::<Vec<_>>())
}

/// What the added records changed. None when they change nothing.
pub fn learned() -> Result<Option<Learned>, String> {
    Ok(Some(learned_from(&library()?)).filter(|l| l.shifts.iter().any(|s| s.change != 0.)))
}

fn hash(path: &Path) -> Result<String, String> {
    let mut digest = Sha256::new();
    let mut file = fs::File::open(path).map_err(|e| format!("{} can't be read: {e}", path.display()))?;
    io::copy(&mut file, &mut digest).map_err(|e| e.to_string())?;
    Ok(format!("{:x}", digest.finalize()))
}

fn passages(files: &Files) -> Result<Vec<Reading>, String> {
    let open = |p: &Path| load(&p.to_string_lossy());
    let inst = open(&files.inst)?;
    let (voice, bed) = if let Some(mix) = &files.mix {
        let mix = open(mix)?;
        let at = locate(&inst, &mix);
        // A mix can cover only a part of the song. Compare it with that part alone.
        let from = at.max(0) as usize;
        let length = (mix.len() as isize + at.min(0)).min(inst.len() as isize - at.max(0)).max(0) as usize;
        let inst = Audio(inst.0.map(|c| c[from..from + length].to_vec()));
        let found = separate_at(&mix, &inst, &track(&inst, false), at.min(0), 1.)?;
        let whole = shift(&mix, found.lag, inst.len())?;
        if let Some(why) = wrong(&whole, &inst) {
            return Err(why.text().into());
        }
        // Mastering raises voice and backing together, so measure the backing as it is in the song.
        let bed = Audio([0, 1].map(|c| whole.0[c].iter().zip(&found.vocal.0[c]).map(|(m, v)| m - v).collect()));
        (found.vocal, bed)
    } else {
        let voice = open(files.vocal.as_ref().ok_or("pass --mix or --vocal")?)?;
        if alike(&voice, &inst) > 0.5 {
            return Err("the voice has the instrumental in it. Pass the whole song as --mix".into());
        }
        (voice, inst)
    };
    let found = read(&voice, &bed);
    if found.is_empty() {
        return Err("there isn't enough singing over the instrumental to measure".into());
    }
    Ok(found)
}

fn unit(m: usize) -> &'static str {
    if m == 5 { "dB/s" } else { "dB" }
}

const NAMES: [&str; 6] = [
    "Voice level",
    "Loudness movement",
    "Low end, 110-240 Hz",
    "Clarity, 1.25-2.5 kHz",
    "Brightness, 8-14 kHz",
    "Dryness",
];

/// What to try when a measure is below or above the range.
const TRY: [[&str; 2]; 6] = [
    ["Raise the voice", "Lower the voice"],
    [
        "The voice is flatter than on records. Ease the compression",
        "The loudness jumps around more than on records. Ride the volume or compress more",
    ],
    ["", "Cut the voice below about 200 Hz"],
    ["Raise the voice around 2 kHz", "Cut the voice around 2 kHz"],
    ["Raise the voice above about 5 kHz", "Lower the voice above about 5 kHz"],
    ["Use less reverb and echo", "Add a little more room or echo"],
];

fn clock(start: usize) -> String {
    let seconds = start / meek_core::dsp::SR;
    format!("{}:{:02}", seconds / 60, seconds % 60)
}

/// Every measure of a mix against the range, and the passages that leave it.
fn compared(all: &[Reading], learned: &Learned) -> Value {
    let whole = typical(all);
    let checks: Vec<_> = (0..MEASURES.len())
        .filter_map(|m| {
            let value = whole.values[m]?;
            let ([least, most], middle) = range(m, learned);
            let side = |x: f64| {
                if least.is_some_and(|l| x < l) {
                    "low"
                } else if most.is_some_and(|h| x > h) {
                    "high"
                } else {
                    "in_range"
                }
            };
            let is = side(value);
            let edge = if is == "low" { least } else { most };
            let outside: Vec<_> = all
                .iter()
                .filter_map(|p| {
                    let value = p.values[m]?;
                    (side(value) != "in_range").then(|| json!({"start":p.start,"value":value,"is":side(value)}))
                })
                .collect();
            Some(json!({
                "measure":MEASURES[m], "value":value, "range":[least, most], "middle":middle, "is":is,
                "outside_by":if is == "in_range" { None } else { edge.map(|e| ((value - e).abs() * 100.).round() / 100.) },
                "passages":outside
            }))
        })
        .collect();
    json!({"ok":true,"records":learned.records,"passages":all.len(),"checks":checks})
}

fn told(report: &Value) -> String {
    let number = |v: &Value| v.as_f64().map_or("any".into(), |x| format!("{x:.1}"));
    let added = match report["records"].as_u64().unwrap_or(0) {
        0 => String::new(),
        1 => ", with 1 you added".into(),
        n => format!(", with {n} you added"),
    };
    let mut lines = vec![format!("Your mix against finished records{added}")];
    let mut off = vec![];
    for c in report["checks"].as_array().into_iter().flatten() {
        let m = MEASURES.iter().position(|m| c["measure"] == *m).unwrap();
        let range = if c["range"][0].is_null() {
            format!("up to {}", number(&c["range"][1]))
        } else {
            format!("{} to {}", number(&c["range"][0]), number(&c["range"][1]))
        };
        let is = match c["is"].as_str() {
            Some("low") => "LOW",
            Some("high") => "HIGH",
            _ => "ok",
        };
        lines.push(format!(
            "  {:<22} {:>6} {:<4}  records {:<15}  {is}",
            NAMES[m],
            number(&c["value"]),
            unit(m),
            range
        ));
        let times = |side: &str| {
            let at: Vec<_> = c["passages"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|p| p["is"] == side)
                .map(|p| clock(p["start"].as_u64().unwrap_or(0) as usize))
                .collect();
            at.join(", ")
        };
        if is != "ok" {
            let side = usize::from(is == "HIGH");
            off.push(format!(
                "  {}. {} is {} {} outside the range.",
                TRY[m][side],
                NAMES[m].split(',').next().unwrap(),
                number(&c["outside_by"]),
                unit(m)
            ));
        } else if m == 0 {
            for (side, word) in [("low", "quiet"), ("high", "loud")] {
                let at = times(side);
                if !at.is_empty() {
                    off.push(format!(
                        "  The voice is too {word} in the 30 seconds from {at}. Ride the volume there."
                    ));
                }
            }
        }
    }
    lines.push(String::new());
    if off.is_empty() {
        lines.push("Every measure is in the range of finished records.".into());
    } else {
        lines.push("What to try".into());
        lines.extend(off);
    }
    lines.push(
        "Eight in ten records fall inside each range. These are measurements, not a verdict, and an unusual sound can be on purpose."
            .into(),
    );
    lines.join("\n")
}

fn listed(library: &Library) -> String {
    let n = library.records.len();
    if n == 0 {
        return "No records added yet. AA uses its built-in records.\nAdd one: meek records add --mix song.flac --inst instrumental.flac"
            .into();
    }
    let mut lines = vec![];
    for (i, r) in library.records.iter().enumerate() {
        lines.push(format!("{:>3}  {}", i + 1, r.name));
    }
    lines.push(String::new());
    if n < FEWEST {
        lines.push(format!("AA starts learning at {FEWEST} records. {} to go.", FEWEST - n));
        return lines.join("\n");
    }
    lines.push("What AA learned".into());
    for s in learned_from(library).shifts {
        let m = MEASURES.iter().position(|m| *m == s.measure).unwrap();
        let what = match s.reason {
            "records_disagree" => "your records differ too much from each other, so nothing changes".into(),
            "too_few" => "too few records show it".into(),
            _ if s.change == 0. => "same as the built-in records".into(),
            _ => format!("target moved {:+.1} {}", s.change, unit(m)),
        };
        lines.push(format!("  {:<22} {what}", NAMES[m]));
    }
    lines.join("\n")
}

pub fn run(cmd: Cmd) -> Result<String, String> {
    match cmd {
        Cmd::Add { files, name } => {
            let source = files.mix.as_ref().or(files.vocal.as_ref()).ok_or("pass --mix or --vocal")?;
            let ids = [hash(source)?, hash(&files.inst)?];
            let reading = typical(&passages(&files)?);
            update(|library| {
                if let Some(i) = library.records.iter().position(|r| r.files[0] == ids[0]) {
                    return Err(format!("that record is already number {}: {}", i + 1, library.records[i].name));
                }
                let name = name.unwrap_or_else(|| source.file_stem().unwrap_or_default().to_string_lossy().into_owned());
                library.records.push(Record {
                    name: name.clone(),
                    added: store::utc_now(),
                    files: ids,
                    reading,
                });
                Ok(format!("Added {name}. Only its measurements are kept, not the sound."))
            })
        }
        Cmd::List { json: false } => Ok(listed(&library()?)),
        Cmd::List { json: true } => {
            let library = library()?;
            Ok(json!({"ok":true,"records":library.records,"learned":learned_from(&library)}).to_string())
        }
        Cmd::Forget { number } => update(|library| {
            if !(1..=library.records.len()).contains(&number) {
                return Err(format!("there is no record {number}. See them with: meek records list"));
            }
            let gone = library.records.remove(number - 1);
            Ok(format!("Forgot {}.", gone.name))
        }),
        Cmd::Compare { files, json, no_records } => {
            let learned = if no_records { learn(&[]) } else { learned_from(&library()?) };
            let report = compared(&passages(&files)?, &learned);
            Ok(if json { report.to_string() } else { told(&report) })
        }
    }
}
