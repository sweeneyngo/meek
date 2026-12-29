use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use meek_core::compare::{House, Report, Status, analyse_with};
use meek_core::dsp::FPS;
use meek_core::features::{Profile, Track};
use meek_core::files::Wrong;
use meek_core::unheard::unheard;
use serde::Deserialize;
use serde_json::{Value, json};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

use crate::Parts;
use crate::apart::{Broke, Job};
use crate::care;
use crate::door::{self, Refused};
use crate::logo::{ORIGINAL, YOU};
use crate::store::{self, Check, ENVELOPE_FPS, FINISHED, Source};
use crate::tray;

include!(concat!(env!("OUT_DIR"), "/assets.rs"));

type Body = Box<dyn Read + Send>;

pub(crate) struct Reply {
    status: u16,
    kind: &'static str,
    body: Body,
    len: usize,
    content_range: Option<String>,
}

pub(crate) type Answer = Result<Reply, (u16, String)>;

fn bytes(status: u16, kind: &'static str, data: Vec<u8>) -> Reply {
    Reply {
        status,
        kind,
        len: data.len(),
        body: Box::new(std::io::Cursor::new(data)),
        content_range: None,
    }
}

pub(crate) fn json_reply(status: u16, v: &Value) -> Reply {
    bytes(status, "application/json", v.to_string().into_bytes())
}

pub(crate) fn ok_json(v: &Value) -> Answer {
    Ok(json_reply(200, v))
}

pub(crate) fn bad(status: u16) -> impl Fn(String) -> (u16, String) {
    move |e| (status, e)
}

fn kind_of(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or_default().to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript",
        "css" => "text/css",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "json" => "application/json",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        "m4a" | "aac" => "audio/mp4",
        _ => "application/octet-stream",
    }
}

fn decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' => {
                out.push(u8::from_str_radix(s.get(i + 1..i + 3)?, 16).ok()?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

pub fn song_name(s: &str) -> Result<String, (u16, String)> {
    let dir = store::song_dir(s).map_err(bad(400))?;
    // A nested name of an older version has no folder of its own to be found under.
    let found = (dir.file_name() == Path::new(s).file_name()).then(|| store::there(s)).flatten();
    Ok(found.unwrap_or_else(|| s.to_string()))
}

fn files_dir(name: &str) -> Result<PathBuf, String> {
    Ok(store::song_dir(name)?.join("files"))
}

/// Every upload for `role`, numbered in the order they arrived: `role.N.ext`, or `role.ext` from older versions.
fn uploads(name: &str, role: &str) -> Vec<(u64, PathBuf)> {
    let Ok(entries) = files_dir(name).and_then(|d| fs::read_dir(d).map_err(|e| e.to_string())) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|e| {
            let file = e.file_name().into_string().ok()?;
            let n = match file.split('.').collect::<Vec<_>>().as_slice() {
                [r, _] if *r == role => 0,
                [r, n, _] if *r == role => n.parse().ok()?,
                _ => return None,
            };
            Some((n, e.path()))
        })
        .collect()
}

fn newest(name: &str, role: &str) -> Option<PathBuf> {
    uploads(name, role).into_iter().max().map(|(_, p)| p)
}

fn same_file(a: &Path, b: &str) -> bool {
    fs::canonicalize(a).is_ok_and(|a| fs::canonicalize(b).is_ok_and(|b| a == b))
}

/// The files that the saved original and the saved check were measured from. Uploads never touch them.
/// `None` when a damaged file means there's no telling which those are.
fn in_use(name: &str) -> Option<Vec<String>> {
    let mut files = Vec::new();
    if store::song_dir(name).ok()?.join("reference.json").exists() {
        let meta = store::load_stored(name).ok()?.meta;
        files.extend([Some(meta.full), Some(meta.inst), meta.stem].into_iter().flatten());
    }
    files.extend(store::load_check(name).ok()?.map(|c| c.input));
    Some(files)
}

/// Removes the uploads for `role` that nothing was measured from, except `keep`.
pub(crate) fn tidy(name: &str, role: &str, keep: Option<&Path>) -> Result<(), (u16, String)> {
    let Some(used) = in_use(name) else { return Ok(()) };
    for (_, path) in uploads(name, role) {
        if Some(path.as_path()) != keep && !used.iter().any(|u| same_file(&path, u)) {
            fs::remove_file(path).map_err(|e| (500, e.to_string()))?;
        }
    }
    Ok(())
}

