use std::fs;
use std::io::{Cursor, ErrorKind, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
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

pub fn home() -> PathBuf {
    std::env::var_os("MEEK_HOME").map_or_else(
        || PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".local/share/meek"),
        PathBuf::from,
    )
}

/// The one rule for song names: a name is the name of one folder directly inside `songs/`.
/// Older versions also measured nested names such as `AC/DC`; those that exist stay reachable.
pub fn song_dir(name: &str) -> Result<PathBuf, String> {
    let dir = home().join("songs").join(name);
    let parts: Vec<Component> = Path::new(name).components().collect();
    let inside = !name.contains('\0') && parts.iter().all(|p| matches!(p, Component::Normal(_)));
    let one_folder = matches!(parts.as_slice(), [only] if only.as_os_str() == name);
    if inside && (one_folder || (parts.len() > 1 && dir.join("reference.json").is_file())) {
        Ok(dir)
    } else {
        Err(format!(
            "'{name}' isn't a usable song name: it names a folder, so it can't be empty, '.' or '..', or contain '/'"
        ))
    }
}

/// The song there is under this name. A Mac takes `ONE` and `one` for the same folder, so a name that differs only
/// in capitals is that song, and adding it can't write over one that nothing warned about.
pub fn there(name: &str) -> Option<String> {
    let names: Vec<String> = fs::read_dir(home().join("songs"))
        .ok()?
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    let lower = name.to_lowercase();
    let exact = names.iter().find(|one| *one == name);
    exact.or_else(|| names.iter().find(|one| one.to_lowercase() == lower)).cloned()
}

/// A song that was renamed or deleted has its own uploads written down from its folder, as `files/…`.
fn found(dir: &Path, path: &mut String) {
    if path.starts_with("files/") {
        *path = dir.join(path.as_str()).display().to_string();
    }
}

/// Fills a temporary file beside `path`, then renames it over `path`, so a crash never leaves `path` half-written.
/// The temporary file keeps `path`'s extension, which ffmpeg reads the format from.
pub fn replace<T, E: From<String>>(path: &Path, fill: impl FnOnce(&Path) -> Result<T, E>) -> Result<T, E> {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let file = path.file_name().unwrap_or_default().to_string_lossy();
    let n = COUNT.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_file_name(format!(".tmp-{}-{n}-{file}", std::process::id()));
    let done = fill(&tmp).and_then(|out| {
        sync(&tmp)
            .and_then(|()| fs::rename(&tmp, path))
            .map_err(|e| format!("can't save {}: {e}", path.display()))?;
        Ok(out)
    });
    if done.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    done
}

fn sync(path: &Path) -> std::io::Result<()> {
    fs::OpenOptions::new().write(true).open(path)?.sync_all()
}

pub fn write(path: &Path, data: impl AsRef<[u8]>) -> Result<(), String> {
    replace(path, |tmp| fs::write(tmp, data).map_err(io))
}

fn damaged(name: &str, file: &str, why: impl std::fmt::Display) -> String {
    format!("'{name}' is damaged ({file}: {why}). Measure the original again to replace it.")
}

/// A file meek makes for the page: `voice.wav` (the original's voice alone), `vocal.wav` (yours, in time with
/// the song) and `rig.bin` (what trying settings on yours needs).
pub fn song_file(name: &str, file: &str) -> Result<PathBuf, String> {
    Ok(song_dir(name)?.join(file))
}

pub const ENVELOPE_FPS: usize = 20;

pub fn envelope(k: &[f32]) -> Vec<f32> {
    let step = FPS as usize / ENVELOPE_FPS;
    k.chunks(step).map(|c| (10.0 * db(mean32(c)) as f32).round() / 10.0).collect()
}

