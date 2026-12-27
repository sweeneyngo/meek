//! What can be done with a song there is: another name, other parts, deleted and brought back.

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use meek_core::mixer::Rig;
use meek_core::sections::{Section, detect, parse};
use serde_json::Value;

use crate::store;

/// How long a deleted song is kept, in seconds.
const KEPT: u64 = 30 * 86_400;

/// Why it wasn't done, with the HTTP status that says so.
pub type Refused = (u16, String);

fn failed(e: impl std::fmt::Display) -> Refused {
    (500, e.to_string())
}

/// The folder of a song that is one folder, as every listed one is. The nested names of older versions stay put.
fn folder_of(name: &str) -> Result<PathBuf, Refused> {
    let dir = store::song_dir(name).map_err(|e| (400, e))?;
    if !is_one_folder(name) {
        return Err((400, format!("'{name}' is a folder in a folder, so meek leaves it where it is")));
    }
    if dir.is_dir() {
        Ok(dir)
    } else {
        Err((404, format!("there is no song called '{name}'")))
    }
}

fn is_one_folder(name: &str) -> bool {
    let parts: Vec<Component> = Path::new(name).components().collect();
    matches!(parts.as_slice(), [Component::Normal(only)] if *only == name)
}

/// The name of a song's own upload as it is written down, `files/…`, if `path` is one.
fn own(path: &Path, files: &Path) -> Option<String> {
    let name = path.file_name()?.to_str()?;
    (fs::canonicalize(path.parent()?).ok()? == files).then(|| format!("files/{name}"))
}

/// Writes down a song's own uploads from its folder, so that they are found wherever it goes. Each file is replaced
/// in one step and reads the same before and after, so stopping anywhere loses nothing.
fn settle(dir: &Path) -> Result<(), Refused> {
    let Ok(files) = fs::canonicalize(dir.join("files")) else {
        return Ok(());
    };
    let paths: [(&str, &[&str]); 2] = [
        ("reference.json", &["/meta/full", "/meta/inst", "/meta/stem"]),
        ("check.json", &["/input"]),
    ];
    for (file, keys) in paths {
        let path = dir.join(file);
        // One that can't be read stays as it is, and the song stays as damaged as it was.
        let Some(mut saved) = fs::read(&path).ok().and_then(|text| serde_json::from_slice::<Value>(&text).ok()) else {
            continue;
        };
        let mut changed = false;
        for key in keys {
            let Some(value) = saved.pointer_mut(key) else { continue };
            if let Some(from_here) = value.as_str().and_then(|p| own(Path::new(p), &files)) {
                *value = Value::from(from_here);
                changed = true;
            }
        }
        if changed {
            store::write(&path, saved.to_string()).map_err(failed)?;
        }
    }
    Ok(())
}

/// An upload for a song that isn't there leaves a folder with no saved original in it, which no list shows.
fn is_leftover(dir: &Path) -> bool {
    !dir.join("reference.json").exists()
        && fs::read_dir(dir).is_ok_and(|all| {
            // Anything else may be a song that lost its saved original and can be mended, or the songs of an older
            // version's nested names. Those are not to be moved.
            // The original's voice comes before its numbers, so by itself it is left of an adding that was ended.
            let is_left = |name: &str| ["files", "voice.wav"].contains(&name) || name.starts_with('.');
            all.flatten().all(|e| is_left(&e.file_name().to_string_lossy()))
        })
}

/// Puts a leftover that is in the way of this name among the deleted, so that nothing is lost and the name is free.
fn make_way(name: &str) -> Result<(), Refused> {
    let Some(there) = store::there(name) else {
        return Ok(());
    };
    let dir = store::song_dir(&there).map_err(|e| (400, e))?;
    if is_leftover(&dir) {
        put_away(&dir, &there)?;
    }
    Ok(())
}

/// Moves a song's folder into one of its own in `deleted`.
fn put_away(from: &Path, name: &str) -> Result<(), Refused> {
    let mut at = now();
    let bin = loop {
        let bin = folder().join(format!("at-{at}"));
        if !bin.exists() {
            break bin;
        }
        at += 1;
    };
    fs::create_dir_all(&bin).map_err(failed)?;
    fs::rename(from, bin.join(name)).map_err(failed)
}

/// Where a song of this name goes, if it can have it. `own` is the name it has already.
pub fn room_for(to: &str, own: Option<&str>) -> Result<PathBuf, Refused> {
    let target = store::song_dir(to).map_err(|e| (400, e))?;
    if !is_one_folder(to) || to.starts_with('.') || to.trim() != to || to.chars().any(char::is_control) {
        return Err((
            400,
            format!("'{to}' can't be a song's name: pick one without '/', and without a dot or a space at its ends"),
        ));
    }
    make_way(to)?;
    if let Some(taken) = store::there(to).filter(|taken| Some(taken.as_str()) != own) {
        return Err((409, format!("you already have a song called '{taken}': pick another name")));
    }
    Ok(target)
}