/// A file meek made for the page.
fn made(name: &str, file: &str) -> Result<PathBuf, (u16, String)> {
    store::song_file(name, file).map_err(bad(400))
}

fn exists(path: &str) -> bool {
    Path::new(path).is_file()
}

/// How many of the twelve readings are off, counted as the page does (`readings.ts`), so that the list of songs has the number that
/// stands over the open one.
pub(crate) fn off_in(rep: &Report) -> usize {
    let status = |key: &str| rep.dynamics.iter().chain(&rep.space).find(|r| r.key == key).map(|r| r.status);
    let is_off = |key: &&str| status(key) == Some(Status::Fix);
    let alone = [
        "presence_p10",
        "sib_peak",
        "micro",
        "tail_early",
        "tail_rt60",
        "tail_width",
        "width",
        "level",
    ];
    let tail = ["tail_highs", "tail_lows"].iter().any(is_off);
    let tone = rep.tone.fit.as_ref().is_some_and(|fit| !fit.bands.is_empty());
    let sticks = !rep.rides.is_empty() || rep.sections.iter().any(|s| s.status == Status::Fix);
    let swing = sticks && status("spread").is_some_and(|spread| spread != Status::Unknown);
    let rest = [tail, tone, swing, rep.delay.status == Status::Fix];
    alone.iter().filter(|key| is_off(key)).count() + rest.iter().filter(|is| **is).count()
}

/// The report on a check, or what is damaged. Saved numbers that don't fit together can panic the analysis, and
/// the original held against itself tells whose numbers those are.
fn report(name: &str, original: &Profile, check: &Check, house: Option<&House>, n: usize) -> Result<Report, Value> {
    let held = |yours: &Profile, has, lag_ms, corr| std::panic::catch_unwind(|| analyse_with(original, yours, has, house, n, lag_ms, corr));
    held(&check.profile, check.has(), check.lag_ms, check.corr).map_err(|_| {
        if held(original, None, 0.0, 1.0).is_ok() {
            let why = format!("'{name}' has a damaged last check: its saved numbers don't fit together. Check your mix again.");
            damaged("check", why)
        } else {
            damaged("song", misshapen(name))
        }
    })
}

/// This many of a song's last checks are held against its original for the page.
const TAKES: usize = 12;

/// The last checks, oldest first, to see whether each came closer.
fn takes(name: &str, original: &Profile, inst: &Track, house: Option<&House>, n: usize) -> Vec<Value> {
    let mut last: Vec<Value> = store::takes(name)
        .filter(|(_, check)| check.is_beside(original, inst))
        .filter_map(|(no, check)| {
            let report = report(name, original, &check, house, n).ok()?;
            Some(json!({ "n": no, "time": check.time, "report": report }))
        })
        .take(TAKES)
        .collect();
    last.reverse();
    last
}

pub(crate) fn misshapen(name: &str) -> String {
    format!("'{name}' is damaged: its saved numbers don't fit together. Measure the original again to replace it.")
}

/// The answer for a song that can't be used until it is added again.
fn broken_song(why: String) -> Reply {
    json_reply(422, &json!({ "damaged": damaged("song", why.clone()), "error": why }))
}

/// What can't be read, so that the page can say what to drop again: the whole `song`, or only its last `check`.
fn damaged(what: &str, why: String) -> Value {
    json!({ "what": what, "why": why })
}

/// The last check of a song, or what is wrong with it. A damaged one is not the same as none.
fn last_check(name: &str) -> (Option<Check>, Option<Value>) {
    match store::load_check(name) {
        Ok(check) => (check, None),
        Err(why) => (None, Some(damaged("check", why))),
    }
}

/// What this original keeps from meek, in a few words and in full. Saved numbers that don't fit together can panic here
/// too, and such a song says that it is damaged instead.
fn unheard_in(original: &Profile) -> Option<Value> {
    let found = std::panic::catch_unwind(|| unheard(original)).ok().flatten()?;
    Some(json!({ "short": found.short(), "full": found.full() }))
}

