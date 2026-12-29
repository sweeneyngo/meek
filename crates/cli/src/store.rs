use std::fs;
use std::io::{Cursor, ErrorKind, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use meek_core::chain::Chain;
use meek_core::compare::{Band, House};
use meek_core::dsp::{FPS, NB};
use meek_core::features::{Profile, SCALARS, Track};
use meek_core::files::Wrong;
use meek_core::mixer::Rig;
use meek_core::music::Music;
use meek_core::stats::{db, mean32, nanmedian};
use meek_core::take::Found;
use meek_core::tone::Mixed;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

const MAGIC: &[u8; 8] = b"MEEKTRK1";

#[derive(Serialize, Deserialize)]
pub struct Meta {
    pub full: String,
    pub inst: String,
    pub stem: Option<String>,
    pub lag_ms: f64,
    pub onset_corr: f64,
    /// How loud the original is, in LUFS, and how loud the off-vocal is in it. A song that an older meek measured has neither, or
    /// only `sits`: the level in dB, read through the original's voice, and up to 3 dB off. It is still written down, so that an older
    /// meek can finish a song of this one too.
    pub loudness: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sits: Option<f64>,
    /// None too if that was read before meek looked where the music moves.
    #[serde(default, deserialize_with = "moving")]
    pub music: Option<Music>,
    /// What is wrong with the two files, if anything. An older meek kept nothing about it, and that is not to say that they are fine.
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "looked")]
    pub wrong: Option<Option<Wrong>>,
    /// Somebody has said that they go on with these two all the same.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub anyway: bool,
}

impl Meta {
    /// What is wrong with the two files, unless somebody has said that they go on with them.
    pub fn doubted(&self) -> Option<Wrong> {
        self.wrong.flatten().filter(|_| !self.anyway)
    }
}

/// What is written down as nothing was looked for, and what isn't there wasn't.
fn looked<'de, D: Deserializer<'de>>(from: D) -> Result<Option<Option<Wrong>>, D::Error> {
    Option::deserialize(from).map(Some)
}

fn moving<'de, D: Deserializer<'de>>(from: D) -> Result<Option<Music>, D::Error> {
    let music = Option::<Value>::deserialize(from)?.filter(|music| music.get("moves").is_some());
    Ok(music.and_then(|music| serde_json::from_value(music).ok()))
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
    /// The `stamp` of the off-vocal it was held against. An older meek's check has none until it is kept as a take.
    pub inst: Option<u64>,
    /// What its file told before it was moved. Nobody looked for an older meek's check.
    #[serde(default)]
    pub found: Found,
    /// What it says about EQs to the checks after it. An older meek's has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mixed: Option<Mixed>,
}

/// A moment of an envelope is another one if it is further off than this, in dB. An envelope is kept to a tenth.
const ANOTHER: f32 = 0.15;
/// So many moments may be others in the same take, half a second in all: a voice that is cut off is faded after it is measured.
const FADED: usize = ENVELOPE_FPS / 2;

impl Check {
    /// Whether `k` is the loudness of the voice that was checked, frame by frame.
    pub fn is_of(&self, k: &[f32]) -> bool {
        self.is_like(k, |_| true)
    }

    /// The same for the numbers of it, in which its pauses are silent, see `take::Pauses`. Its picture still has what lies in them.
    pub fn is_in(&self, rig: &Rig) -> bool {
        self.is_like(&rig.play(&Chain::usual()).track.k, |frames| !frames.contains(&0.0))
    }

    fn is_like(&self, k: &[f32], counts: impl Fn(&[f32]) -> bool) -> bool {
        let heard = envelope(k);
        let both = heard.iter().zip(&self.envelope).zip(k.chunks(FPS as usize / ENVELOPE_FPS));
        let others = both.filter(|((a, b), frames)| counts(frames) && (*a - *b).abs() > ANOTHER);
        heard.len() == self.envelope.len() && others.count() <= FADED
    }

    /// meek's own EQ, if this vocal was rendered with meek's settings.
    pub fn has(&self) -> Option<&[Band]> {
        self.mixed.as_ref()?.has.as_deref()
    }

    /// Whether it can be set beside others: not if it was made over other lines of the original, or against another off-vocal.
    /// That happens when other files are measured under the same name.
    pub fn is_beside(&self, original: &Profile, inst: &Track) -> bool {
        let mut both = self.profile.phrases.iter().zip(&original.phrases);
        self.inst.is_none_or(|made_with| made_with == stamp(&inst.k))
            && self.profile.phrases.len() == original.phrases.len()
            && both.all(|(a, b)| (a[0] - b[0]).abs() < 0.01)
    }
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
    aside(path, |tmp| {
        let out = fill(tmp)?;
        sync(tmp).and_then(|()| fs::rename(tmp, path)).map_err(|e| cant_save(path, e))?;
        Ok(out)
    })
}

