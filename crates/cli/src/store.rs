use std::fs;
use std::io::{Cursor, ErrorKind, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use meek_core::compare::House;
use meek_core::dsp::NB;
use meek_core::features::{Profile, SCALARS, Track};
use meek_core::stats::nanmedian;
use meek_core::take::Found;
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
    pub profile: Profile,
    /// What its file told before it was moved. Nobody looked for an older meek's check.
    #[serde(default)]
    pub found: Found,
}

#[derive(Serialize, Deserialize)]
pub struct Stored {
    pub meta: Meta,
    pub profile: Profile,
}

pub fn home() -> PathBuf {
    std::env::var_os("MEEK_HOME").map_or_else(
        || {
            // Windows sets only USERPROFILE. Without it everything would land in the current folder.
            let user = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"));
            PathBuf::from(user.unwrap_or_default()).join(".local/share/meek")
        },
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

/// A song that was renamed or deleted has its own uploads written down from its folder, as `files/…`.
fn found(dir: &Path, path: &mut String) {
    if path.starts_with("files/") {
        *path = dir.join(path.as_str()).display().to_string();
    }
}

/// Fills a temporary file beside `path`, then renames it over `path`, so a crash never leaves `path` half-written.
/// The temporary file keeps `path`'s extension, which ffmpeg reads the format from.
pub fn replace<T, E: From<String>>(path: &Path, fill: impl FnOnce(&Path) -> Result<T, E>) -> Result<T, E> {
    aside(path, |tmp| {
        let out = fill(tmp)?;
        sync(tmp).and_then(|()| fs::rename(tmp, path)).map_err(|e| cant_save(path, e))?;
        Ok(out)
    })
}

/// Lets `make` work with a temporary file beside `path`, and leaves none behind.
fn aside<T, E>(path: &Path, make: impl FnOnce(&Path) -> Result<T, E>) -> Result<T, E> {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let file = path.file_name().unwrap_or_default().to_string_lossy();
    let n = COUNT.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_file_name(format!(".tmp-{}-{n}-{file}", std::process::id()));
    let done = make(&tmp);
    let _ = fs::remove_file(&tmp);
    done
}

fn sync(path: &Path) -> std::io::Result<()> {
    fs::OpenOptions::new().write(true).open(path)?.sync_all()
}

pub fn write(path: &Path, data: impl AsRef<[u8]>) -> Result<(), String> {
    replace(path, |tmp| fs::write(tmp, data).map_err(|e| cant_save(path, e)))
}

pub fn cant_save(path: &Path, why: impl std::fmt::Display) -> String {
    format!("can't save {}: {why}", path.display())
}

fn damaged(name: &str, file: &str, why: impl std::fmt::Display) -> String {
    format!("'{name}' is damaged ({file}: {why}). Measure the original again to replace it.")
}

/// A file stored with a song: `voice.wav` (the original's voice alone), `vocal.wav` (yours, in time with
/// the song), `rig.bin` (what trying settings on yours needs) and `notes.bin` (the notes the original sings).
pub fn song_file(name: &str, file: &str) -> Result<PathBuf, String> {
    Ok(song_dir(name)?.join(file))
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

/// Makes room for a song, if there is none of that name.
pub fn new_folder(name: &str) -> Result<(), String> {
    fs::create_dir_all(song_dir(name)?).map_err(io)
}

pub fn save_reference(name: &str, meta: &Meta, profile: &Profile, inst: &Track, ref_k: &[f32]) -> Result<(), String> {
    let dir = song_dir(name)?;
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
            // The voice comes last. A song without one was never whole, and one beside the voice before would only look so.
            for stale in ["voice.wav", "notes.bin", "check.json", "rig.bin", "vocal.wav"] {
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

fn floats(bytes: &[u8], (at, n): (usize, usize)) -> Vec<f32> {
    bytes[at..at + 4 * n]
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect()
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
    let arrays = layout(&mut Cursor::new(&bytes)).map_err(broken)?;
    let [k, bands, mid, side, f0, ref_k] = arrays.map(|array| floats(&bytes, array));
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

/// Each measured song, with what is kept of its original or what is wrong with it.
pub type Song = (String, Result<Stored, String>);

pub fn all_songs() -> Vec<Song> {
    let Ok(entries) = fs::read_dir(home().join("songs")) else {
        return Vec::new();
    };
    let mut out: Vec<Song> = entries
        .flatten()
        .filter(|e| e.path().join("reference.json").exists())
        .filter_map(|e| e.file_name().into_string().ok())
        .map(|name| {
            let stored = load_stored(&name).and_then(|stored| {
                fs::File::open(song_dir(&name)?.join("tracks.bin"))
                    .map_err(io)
                    .and_then(|mut f| layout(&mut f))
                    .map_err(|why| damaged(&name, "tracks.bin", why))?;
                Ok(stored)
            });
            (name, stored)
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// The median of the healthy originals.
pub fn house() -> (Option<House>, usize) {
    let refs: Vec<Profile> = all_songs().into_iter().filter_map(|(_, s)| Some(s.ok()?.profile)).collect();
    if refs.len() < 2 {
        return (None, refs.len());
    }
    let house = std::array::from_fn(|i| nanmedian(&refs.iter().map(|p| p.get(SCALARS[i])).collect::<Vec<_>>()));
    (Some(house), refs.len())
}

/// To the thousandth, because takes are told apart by it, and two can come within a second.
pub fn utc_now() -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    let secs = now.as_secs() as i64;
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
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60,
        now.subsec_millis()
    )
}

/// Keeps a check as the song's last one, and its numbers in the song's list.
pub fn save_check(name: &str, check: &Check) -> Result<(), String> {
    let dir = song_dir(name)?;
    write(&dir.join("check.json"), serde_json::to_string(check).map_err(io)?)?;
    let mut entry = Map::new();
    entry.insert("time".into(), Value::from(check.time.clone()));
    entry.insert("input".into(), Value::from(check.input.clone()));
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