fn songs() -> Answer {
    let (house, n) = store::house();
    let mut list = Vec::new();
    for (name, stored) in store::all_songs() {
        let (stored, check, mut wrong) = match stored {
            Ok(stored) => {
                let (check, wrong) = last_check(&name);
                (Some(stored), check, wrong)
            }
            Err(why) => (None, None, Some(damaged("song", why))),
        };
        let doubt = stored.as_ref().and_then(|stored| door::doubt_of_song(&stored.meta));
        let prof = stored.map(|stored| stored.profile);
        let rep = prof
            .as_ref()
            .zip(check.as_ref())
            .and_then(|(p, c)| report(&name, p, c, house.as_ref(), n).map_err(|why| wrong = Some(why)).ok());
        let (finished, saved) = door::listed(&name, check.as_ref());
        // Of a finished song it is those that are still off in it.
        let off = finished["off"].as_u64().map(|off| off as usize).or(rep.as_ref().map(off_in));
        list.push(json!({
            "name": name,
            "unheard": prof.as_ref().and_then(unheard_in),
            "phrases": prof.map_or(0, |p| p.phrases.len()),
            "checked": check.as_ref().map(|c| c.time.clone()),
            "level": rep.as_ref().map(|r| r.level),
            "fixes": off,
            "source": check.as_ref().map(|c| c.source),
            "finished": finished,
            "saved": saved,
            "damaged": wrong,
            "wrong": doubt,
        }));
    }
    let deleted: Vec<Value> = care::deleted()
        .iter()
        .map(|one| json!({ "name": one.name, "days": one.days_left, "at": one.at }))
        .collect();
    ok_json(&json!({ "songs": list, "house": n, "deleted": deleted, "folder": shown_path(&care::folder()) }))
}

/// A path as a person writes it, with `~` for their own folder.
fn shown_path(path: &Path) -> String {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let within = home.as_deref().and_then(|home| path.strip_prefix(home).ok());
    within.map_or_else(|| path.display().to_string(), |rest| format!("~/{}", rest.display()))
}

/// A song that was never measured is missing (404); one whose files are damaged can't be used (422).
pub(crate) fn reference_of(name: &str) -> Result<(store::Stored, Track, Vec<f32>), (u16, String)> {
    store::load_reference(name).map_err(|e| {
        let measured = store::song_dir(name).is_ok_and(|d| d.join("reference.json").exists());
        (if measured { 422 } else { 404 }, e)
    })
}

pub(crate) fn detail(name: &str) -> Answer {
    let (stored, inst, ref_k) = match reference_of(name) {
        Ok(reference) => reference,
        Err((422, why)) => return Ok(broken_song(why)),
        Err(e) => return Err(e),
    };
    let (mut check, mut wrong) = last_check(name);
    let (house, n) = store::house();
    let report = check.as_ref().and_then(|c| {
        report(name, &stored.profile, c, house.as_ref(), n)
            .map_err(|why| wrong = Some(why))
            .ok()
    });
    if report.is_none() {
        check = None;
    }
    let meta = &stored.meta;
    let there = |file: &str| made(name, file).is_ok_and(|p| p.is_file());
    let own = |is_there: bool| json!({ "available": is_there, "offset": 0.0 });
    // Without a check beside them, they were left by one that was ended while it saved them.
    let taken = |file: &str| there("check.json") && there(file);
    ok_json(&json!({
        "name": name,
        "duration": inst.k.len() as f64 / FPS,
        "tempo": stored.profile.tempo,
        "sections": stored.profile.sections,
        "phrases": stored.profile.phrases,
        "envelope": {
            "fps": ENVELOPE_FPS,
            "orig": store::envelope(&ref_k),
            "yours": check.as_ref().map(|c| &c.envelope),
            "inst": store::envelope(&inst.k),
        },
        // What the person calls the files it is made from.
        "files": {
            "original": store::called(name, &meta.full),
            "inst": store::called(name, &meta.inst),
            "vocal": check.as_ref().and_then(|c| store::called(name, &c.input)),
        },
        "audio": {
            "original": { "available": exists(&meta.full), "offset": -meta.lag_ms / 1000.0 },
            "inst": { "available": exists(&meta.inst), "offset": 0.0 },
            "vocal": own(taken("vocal.wav")),
            "voice": own(there("voice.wav")),
        },
        "rig": taken("rig.bin"),
        "check": check.as_ref().map(|c| json!({
            "time": c.time, "input": c.input, "source": c.source, "lag_ms": c.lag_ms, "corr": c.corr,
            // Not so for a whole mix, or for a take from an older meek. The first `finish` of that one listens to it once more, and
            // then the page needs it anew.
            "looked": c.found.looked,
            "wrong": door::doubt_of_take(&c.found),
        })),
        "report": report,
        "finished": check.as_ref().and_then(|c| door::finished(name, c)),
        // How much louder the off-vocal is in the original than in its own file, in dB, spread evenly over the song. One number
        // for all of it so far, the one under the voice, and none for a song from before anybody measured that.
        "music": crate::finish::stands(&stored.meta).ok().map(|(music, _)| [music.sung]),
        // The takes that became a song, by the time of their check. Their place in here is their number.
        "numbered": store::made(name).into_iter().map(|one| one.take).collect::<Vec<_>>(),
        "takes": takes(name, &stored.profile, &inst, house.as_ref(), n),
        "history": store::history(name).map_err(bad(500))?,
        "damaged": wrong,
        // Not for a song that an older meek measured, until it is finished once.
        "wrong": door::doubt_of_song(meta),
        // Still so for whoever goes on with them, and can still be put right.
        "swapped": meta.wrong.flatten() == Some(Wrong::Swapped),
        "unheard": unheard_in(&stored.profile),
    }))
}