/// The folder moves in one step, so the song is under its old name or its new one, never half of each.
pub fn rename(name: &str, to: &str) -> Result<(), Refused> {
    let from = folder_of(name)?;
    let target = room_for(to, Some(name))?;
    settle(&from)?;
    fs::rename(from, target).map_err(failed)
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// Where deleted songs wait.
pub fn folder() -> PathBuf {
    store::home().join("deleted")
}

/// Every delete has a folder of its own in there, `at-` and when it was. Nothing else in there is meek's to touch.
fn bins() -> Vec<(u64, PathBuf)> {
    let Ok(entries) = fs::read_dir(folder()) else { return Vec::new() };
    entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| Some((e.file_name().to_str()?.strip_prefix("at-")?.parse().ok()?, e.path())))
        .collect()
}

/// Removes what was deleted more than 30 days ago. Nowhere else does meek remove a song.
pub fn empty() {
    for (at, bin) in bins() {
        if now().saturating_sub(at) >= KEPT {
            let _ = fs::remove_dir_all(bin);
        }
    }
}

pub fn delete(name: &str) -> Result<(), Refused> {
    let from = folder_of(name)?;
    if !from.join("reference.json").exists() {
        return Err((404, format!("there is no song called '{name}'")));
    }
    put_away(&from, name)?;
    empty();
    Ok(())
}

pub struct Deleted {
    pub name: String,
    pub days_left: u64,
    /// When it was deleted, which tells two of one name apart.
    pub at: u64,
    bin: PathBuf,
}

/// The deleted songs, the last one first.
pub fn deleted() -> Vec<Deleted> {
    let mut all: Vec<Deleted> = bins()
        .into_iter()
        .filter_map(|(at, bin)| {
            // The page says where this folder is, and a file browser leaves files of its own where you have looked.
            let song = fs::read_dir(&bin).ok()?.flatten().find(|e| e.path().is_dir())?;
            // A leftover that made way waits its 30 days like the rest, and is no song to bring back.
            song.path().join("reference.json").exists().then_some(())?;
            let name = song.file_name().into_string().ok()?;
            // A second delete in the same second is filed a second ahead, which would round up to a day too many.
            let days_left = (at + KEPT).saturating_sub(now()).div_ceil(86_400).min(30);
            Some(Deleted { name, days_left, at, bin })
        })
        .collect();
    all.sort_by(|a, b| b.at.cmp(&a.at));
    all
}

/// Brings back a deleted song of that name, and answers with its name. Without `at`, the one deleted last.
pub fn restore(name: &str, at: Option<u64>) -> Result<String, Refused> {
    let mut all = deleted();
    all.retain(|one| at.is_none_or(|at| one.at == at));
    let exact = all.iter().find(|one| one.name == name);
    let found = exact
        .or_else(|| all.iter().find(|one| one.name.to_lowercase() == name.to_lowercase()))
        .ok_or_else(|| (404, format!("there is no deleted song called '{name}'")))?;
    make_way(&found.name)?;
    if let Some(taken) = store::there(&found.name) {
        return Err((409, format!("you already have a song called '{taken}': rename that one first")));
    }
    let to = store::song_dir(&found.name).map_err(|e| (400, e))?;
    fs::create_dir_all(store::home().join("songs")).map_err(failed)?;
    fs::rename(found.bin.join(&found.name), to).map_err(failed)?;
    let _ = fs::remove_dir(&found.bin);
    Ok(found.name.clone())
}

/// Gives the parts other names and places, or with no `marks` lets meek find them again. The levels in them come from
/// the off-vocal that was already measured, so nothing is listened to anew.
pub fn set_parts(name: &str, marks: &str) -> Result<(), Refused> {
    let (stored, inst, _) = store::load_reference(name).map_err(|e| (422, e))?;
    let sections = if marks.trim().is_empty() {
        let lines: Vec<[f64; 2]> = stored.profile.phrases.iter().map(|p| [p[0], p[1]]).collect();
        detect(&inst, &lines)
    } else {
        parse(marks, &inst).map_err(|e| (400, e))?
    };
    put_parts(name, sections)
}

/// Writes them down with the song.
pub fn put_parts(name: &str, sections: Vec<Section>) -> Result<(), Refused> {
    let path = store::song_file(name, "reference.json").map_err(|e| (400, e))?;
    let mut saved: Value = serde_json::from_slice(&fs::read(&path).map_err(failed)?).map_err(failed)?;
    saved["profile"]["sections"] = serde_json::to_value(&sections).map_err(failed)?;
    store::write(&path, saved.to_string()).map_err(failed)?;
    // The page tries your vocal on a copy of the original's numbers, and its lamps name the parts from there.
    let path = store::song_file(name, "rig.bin").map_err(|e| (400, e))?;
    if let Some(mut rig) = fs::read(&path).ok().and_then(|bytes| Rig::from_bytes(&bytes).ok()) {
        rig.reference.sections = sections;
        store::write(&path, rig.to_bytes().map_err(failed)?).map_err(failed)?;
    }
    Ok(())
}