/// Fills a temporary file beside the first of `names`, then gives it the first name that is free, and says which. Nothing is ever
/// written over, and until the file is whole there is none with that name.
pub fn add(
    names: impl IntoIterator<Item = PathBuf>,
    fill: impl FnOnce(&Path, &Path) -> Result<(), String>,
) -> Result<Option<PathBuf>, String> {
    let mut names = names.into_iter().peekable();
    let Some(first) = names.peek().cloned() else {
        return Ok(None);
    };
    aside(&first, |tmp| {
        fill(&first, tmp)?;
        sync(tmp).map_err(|e| cant_save(&first, e))?;
        for path in names {
            match named(tmp, &path) {
                Ok(()) => return Ok(Some(path)),
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
                Err(e) => return Err(cant_save(&path, e)),
            }
        }
        Ok(None)
    })
}

/// Gives a file a second name, which fails if there is one like it. Some disks, such as a USB stick's, know no second names: there
/// the name is claimed with an empty file first.
fn named(tmp: &Path, path: &Path) -> std::io::Result<()> {
    match fs::hard_link(tmp, path) {
        Err(e) if e.kind() != ErrorKind::AlreadyExists => {
            fs::OpenOptions::new().write(true).create_new(true).open(path)?;
            fs::rename(tmp, path).inspect_err(|_| drop(fs::remove_file(path)))
        }
        done => done,
    }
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

/// A file meek makes for the page: `voice.wav` (the original's voice alone), `vocal.wav` (yours, in time with
/// the song), `rig.bin` (what trying settings on yours needs) and `notes.bin` (the notes the original sings).
pub fn song_file(name: &str, file: &str) -> Result<PathBuf, String> {
    Ok(song_dir(name)?.join(file))
}

/// What the person calls the files of a song, by the names that meek keeps them under. It lies beside them, and is only ever shown.
fn names(name: &str) -> Result<(PathBuf, Map<String, Value>), String> {
    let path = song_file(name, "files")?.join("names.json");
    let all = fs::read(&path).ok().and_then(|text| serde_json::from_slice(&text).ok());
    Ok((path, all.unwrap_or_default()))
}

/// Notes what a file that has just come is called, and forgets those that are gone.
pub fn call(name: &str, kept: &Path, own: &str) -> Result<(), String> {
    let (path, mut all) = names(name)?;
    all.retain(|file, _| path.with_file_name(file).is_file());
    if let Some(file) = kept.file_name().and_then(|file| file.to_str()) {
        all.insert(file.into(), own.into());
    }
    write(&path, Value::from(all).to_string())
}

/// What the person calls the file that a song was measured from. Of one that an older meek took in, nobody knows.
pub fn called(name: &str, path: &str) -> Option<String> {
    let kept = Path::new(path).file_name()?.to_str()?;
    let folder = |path: &Path| fs::canonicalize(path.parent()?).ok();
    let (list, all) = names(name).ok()?;
    // A file that the command was given stays where it is, under its own name.
    if folder(Path::new(path)) != folder(&list) {
        return Some(kept.into());
    }
    all.get(kept)?.as_str().map(String::from)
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

/// Tells one off-vocal from another by its loudness. The sum is FNV-1a, written out here because it is saved, and Rust's
/// own may change from one version to the next.
pub fn stamp(k: &[f32]) -> u64 {
    let bytes = k.iter().flat_map(|x| x.to_le_bytes());
    bytes.fold(0xcbf2_9ce4_8422_2325, |sum, b| (sum ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3))
}

/// No more files than this are read to find the takes that can be shown.
const READ: usize = 48;

/// A render is held against this many checks before it to find meek's own EQ in it.
const BEFORE: usize = 12;

/// The last check is looked for in this many takes. Two checks at the same moment can leave it in one before the newest.
const NEWEST: usize = 4;

/// The numbers of the checks kept whole in `takes/`, in order. A folder that can't be read is not an empty one.
fn numbered(takes: &Path) -> Result<Vec<u32>, String> {
    let cant = |e| format!("can't read {}: {e}", takes.display());
    let entries = match fs::read_dir(takes) {
        Ok(entries) => entries.collect::<Result<Vec<_>, _>>().map_err(cant)?,
        Err(e) if e.kind() == ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(cant(e)),
    };
    let mut all: Vec<u32> = entries
        .iter()
        .filter_map(|e| e.file_name().to_str()?.strip_suffix(".json")?.parse().ok())
        .collect();
    all.sort_unstable();
    Ok(all)
}

/// The takes with these numbers, the newest first. One that can't be read is left out.
fn kept(takes: PathBuf, all: Vec<u32>) -> impl Iterator<Item = (u32, Check)> {
    all.into_iter().rev().take(READ).filter_map(move |n| {
        let text = fs::read(takes.join(format!("{n}.json"))).ok()?;
        Some((n, serde_json::from_slice(&text).ok()?))
    })
}

/// The last check, if it is in none of the newest takes: a meek that kept no takes made it, or its take can't be read.
/// Renaming a song writes `check.json` anew, so the bytes of the two can differ.
fn loose(dir: &Path, newest: &[(u32, Check)]) -> Option<Check> {
    let text = fs::read(dir.join("check.json")).ok()?;
    let last: Check = serde_json::from_slice(&text).ok()?;
    let is_last = |take: &Check| take.time == last.time && take.envelope == last.envelope;
    (!newest.iter().any(|(_, take)| is_last(take))).then_some(last)
}

/// The checks of a song, the newest first, each with its number. A last check that no take holds comes first, with the
/// number it will be kept under.
pub fn takes(name: &str) -> impl Iterator<Item = (u32, Check)> {
    let found = song_dir(name).and_then(|dir| Ok((numbered(&dir.join("takes"))?, dir)));
    found.into_iter().flat_map(|(all, dir)| {
        let next = all.last().map_or(1, |n| n.saturating_add(1));
        let mut kept = kept(dir.join("takes"), all);
        let newest: Vec<_> = kept.by_ref().take(NEWEST).collect();
        let loose = loose(&dir, &newest).map(|check| (next, check));
        loose.into_iter().chain(newest).chain(kept)
    })
}

/// The voices of a song's last checks and what each says about EQs, for a new check to be held against.
pub fn before(name: &str, original: &Profile, inst: &Track) -> Vec<(Profile, Mixed)> {
    let beside = takes(name).filter(|(_, check)| check.is_beside(original, inst));
    beside
        .filter_map(|(_, check)| Some((check.profile, check.mixed?)))
        .take(BEFORE)
        .collect()
}

/// The file of the next take, still empty. Another meek may be adding one at the same moment, so this claims the number, and a
/// take that is there is never written over.
fn next_take(dir: &Path) -> Result<PathBuf, String> {
    let takes = dir.join("takes");
    fs::create_dir_all(&takes).map_err(|e| cant_save(&takes, e))?;
    let file = |n: u32| takes.join(format!("{n}.json"));
    let after = |n: u32| {
        n.checked_add(1)
            .ok_or_else(|| format!("can't keep this check: no number comes after {}", file(n).display()))
    };
    let mut n = after(numbered(&takes)?.last().copied().unwrap_or(0))?;
    loop {
        let path = file(n);
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(_) => return Ok(path),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => n = after(n)?,
            Err(e) => return Err(cant_save(&path, e)),
        }
    }
}

/// Makes a take of the last check if there is none, before something replaces or removes it. An older meek didn't say
/// which off-vocal it had, but that one is still here: measuring another removes the last check.
fn keep_last(dir: &Path) -> Result<(), String> {
    let takes = dir.join("takes");
    let all = numbered(&takes)?;
    let newest: Vec<_> = kept(takes, all).take(NEWEST).collect();
    if let Some(mut last) = loose(dir, &newest) {
        last.inst = last.inst.or_else(|| stamp_here(dir));
        let text = serde_json::to_string(&last).map_err(io)?;
        let take = next_take(dir)?;
        write(&take, text).inspect_err(|_| drop(fs::remove_file(&take)))?;
    }
    Ok(())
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
    keep_last(&dir)?;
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
            unfinished(&dir);
            Ok(())
        })
    })
}