static WORK: Mutex<()> = Mutex::new(());

// The lock guards no data, so one left behind by a crash is as good as new.
pub(crate) fn work() -> MutexGuard<'static, ()> {
    WORK.lock().unwrap_or_else(PoisonError::into_inner)
}

enum Span {
    Whole,
    Part(u64, u64),
    PastTheEnd,
}

/// The bytes a `Range` header asks for. Anything that isn't one well-formed range gets the whole file.
fn span(range: Option<&str>, total: u64) -> Span {
    let Some((a, b)) = range.and_then(|r| r.strip_prefix("bytes=")).and_then(|r| r.split_once('-')) else {
        return Span::Whole;
    };
    let last = total.saturating_sub(1);
    if a.is_empty() {
        return match b.parse::<u64>() {
            Ok(n) if n == 0 || total == 0 => Span::PastTheEnd,
            Ok(n) => Span::Part(total.saturating_sub(n), last),
            Err(_) => Span::Whole,
        };
    }
    let Ok(start) = a.parse::<u64>() else { return Span::Whole };
    let end = match b.parse::<u64>() {
        Ok(end) if start <= end => end,
        Err(_) if b.is_empty() => last,
        _ => return Span::Whole,
    };
    if start >= total {
        Span::PastTheEnd
    } else {
        Span::Part(start, end.min(last))
    }
}

fn audio(name: &str, which: &str, range: Option<&str>) -> Answer {
    let path = match which {
        "original" | "inst" => {
            let (stored, _, _) = reference_of(name)?;
            PathBuf::from(if which == "original" { stored.meta.full } else { stored.meta.inst })
        }
        "vocal" | "voice" => made(name, &format!("{which}.wav"))?,
        _ => return Err((404, format!("no audio called '{which}'"))),
    };
    file(&path, range)
}

fn file(path: &Path, range: Option<&str>) -> Answer {
    let mut file = File::open(path).map_err(|e| (404, format!("{}: {e}", path.display())))?;
    let total = file.metadata().map_err(|e| (500, e.to_string()))?.len();
    let kind = kind_of(&path.display().to_string());
    match span(range, total) {
        Span::Part(start, end) => {
            file.seek(SeekFrom::Start(start)).map_err(|e| (500, e.to_string()))?;
            Ok(Reply {
                status: 206,
                kind,
                len: (end - start + 1) as usize,
                body: Box::new(file.take(end - start + 1)),
                content_range: Some(format!("bytes {start}-{end}/{total}")),
            })
        }
        Span::PastTheEnd => Ok(Reply {
            content_range: Some(format!("bytes */{total}")),
            ..bytes(416, kind, Vec::new())
        }),
        Span::Whole => Ok(Reply {
            status: 200,
            kind,
            len: total as usize,
            body: Box::new(file),
            content_range: None,
        }),
    }
}

const ROLES: [&str; 4] = ["full", "inst", "stem", "yours"];

