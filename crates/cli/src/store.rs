use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use meek_core::compare::House;
use meek_core::dsp::{FPS, NB};
use meek_core::features::{Profile, SCALARS, Track};
use meek_core::stats::{db, mean32, nanmedian};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

const MAGIC: &[u8; 8] = b"MEEKTRK1";

#[derive(Serialize, Deserialize)]
pub struct Meta {
    pub full: String,
    pub inst: String,
    pub stem: Option<String>,
    pub lag_ms: f64,
    pub onset_corr: f64,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Vocal,
    Mix,
}

#[derive(Serialize, Deserialize)]
pub struct Check {
    pub time: String,
    pub input: String,
    pub source: Source,
    pub lag_ms: f64,
    pub corr: f64,
    pub envelope: Vec<f32>,
    pub profile: Profile,
}

#[derive(Serialize, Deserialize)]
pub struct Stored {
    pub meta: Meta,
    pub profile: Profile,
}

fn home() -> PathBuf {
    std::env::var_os("MEEK_HOME").map_or_else(
        || PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".local/share/meek"),
        PathBuf::from,
    )
}

pub fn song_dir(name: &str) -> PathBuf {
    home().join("songs").join(name)
}

/// A file meek makes for the page: `voice.wav` (the original's voice alone), `vocal.wav` (yours, in time with
/// the song) and `rig.bin` (what trying settings on yours needs).
pub fn song_file(name: &str, file: &str) -> String {
    song_dir(name).join(file).display().to_string()
}

pub const ENVELOPE_FPS: usize = 20;

pub fn envelope(k: &[f32]) -> Vec<f32> {
    let step = FPS as usize / ENVELOPE_FPS;
    k.chunks(step).map(|c| (10.0 * db(mean32(c)) as f32).round() / 10.0).collect()
}

pub fn load_check(name: &str) -> Result<Option<Check>, String> {
    match fs::read_to_string(song_dir(name).join("check.json")) {
        Ok(text) => serde_json::from_str(&text).map(Some).map_err(io),
        Err(_) => Ok(None),
    }
}

pub fn history(name: &str) -> Result<Vec<Value>, String> {
    let text = fs::read_to_string(song_dir(name).join("checks.jsonl")).unwrap_or_default();
    text.lines().map(|l| serde_json::from_str(l).map_err(io)).collect()
}

fn io(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn save_reference(name: &str, meta: &Meta, profile: &Profile, inst: &Track, ref_k: &[f32]) -> Result<(), String> {
    let dir = song_dir(name);
    fs::create_dir_all(&dir).map_err(io)?;
    for stale in ["check.json", "rig.bin", "vocal.wav"] {
        let _ = fs::remove_file(dir.join(stale));
    }
    let stored = serde_json::to_string_pretty(&serde_json::json!({ "meta": meta, "profile": profile })).map_err(io)?;
    fs::write(dir.join("reference.json"), stored).map_err(io)?;
    let mut bytes = MAGIC.to_vec();
    let mut put = |v: &[f32]| {
        bytes.extend((v.len() as u64).to_le_bytes());
        bytes.extend(v.iter().flat_map(|x| x.to_le_bytes()));
    };
    put(&inst.k);
    put(&inst.bands.concat());
    put(&inst.mid);
    put(&inst.side);
    put(&inst.f0);
    put(ref_k);
    fs::write(dir.join("tracks.bin"), bytes).map_err(io)
}

pub fn load_reference(name: &str) -> Result<(Stored, Track, Vec<f32>), String> {
    let dir = song_dir(name);
    let text = fs::read_to_string(dir.join("reference.json"))
        .map_err(|_| format!("no reference for '{name}': run `meek reference {name} --full ... --inst ...` first"))?;
    let stored: Stored = serde_json::from_str(&text).map_err(io)?;
    let bytes = fs::read(dir.join("tracks.bin")).map_err(io)?;
    if !bytes.starts_with(MAGIC) {
        return Err(format!("{} is not a meek tracks file", dir.join("tracks.bin").display()));
    }
    let mut at = MAGIC.len();
    let mut take = || -> Vec<f32> {
        let n = u64::from_le_bytes(bytes[at..at + 8].try_into().unwrap_or_default()) as usize;
        at += 8;
        let v = bytes[at..at + 4 * n]
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();
        at += 4 * n;
        v
    };
    let k = take();
    let bands = take().chunks_exact(NB).map(|c| std::array::from_fn(|b| c[b])).collect();
    let (mid, side, f0) = (take(), take(), take());
    let ref_k = take();
    Ok((stored, Track { k, bands, mid, side, f0 }, ref_k))
}

fn profiles() -> Result<Vec<(String, Profile)>, String> {
    let Ok(entries) = fs::read_dir(home().join("songs")) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        if let Ok(text) = fs::read_to_string(entry.path().join("reference.json")) {
            let stored: Stored = serde_json::from_str(&text).map_err(io)?;
            out.push((entry.file_name().to_string_lossy().into_owned(), stored.profile));
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

pub fn house() -> Result<(Option<House>, usize), String> {
    let refs = profiles()?;
    if refs.len() < 2 {
        return Ok((None, refs.len()));
    }
    let house = std::array::from_fn(|i| nanmedian(&refs.iter().map(|(_, p)| p.get(SCALARS[i])).collect::<Vec<_>>()));
    Ok((Some(house), refs.len()))
}

pub type Song = (String, Profile, Option<Map<String, Value>>);

pub fn all_songs() -> Result<Vec<Song>, String> {
    profiles()?
        .into_iter()
        .map(|(name, prof)| {
            let checks = fs::read_to_string(song_dir(&name).join("checks.jsonl")).unwrap_or_default();
            let last = checks.lines().last().map(|l| serde_json::from_str(l).map_err(io)).transpose()?;
            Ok((name, prof, last))
        })
        .collect()
}

fn utc_now() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()) as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

pub fn save_check(
    name: &str,
    input: &str,
    source: Source,
    lag_ms: f64,
    corr: f64,
    envelope: Vec<f32>,
    prof: Profile,
) -> Result<(), String> {
    let check = Check {
        time: utc_now(),
        input: input.to_string(),
        source,
        lag_ms,
        corr,
        envelope,
        profile: prof,
    };
    fs::write(song_dir(name).join("check.json"), serde_json::to_string(&check).map_err(io)?).map_err(io)?;
    let mut entry = Map::new();
    entry.insert("time".into(), Value::from(check.time.clone()));
    entry.insert("input".into(), Value::from(input));
    let prof = &check.profile;
    for key in SCALARS {
        entry.insert(
            key.into(),
            serde_json::Number::from_f64(prof.get(key)).map_or(Value::Null, Value::Number),
        );
    }
    let mut f = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(song_dir(name).join("checks.jsonl"))
        .map_err(io)?;
    writeln!(f, "{}", Value::Object(entry)).map_err(io)
}