/// Another meek may be writing a file that is younger than this.
const LEFT_BEHIND: Duration = Duration::from_secs(600);

/// A finished song, and what is said about it.
pub const FINISHED: [&str; 2] = ["finished.wav", "finished.json"];

/// Throws away what a meek left behind that was ended in the middle of its work: a sound is as large as a song, and nobody would ever
/// look for it. A take that got a number and no words is of no use either.
fn tidy(dir: &Path) {
    for (folder, is_takes) in [(dir.to_path_buf(), false), (dir.join("takes"), true)] {
        for file in fs::read_dir(folder).into_iter().flatten().flatten() {
            let Ok(about) = file.metadata() else { continue };
            let written = about.modified().ok().and_then(|at| at.elapsed().ok());
            let is_left = file.file_name().to_string_lossy().starts_with(".tmp-") || (is_takes && about.len() == 0);
            if is_left && written.is_some_and(|ago| ago > LEFT_BEHIND) {
                let _ = fs::remove_file(file.path());
            }
        }
    }
}

/// A take that became a song. Its place among them is the number a person knows it by, so one that was refused or replaced has none.
/// `saved` is the song of it that was handed out last.
#[derive(Serialize, Deserialize)]
pub struct Made {
    pub take: String,
    #[serde(default)]
    pub saved: Option<String>,
}