fn upload(name: &str, role: &str, query: &str, length: Option<usize>, body: &mut dyn Read) -> Answer {
    if !ROLES.contains(&role) {
        return Err((404, format!("can't upload a '{role}' file")));
    }
    let ext = query
        .split('&')
        .find_map(|kv| kv.strip_prefix("ext="))
        .map(str::to_ascii_lowercase)
        .filter(|e| (1..=5).contains(&e.len()) && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .ok_or((400, "pass ?ext= with the file's extension".to_string()))?;
    let _guard = work();
    // A vocal is for a song there is. One for a song that was deleted would leave a folder in its way.
    if role == "yours" && !store::song_dir(name).map_err(bad(400))?.join("reference.json").exists() {
        return Err((404, format!("there is no song called '{name}'")));
    }
    let dir = files_dir(name).map_err(bad(400))?;
    fs::create_dir_all(&dir).map_err(|e| (500, e.to_string()))?;
    let path = dir.join(next_name(name, role, &ext));
    let size = receive(&path, length, u64::MAX, body)?;
    tidy(name, role, Some(&path))?;
    // An older page doesn't say what the file is called.
    if let Some(own) = own_name(query) {
        store::call(name, &path, &own).map_err(bad(500))?;
    }
    ok_json(&json!({ "role": role, "bytes": size }))
}

/// What the person calls the file that comes, only ever to be shown.
pub(crate) fn own_name(query: &str) -> Option<String> {
    let name = query.split('&').find_map(|kv| kv.strip_prefix("name=")).and_then(decode)?;
    Some(name.chars().filter(|c| !c.is_control()).take(200).collect())
}

/// What the next upload for `role` is called.
pub(crate) fn next_name(name: &str, role: &str, ext: &str) -> String {
    let n = uploads(name, role).into_iter().map(|(n, _)| n).max().map_or(1, |n| n + 1);
    format!("{role}.{n}.{ext}")
}

/// Writes what is sent into `path`, all of it or nothing, and no more than `most` bytes. Gives its size.
pub(crate) fn receive(path: &Path, length: Option<usize>, most: u64, body: &mut dyn Read) -> Result<u64, (u16, String)> {
    let too_large = format!("this file is larger than {} MB. is it a song?", most >> 20);
    if length.is_some_and(|length| length as u64 > most) {
        return Err((413, too_large));
    }
    let mut status = 500;
    store::replace(path, |tmp| {
        let size = File::create(tmp)
            .and_then(|mut file| std::io::copy(&mut body.take(most.saturating_add(1)), &mut file))
            .map_err(|e| format!("the upload failed: {e}"))?;
        match length {
            _ if size > most => {
                status = 413;
                Err(too_large)
            }
            Some(length) if length as u64 != size => {
                status = 400;
                Err(format!("The upload broke off after {size} of {length} bytes. Drop the file again."))
            }
            _ => Ok(size),
        }
    })
    .map_err(|e| (status, e))
}

#[derive(Deserialize)]
struct ReferenceBody {
    sections: Option<String>,
    /// Which files have just come. The song keeps its others, and its vocal. Without this, all of them are new.
    sent: Option<Vec<String>>,
    /// Its two files are the wrong way round.
    #[serde(default)]
    swap: bool,
}

#[derive(Deserialize)]
struct NameBody {
    to: String,
}

#[derive(Deserialize)]
struct RestoreBody {
    at: Option<u64>,
}

#[derive(Deserialize)]
struct PartsBody {
    sections: String,
}

#[derive(Deserialize)]
struct SavedBody {
    take: String,
    id: String,
}

#[derive(Deserialize)]
struct CheckBody {
    source: Source,
}

pub(crate) fn read_json<T: for<'de> Deserialize<'de>>(body: &mut dyn Read) -> Result<T, (u16, String)> {
    let mut text = String::new();
    body.take(1 << 16).read_to_string(&mut text).map_err(|e| (400, e.to_string()))?;
    serde_json::from_str(&text).map_err(|e| (400, e.to_string()))
}

pub(crate) fn path_of(name: &str, role: &str) -> Result<String, (u16, String)> {
    newest(name, role)
        .map(|p| p.display().to_string())
        .ok_or((400, format!("upload the {role} file first")))
}

/// Says what the page calls an upload where an error has the name it is kept under, and which upload that is,
/// so that the page can say it where the file was dropped.
fn in_words(name: &str) -> impl Fn(String) -> Reply {
    let words = ["The original song", "The off-vocal", "The original's voice", "Your render"];
    let kept = ROLES.map(|role| newest(name, role).and_then(|p| Some(p.file_name()?.to_string_lossy().into_owned())));
    move |e| {
        let known = kept.iter().zip(words).filter_map(|(file, word)| Some((file.as_ref()?, word)));
        let about = kept
            .iter()
            .zip(ROLES)
            .find(|(file, _)| file.as_ref().is_some_and(|f| e.contains(f.as_str())));
        // What is wrong with the two files together is said at the off-vocal, as when they can be measured.
        let both = [Wrong::Strangers, Wrong::Swapped, Wrong::Twins]
            .into_iter()
            .find(|wrong| e == wrong.text());
        let role = about.map(|(_, role)| role).or(both.map(|_| "inst"));
        let e = both.map_or(e, |wrong| format!("{}. {}", wrong.text(), door::look_for(wrong)));
        json_reply(
            422,
            &json!({ "error": known.fold(e, |e, (file, word)| e.replace(file, word)), "file": role }),
        )
    }
}

/// What an original is measured from.
struct Files {
    full: String,
    inst: String,
    stem: Option<String>,
}

/// The files that have just come for a song.
fn all_new(name: &str) -> Result<Files, (u16, String)> {
    let (full, inst) = (path_of(name, "full")?, path_of(name, "inst")?);
    // A stem belongs to the original it came with: a new original only takes one uploaded after it.
    let same_original = store::load_stored(name).is_ok_and(|s| same_file(Path::new(&full), &s.meta.full));
    let uploaded = |p: &Path| fs::metadata(p).and_then(|m| m.modified()).ok();
    let stem = newest(name, "stem")
        .filter(|s| same_original || uploaded(s) >= uploaded(Path::new(&full)))
        .map(|p| p.display().to_string());
    Ok(Files { full, inst, stem })
}

/// The song's own files, but for those in `sent`. An upload that nothing was measured from may still lie beside them. The singer's own
/// track goes with its original.
fn some_new(name: &str, meta: store::Meta, sent: &[String]) -> Result<Files, (u16, String)> {
    let own_stem = meta.stem.filter(|_| !sent.iter().any(|one| one == "full"));
    let new = |role: &str| sent.iter().any(|one| one == role).then(|| path_of(name, role)).transpose();
    let own = |path: String, what: &str| {
        let gone = || (422, door::gone(name, what, &path).why());
        exists(&path).then(|| path.clone()).ok_or_else(gone)
    };
    Ok(Files {
        full: new("full")?.map_or_else(|| own(meta.full, "the original of"), Ok)?,
        inst: new("inst")?.map_or_else(|| own(meta.inst, "the off-vocal of"), Ok)?,
        stem: new("stem")?.or(own_stem),
    })
}

fn run_reference(name: &str, body: &mut dyn Read) -> Answer {
    let req: ReferenceBody = read_json(body)?;
    let _guard = work();
    let mends = req.swap || req.sent.is_some();
    let files = if mends {
        let mut meta = store::load_stored(name).map_err(bad(422))?.meta;
        if req.swap {
            // Another window has put them right already, and once more would undo that.
            if meta.wrong.flatten() != Some(Wrong::Swapped) {
                return detail(name);
            }
            std::mem::swap(&mut meta.full, &mut meta.inst);
        }
        some_new(name, meta, &req.sent.unwrap_or_default())?
    } else {
        all_new(name)?
    };
    let vocal = mends.then(|| store::load_check(name).ok().flatten()).flatten();
    let marks = req.sections.filter(|s| !s.trim().is_empty());
    let job = Job::Reference {
        song: name.into(),
        full: files.full,
        inst: files.inst,
        stem: files.stem,
        parts: marks.map(Parts::Marked),
        laid: None,
    };
    match job.run().map_err(bad(500))? {
        Ok(Ok(_)) => {}
        Ok(Err(refused)) => return Ok(in_words(name)(refused.why())),
        Err(_) => return Err((500, "meek broke off while it listened to these files. try it again".into())),
    }
    for role in ["full", "inst", "stem"] {
        tidy(name, role, None)?;
    }
    if let Some(Check { input, source, .. }) = vocal.filter(|check| exists(&check.input)) {
        // One that can't be heard against the new files leaves the song without a vocal, and the page asks for it.
        let song = name.into();
        let _ = Job::Check { song, input, source }.run();
    }
    detail(name)
}

/// Goes on with a song's files, whatever meek thinks of them.
fn go_on(name: &str) -> Answer {
    let _guard = work();
    reference_of(name)?;
    store::go_on(name).map_err(bad(500))?;
    detail(name)
}

fn run_check(name: &str, body: &mut dyn Read) -> Answer {
    let req: CheckBody = read_json(body)?;
    let _guard = work();
    let input = path_of(name, "yours")?;
    let job = Job::Check {
        song: name.into(),
        input,
        source: req.source,
    };
    match job.run().map_err(bad(500))? {
        Ok(Ok(_)) => {}
        Ok(Err(refused)) => return Ok(in_words(name)(refused.why())),
        // Measuring your vocal reads the original's saved numbers, so ones that don't fit together panic here too.
        Err(Broke::Itself) => return Ok(broken_song(misshapen(name))),
        Err(Broke::Stopped) => return Err((500, "meek broke off while it listened to your vocal. try it again".into())),
    }
    tidy(name, "yours", None)?;
    detail(name)
}

/// The song that is being finished now.
static MAKING: Mutex<Option<String>> = Mutex::new(None);

fn making() -> MutexGuard<'static, Option<String>> {
    MAKING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Whoever opens a song while it is being finished gets it with that one, and not with the one before, which is gone a moment later.
fn opened(name: &str) -> Answer {
    let is_made = making().as_deref() == Some(name);
    if is_made {
        drop(work());
    }
    detail(name)
}

fn finish(name: &str, body: &mut dyn Read) -> Answer {
    let ask: door::Ask = read_json(body)?;
    let _guard = work();
    *making() = Some(name.into());
    let made = finish_now(name, ask);
    *making() = None;
    made
}

fn finish_now(name: &str, ask: door::Ask) -> Answer {
    match (Job::Finish { song: name.into(), ask }).run().map_err(bad(500))? {
        Ok(Ok(song)) => ok_json(&song),
        Ok(Err(Refused::Wrong { kind, why, says })) => Ok(json_reply(422, &json!({ "error": why, "kind": kind, "says": says }))),
        Ok(Err(Refused::Cant(status, why))) => Err((status, why)),
        Err(_) => Err((
            500,
            "meek broke off while it made this song. if it does so again, drop your vocal once more".into(),
        )),
    }
}

fn finished(name: &str, query: &str, range: Option<&str>) -> Answer {
    let id = query.split('&').find_map(|kv| kv.strip_prefix("id=")).unwrap_or_default();
    // Opened before it is asked for by its id: another song may take its place at any moment, and an open file stays what it was.
    let song = file(&made(name, FINISHED[0])?, range).ok().filter(|_| door::is_kept(name, id));
    song.ok_or_else(|| (404, "this finished song is no longer there. press finish once more".into()))
}

/// The page has handed out a finished song. Only the page knows that.
fn saved(name: &str, body: &mut dyn Read) -> Answer {
    let req: SavedBody = read_json(body)?;
    let _guard = work();
    if store::saved(name, &req.take, &req.id).map_err(bad(500))? {
        ok_json(&json!({ "name": name }))
    } else {
        Err((404, "no song was finished from this take".into()))
    }
}

// Each of these waits for a measurement that runs, which would otherwise write into a folder that has moved.
fn rename(name: &str, body: &mut dyn Read) -> Answer {
    let req: NameBody = read_json(body)?;
    let _guard = work();
    care::rename(name, &req.to)?;
    ok_json(&json!({ "name": req.to }))
}

fn set_parts(name: &str, body: &mut dyn Read) -> Answer {
    let req: PartsBody = read_json(body)?;
    let _guard = work();
    care::set_parts(name, &req.sections)?;
    detail(name)
}

fn delete(name: &str) -> Answer {
    let _guard = work();
    care::delete(name)?;
    ok_json(&json!({ "name": name }))
}

fn restore(name: &str, body: &mut dyn Read) -> Answer {
    let req: RestoreBody = read_json(body)?;
    let _guard = work();
    ok_json(&json!({ "name": care::restore(name, req.at)? }))
}

fn asset(path: &str) -> Answer {
    let want = path.trim_start_matches('/');
    let found = ASSETS
        .iter()
        .find(|(p, _)| *p == want)
        .or_else(|| ASSETS.iter().find(|(p, _)| *p == "index.html"));
    match found {
        Some((p, data)) => Ok(bytes(200, kind_of(p), data.to_vec())),
        None => Ok(bytes(
            200,
            "text/plain; charset=utf-8",
            b"The page isn't built into this binary. Run `cd ui && pnpm install && pnpm build`, then rebuild meek.".to_vec(),
        )),
    }
}

fn header<'r>(req: &'r Request, name: &'static str) -> Option<&'r str> {
    req.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str())
}