pub fn load_check(name: &str) -> Result<Option<Check>, String> {
    let broken = |e: &dyn std::fmt::Display| format!("'{name}' has a damaged last check (check.json: {e}). Check your mix again.");
    let dir = song_dir(name)?;
    match fs::read_to_string(dir.join("check.json")) {
        Ok(text) => {
            let mut check: Check = serde_json::from_str(&text).map_err(|e| broken(&e))?;
            found(&dir, &mut check.input);
            Ok(Some(check))
        }
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(broken(&e)),
    }
}

/// The numbers of the checks kept whole in `takes/`, in order.
fn numbered(takes: &Path) -> Vec<u32> {
    let Ok(entries) = fs::read_dir(takes) else { return Vec::new() };
    let mut all: Vec<u32> = entries
        .flatten()
        .filter_map(|e| e.file_name().to_str()?.strip_suffix(".json")?.parse().ok())
        .collect();
    all.sort_unstable();
    all
}

/// The last `most` checks kept whole, oldest first, each with its number. One that can't be read is left out.
/// A song last checked by a meek that kept none has its last check as the first.
pub fn takes(name: &str, most: usize) -> Vec<(u32, Check)> {
    let Ok(dir) = song_dir(name) else { return Vec::new() };
    let all = numbered(&dir.join("takes"));
    if all.is_empty() {
        return load_check(name).ok().flatten().map(|check| (1, check)).into_iter().collect();
    }
    all[all.len().saturating_sub(most)..]
        .iter()
        .filter_map(|&n| {
            let text = fs::read_to_string(dir.join("takes").join(format!("{n}.json"))).ok()?;
            Some((n, serde_json::from_str(&text).ok()?))
        })
        .collect()
}

/// One entry per check. A line cut short by a crash is left out.
pub fn history(name: &str) -> Result<Vec<Value>, String> {
    let text = fs::read(song_dir(name)?.join("checks.jsonl")).unwrap_or_default();
    Ok(String::from_utf8_lossy(&text)
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect())
}

