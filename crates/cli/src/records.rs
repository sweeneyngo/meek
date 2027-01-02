//! Finished records that people add, and reading a mix. Only the numbers are kept, never the sound.
use crate::{load, store};
use clap::{Args, Subcommand};
use meek_core::{
    align::{locate, separate_at},
    dsp::{Audio, shift},
    features::track,
    files::{alike, wrong},
    records::{FEWEST, Learned, MEASURES, Reading, Song, learn, read, typical},
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

#[derive(Subcommand)]
pub enum Cmd {
    /// Measure a finished record. From three on, they move the range that `diagnose` compares with
    Add {
        #[command(flatten)]
        files: Files,
        /// what to call it in the list (default: the file's name)
        #[arg(long)]
        name: Option<String>,
    },
    /// Show the added records and how far they move each range
    List {
        #[arg(long)]
        json: bool,
    },
    /// Take a record out again, by its number in the list
    Forget { number: usize },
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

/// The second one reads the voice as it is, and three more measures.
const SCHEMA: u32 = 2;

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
                schema: SCHEMA,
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
    if library.schema != SCHEMA {
        return Err("another version of meek measured the added records, and the numbers can't be compared. Move records.json out of the meek folder and add them again, or pass --no-records".into());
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

/// The ranges to compare with, and what the added records changed in them.
pub fn learned() -> Result<Learned, String> {
    Ok(learned_from(&library()?))
}

fn hash(path: &Path) -> Result<String, String> {
    let mut digest = Sha256::new();
    let mut file = fs::File::open(path).map_err(|e| format!("{} can't be read: {e}", path.display()))?;
    io::copy(&mut file, &mut digest).map_err(|e| e.to_string())?;
    Ok(format!("{:x}", digest.finalize()))
}

/// Reads a mix, or a voice and its backing. Also says where the song begins in the mix, in samples.
pub fn passages(files: &Files) -> Result<(Song, usize), String> {
    let open = |p: &Path| load(&p.to_string_lossy());
    let inst = open(&files.inst)?;
    let (voice, bed, offset) = if let Some(mix) = &files.mix {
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
        (found.vocal, bed, (-at).max(0) as usize)
    } else {
        let voice = open(files.vocal.as_ref().ok_or("pass --mix or --vocal")?)?;
        if alike(&voice, &inst) > 0.5 {
            return Err("the voice has the instrumental in it. Pass the whole song as --mix".into());
        }
        (voice, inst, 0)
    };
    let song = read(&voice, &bed);
    if song.read.is_empty() {
        return Err("there isn't enough singing over the instrumental to measure".into());
    }
    Ok((song, offset))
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

fn listed(library: &Library) -> String {
    let n = library.records.len();
    if n == 0 {
        return "No records added yet. Meek uses its built-in records.\nAdd one: meek records add --mix song.flac --inst instrumental.flac"
            .into();
    }
    let mut lines = vec![];
    for (i, r) in library.records.iter().enumerate() {
        lines.push(format!("{:>3}  {}", i + 1, r.name));
    }
    lines.push(String::new());
    if n < FEWEST {
        lines.push(format!("Your records count from {FEWEST} on. {} to go.", FEWEST - n));
        return lines.join("\n");
    }
    lines.push("What your records changed".into());
    for s in learned_from(library).shifts {
        let m = MEASURES.iter().position(|m| *m == s.measure).unwrap();
        let what = match s.reason {
            "records_disagree" => "your records differ too much from each other, so nothing changes".into(),
            "too_few" => "too few records show it".into(),
            _ if s.change == 0. => "same as the built-in records".into(),
            _ => format!("range moved {:+.1} {}", s.change, unit(m)),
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
            let reading = typical(&passages(&files)?.0.read);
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
    }
}