fn route(req: &mut Request, port: u16) -> Answer {
    let local = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    if !header(req, "Host").is_some_and(|h| local.iter().any(|l| l == h)) {
        return Err((403, "meek only answers on 127.0.0.1".into()));
    }
    let method = req.method().clone();
    if method != Method::Get && !header(req, "Origin").is_none_or(|o| local.iter().any(|l| o == format!("http://{l}"))) {
        return Err((403, "cross-site request refused".into()));
    }
    let url = req.url().to_string();
    let (path, query) = url.split_once('?').unwrap_or((&url, ""));
    let parts: Vec<String> = path
        .split('/')
        .filter(|s| !s.is_empty())
        .map(decode)
        .collect::<Option<_>>()
        .ok_or((400, "bad URL".to_string()))?;
    let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
    let range = header(req, "Range").map(str::to_string);
    match (&method, parts.as_slice()) {
        (Method::Get, ["api", "songs"]) => songs(),
        (Method::Get, ["api", "songs", name]) => opened(&song_name(name)?),
        (Method::Get, ["api", "songs", name, "audio", which]) => audio(&song_name(name)?, which, range.as_deref()),
        (Method::Get, ["api", "songs", name, "finished"]) => finished(&song_name(name)?, query, range.as_deref()),
        (Method::Get, ["api", "songs", name, "rig"]) => file(&made(&song_name(name)?, "rig.bin")?, None),
        (Method::Put, ["api", "songs", name, "files", role]) => {
            let length = req.body_length();
            upload(&song_name(name)?, role, query, length, req.as_reader())
        }
        (Method::Post, ["api", "songs", name, "reference"]) => run_reference(&song_name(name)?, req.as_reader()),
        (Method::Post, ["api", "songs", name, "anyway"]) => go_on(&song_name(name)?),
        (Method::Post, ["api", "songs", name, "check"]) => run_check(&song_name(name)?, req.as_reader()),
        (Method::Post, ["api", "songs", name, "finish"]) => finish(&song_name(name)?, req.as_reader()),
        (Method::Post, ["api", "songs", name, "saved"]) => saved(&song_name(name)?, req.as_reader()),
        (Method::Post, ["api", "songs", name, "name"]) => rename(&song_name(name)?, req.as_reader()),
        (Method::Post, ["api", "songs", name, "parts"]) => set_parts(&song_name(name)?, req.as_reader()),
        (Method::Delete, ["api", "songs", name]) => delete(&song_name(name)?),
        (Method::Post, ["api", "deleted", name, "restore"]) => restore(name, req.as_reader()),
        // It throws away what is old and hears what is new, so it is no `GET`.
        (Method::Post, ["api", "new", "look"]) => tray::shown(),
        (Method::Post, ["api", "new", "again"]) => tray::again(req.as_reader()),
        (Method::Put, ["api", "new", n]) => {
            let length = req.body_length();
            tray::put(n, query, length, req.as_reader())
        }
        (Method::Post, ["api", "new", n]) => tray::say(n, req.as_reader()),
        (Method::Delete, ["api", "new", n]) => tray::take_out(n),
        (Method::Delete, ["api", "new"]) => tray::clear(),
        (Method::Post, ["api", "new"]) => tray::make(req.as_reader()),
        (_, ["api", ..]) => Err((404, format!("no route for {method} {path}"))),
        (Method::Get, _) => asset(path),
        _ => Err((405, format!("{method} isn't allowed here"))),
    }
}