fn io(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn save_reference(name: &str, meta: &Meta, profile: &Profile, inst: &Track, ref_k: &[f32]) -> Result<(), String> {
    let dir = song_dir(name)?;
    fs::create_dir_all(&dir).map_err(io)?;
    let stored = serde_json::to_string_pretty(&serde_json::json!({ "meta": meta, "profile": profile })).map_err(io)?;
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
    // Both files are written in full before either one replaces the old one.
    replace(&dir.join("tracks.bin"), |tracks| {
        fs::write(tracks, bytes).map_err(io)?;
        sync(tracks).map_err(io)?;
        replace(&dir.join("reference.json"), |reference| {
            fs::write(reference, stored).map_err(io)?;
            for stale in ["check.json", "rig.bin", "vocal.wav"] {
                let _ = fs::remove_file(dir.join(stale));
            }
            Ok(())
        })
    })
}

/// The start and length of each array in tracks.bin, in the order `save_reference` writes them.
fn layout(f: &mut (impl Read + Seek)) -> Result<[(usize, usize); 6], String> {
    let cut = |_| "it's cut off".to_string();
    let len = f.seek(SeekFrom::End(0)).map_err(io)?;
    f.rewind().map_err(io)?;
    let mut word = [0; 8];
    f.read_exact(&mut word).map_err(cut)?;
    if &word != MAGIC {
        return Err("it isn't a meek tracks file".into());
    }
    let mut at = MAGIC.len() as u64;
    let mut arrays = [(0, 0); 6];
    for array in &mut arrays {
        f.seek(SeekFrom::Start(at)).map_err(io)?;
        f.read_exact(&mut word).map_err(cut)?;
        at += 8;
        let n = u64::from_le_bytes(word);
        let size = n.checked_mul(4).filter(|size| *size <= len - at).ok_or("it's cut off")?;
        *array = (at as usize, n as usize);
        at += size;
    }
    let [k, bands, mid, side, f0, _] = arrays.map(|(_, n)| n);
    if at != len || k == 0 || bands != k * NB || [mid, side, f0] != [k; 3] {
        return Err("its contents don't add up".into());
    }
    Ok(arrays)
}

pub fn load_stored(name: &str) -> Result<Stored, String> {
    let dir = song_dir(name)?;
    let text = fs::read_to_string(dir.join("reference.json")).map_err(|e| match e.kind() {
        ErrorKind::NotFound => format!("no reference for '{name}': run `meek reference {name} --full ... --inst ...` first"),
        _ => damaged(name, "reference.json", e),
    })?;
    let mut stored: Stored = serde_json::from_str(&text).map_err(|e| damaged(name, "reference.json", e))?;
    let meta = &mut stored.meta;
    for path in [Some(&mut meta.full), Some(&mut meta.inst), meta.stem.as_mut()]
        .into_iter()
        .flatten()
    {
        found(&dir, path);
    }
    Ok(stored)
}

pub fn load_reference(name: &str) -> Result<(Stored, Track, Vec<f32>), String> {
    let stored = load_stored(name)?;
    let broken = |why: String| damaged(name, "tracks.bin", why);
    let bytes = fs::read(song_dir(name)?.join("tracks.bin")).map_err(|e| broken(io(e)))?;
    let [k, bands, mid, side, f0, ref_k] = layout(&mut Cursor::new(&bytes)).map_err(broken)?.map(|(at, n)| {
        bytes[at..at + 4 * n]
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect::<Vec<f32>>()
    });
    let bands = bands.chunks_exact(NB).map(|c| std::array::from_fn(|b| c[b])).collect();
    let track = Track {
        k,
        bands,
        mid,
        side,
        f0,
        ..Track::default()
    };
    Ok((stored, track, ref_k))
}

/// Each measured song, with its original's numbers or what is wrong with it.
pub type Song = (String, Result<Profile, String>);

pub fn all_songs() -> Vec<Song> {
    let Ok(entries) = fs::read_dir(home().join("songs")) else {
        return Vec::new();
    };
    let mut out: Vec<Song> = entries
        .flatten()
        .filter(|e| e.path().join("reference.json").exists())
        .filter_map(|e| e.file_name().into_string().ok())
        .map(|name| {
            let profile = load_stored(&name).and_then(|stored| {
                fs::File::open(song_dir(&name)?.join("tracks.bin"))
                    .map_err(io)
                    .and_then(|mut f| layout(&mut f))
                    .map_err(|why| damaged(&name, "tracks.bin", why))?;
                Ok(stored.profile)
            });
            (name, profile)
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// The median of the healthy originals.
pub fn house() -> (Option<House>, usize) {
    let refs: Vec<Profile> = all_songs().into_iter().filter_map(|(_, p)| p.ok()).collect();
    if refs.len() < 2 {
        return (None, refs.len());
    }
    let house = std::array::from_fn(|i| nanmedian(&refs.iter().map(|p| p.get(SCALARS[i])).collect::<Vec<_>>()));
    (Some(house), refs.len())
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
    let dir = song_dir(name)?;
    let takes = dir.join("takes");
    fs::create_dir_all(&takes).map_err(io)?;
    let mut last = numbered(&takes).last().copied().unwrap_or(0);
    // The check before this one may be from a meek that kept no takes. It is the first one then.
    if last == 0 {
        if let Ok(before) = fs::read(dir.join("check.json")) {
            write(&takes.join("1.json"), before)?;
            last = 1;
        }
    }
    let text = serde_json::to_string(&check).map_err(io)?;
    write(&takes.join(format!("{}.json", last + 1)), &text)?;
    write(&dir.join("check.json"), text)?;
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
    let log = dir.join("checks.jsonl");
    let mut lines = match fs::read(&log) {
        Ok(lines) => lines,
        Err(e) if e.kind() == ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(io(e)),
    };
    if lines.last().is_some_and(|b| *b != b'\n') {
        lines.push(b'\n');
    }
    lines.extend(format!("{}\n", Value::Object(entry)).into_bytes());
    write(&log, lines)
}