const MADE: &str = "made.json";

/// The takes of a song that became one, in that order. It is written whole, so one that can't be read is one nobody has written.
pub fn made(name: &str) -> Vec<Made> {
    song_dir(name).map_or_else(|_| Vec::new(), |dir| made_in(&dir))
}

/// What is written down, and the take of the finished song there is: an older meek, or one that was ended right after it made that
/// song, has not written that one down.
fn made_in(dir: &Path) -> Vec<Made> {
    let mut made = written(dir);
    if let Some([take, _]) = now_finished(dir).filter(|[take, _]| made.iter().all(|one| one.take != *take)) {
        made.push(Made { take, saved: None });
    }
    made
}

fn written(dir: &Path) -> Vec<Made> {
    let text = fs::read(dir.join(MADE)).unwrap_or_default();
    serde_json::from_slice(&text).unwrap_or_default()
}

/// The take and the id of the finished song there is.
fn now_finished(dir: &Path) -> Option<[String; 2]> {
    let words: Value = serde_json::from_slice(&fs::read(dir.join(FINISHED[1])).ok()?).ok()?;
    Some([words["take"].as_str()?.into(), words["id"].as_str()?.into()])
}

/// The number of a take, or the one it gets once it is a song.
pub fn number(made: &[Made], take: &str) -> usize {
    1 + made.iter().position(|one| one.take == take).unwrap_or(made.len())
}

/// Writes down the take of the finished song, which has its number for good then. That is asked for once there is one, and again before
/// it goes.
fn count(dir: &Path) {
    let made = made_in(dir);
    if made.len() > written(dir).len() {
        let _ = keep_made(dir, &made);
    }
}

fn keep_made(dir: &Path, made: &[Made]) -> Result<(), String> {
    write(&dir.join(MADE), serde_json::to_string(made).map_err(io)?)
}

/// Writes down that the page has handed out a song of this take. False if no song was made of it.
pub fn saved(name: &str, take: &str, id: &str) -> Result<bool, String> {
    let dir = song_dir(name)?;
    let mut made = made_in(&dir);
    let Some(one) = made.iter_mut().find(|one| one.take == take) else {
        return Ok(false);
    };
    // Another window may still hand out an older song of this take. The one there is now stays saved.
    let now = now_finished(&dir).map(|[_, id]| id);
    if one.saved.is_none() || one.saved != now {
        one.saved = Some(id.into());
    }
    keep_made(&dir, &made).map(|()| true)
}

/// Keeps a finished song in the place of the one before. The old words go right before the new sound comes, so that they are never
/// beside each other, wherever this stops. Without room for both, the one before stays. Ended between the two, there is none, and
/// `finish` makes it again.
pub fn save_finished(name: &str, about: &str, fill: impl FnOnce(&Path, &Path) -> Result<(), String>) -> Result<(), String> {
    let [sound, words] = FINISHED.map(|file| song_file(name, file));
    let (sound, words, dir) = (sound?, words?, song_dir(name)?);
    tidy(&dir);
    count(&dir);
    replace(&words, |tmp| {
        fs::write(tmp, about).map_err(|e| cant_save(&words, e))?;
        replace(&sound, |tmp| {
            fill(&sound, tmp)?;
            match fs::remove_file(&words) {
                Err(e) if e.kind() != ErrorKind::NotFound => Err(cant_save(&words, e)),
                _ => Ok(()),
            }
        })
    })?;
    count(&dir);
    Ok(())
}

/// A finished song goes with the take it was made from, which keeps its number.
fn unfinished(dir: &Path) {
    count(dir);
    for file in FINISHED.iter().rev() {
        let _ = fs::remove_file(dir.join(file));
    }
}