fn respond(mut req: Request, port: u16) {
    let reply = route(&mut req, port).unwrap_or_else(|(status, error)| json_reply(status, &json!({ "error": error })));
    let mut headers = vec![
        format!("Content-Type: {}", reply.kind),
        "Accept-Ranges: bytes".to_string(),
        // tiny_http has a thread for every open connection, and when several come at once, one can be left waiting
        // until another one closes. Browsers keep theirs for minutes, so each answer asks them not to. tiny_http
        // drops this header when it stands by itself, so it goes in behind another one.
        "Cache-Control: no-store\r\nConnection: close".to_string(),
    ];
    if let Some(range) = reply.content_range {
        headers.push(format!("Content-Range: {range}"));
    }
    let headers: Vec<Header> = headers.iter().filter_map(|h| h.parse().ok()).collect();
    let response = Response::new(StatusCode(reply.status), headers, reply.body, Some(reply.len), None);
    let _ = req.respond(response);
}

pub fn run(port: u16) -> Result<String, String> {
    let server = Server::http(("127.0.0.1", port)).map_err(|e| format!("can't listen on 127.0.0.1:{port}: {e}"))?;
    // Port 0 asks the system for one that is free.
    let port = server.server_addr().to_ip().map_or(port, |at| at.port());
    care::empty();
    tray::empty();
    anstream::println!("{YOU}:{YOU:#}{ORIGINAL}#{ORIGINAL:#} meek is open at http://127.0.0.1:{port}  (Ctrl-C to stop)");
    for req in server.incoming_requests() {
        std::thread::spawn(move || respond(req, port));
    }
    Ok(String::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_crash_while_holding_a_lock_does_not_block_the_next_request() {
        let crashed = std::thread::spawn(|| {
            let _guard = work();
            panic!("crash while measuring");
        })
        .join();
        assert!(crashed.is_err());
        drop(work());
    }
}