/// Writes down where a song's two files are now, each only if it is gone from where it was: that may be the song's own upload, which
/// the page throws away once nothing names it.
pub fn moved(name: &str, was: &Meta, full: &str, inst: &str) -> Result<(), String> {
    let mut gone = [("full", &was.full, full), ("inst", &was.inst, inst)]
        .into_iter()
        .filter(|(_, was, _)| !Path::new(was).is_file())
        .peekable();
    if gone.peek().is_none() {
        return Ok(());
    }
    note(name, |meta| gone.for_each(|(file, _, now)| meta[file] = now.into()))
}

/// Writes down what an older meek didn't know of a song's files.
pub fn completed(name: &str, now: &Meta) -> Result<(), String> {
    let now = serde_json::to_value(now).map_err(io)?;
    note(name, |meta| {
        ["loudness", "sits", "music", "wrong"]
            .iter()
            .for_each(|key| meta[*key] = now[*key].clone())
    })
}

/// Writes down that somebody goes on with a song's files, whatever meek thinks of them.
pub fn go_on(name: &str) -> Result<(), String> {
    note(name, |meta| meta["anyway"] = true.into())
}

/// Changes what is written down about a song's files, and leaves all the rest as it is.
fn note(name: &str, change: impl FnOnce(&mut Value)) -> Result<(), String> {
    let path = song_file(name, "reference.json")?;
    let broken = |e: serde_json::Error| damaged(name, "reference.json", e);
    let mut stored: Value = serde_json::from_slice(&fs::read(&path).map_err(io)?).map_err(broken)?;
    change(&mut stored["meta"]);
    write(&path, serde_json::to_string_pretty(&stored).map_err(io)?)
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

/// The `stamp` of the off-vocal the song has now, if it can be read.
fn stamp_here(dir: &Path) -> Option<u64> {
    let bytes = fs::read(dir.join("tracks.bin")).ok()?;
    let [k, ..] = layout(&mut Cursor::new(&bytes)).ok()?;
    Some(stamp(&floats(&bytes, k)))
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

/// The sound of a check, and the pack that settings are tried on. Both are of the same take as `check.json`.
const CHECKED: [&str; 2] = ["vocal.wav", "rig.bin"];

/// Keeps a check with its sound and its pack, which `fill` writes: it is told where they are to be, and where to write them. All of it
/// is written before any of it takes the place of the last check, so one that fails leaves that one whole. The words of the last check
/// go first then, and the new ones come last, so that they are never beside the sound of another take. Ended right between, the song
/// has no vocal until it is dropped again.
pub fn save_check(name: &str, check: &Check, fill: impl FnOnce([&Path; 2], [&Path; 2]) -> Result<(), String>) -> Result<(), String> {
    let dir = song_dir(name)?;
    let [sound, pack] = CHECKED.map(|file| dir.join(file));
    let last = dir.join("check.json");
    tidy(&dir);
    keep_last(&dir)?;
    let text = serde_json::to_string(check).map_err(io)?;
    // A take that was listened to once more stays the take it is.
    let again = takes(name).take(NEWEST).find(|(_, take)| take.time == check.time);
    let again = again.map(|(n, _)| dir.join("takes").join(format!("{n}.json")));
    aside(&sound, |sound_tmp| {
        aside(&pack, |pack_tmp| {
            aside(&last, |last_tmp| {
                fill([&sound, &pack], [sound_tmp, pack_tmp])?;
                fs::write(last_tmp, &text).map_err(|e| cant_save(&last, e))?;
                let all = [(sound_tmp, &sound), (pack_tmp, &pack), (last_tmp, &last)];
                all.iter().try_for_each(|(tmp, path)| sync(tmp).map_err(|e| cant_save(path, e)))?;
                // A folder that takes no more is found out while the last check is still whole.
                let take = again.clone().map_or_else(|| next_take(&dir), Ok)?;
                let gone = match fs::remove_file(&last) {
                    Err(e) if e.kind() != ErrorKind::NotFound => Err(cant_save(&last, e)),
                    _ => Ok(()),
                };
                let moved = gone.and_then(|()| {
                    all.iter()
                        .try_for_each(|(tmp, path)| fs::rename(tmp, path).map_err(|e| cant_save(path, e)))
                });
                // The person is told that this check failed, so it can't stand among the takes.
                moved.inspect_err(|_| drop(again.is_none().then(|| fs::remove_file(&take))))?;
                // Ended before this, the last check is in no take, and is made one before the next.
                write(&take, &text)
            })
        })
    })?;
    unfinished(&dir);
    if again.is_some() {
        return Ok(());
    }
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
