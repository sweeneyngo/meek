//! The files of a new song while it has no name yet. Each is listened to as it lands, meek says what it takes it for, and then they
//! become a song and a take.

use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::panic::resume_unwind;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use meek_core::dsp::{Audio, SR};
use meek_core::features::{Track, track};
use meek_core::sort::{By, Heard, Is, Laid, MOST, Pair, Piece, Sorted, sort};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::Parts;
use crate::apart::{Broke, Job};
use crate::care;
use crate::serve::{
    self, Answer, bad, detail, json_reply, misshapen, next_name, ok_json, own_name, path_of, read_json, receive, tidy, work,
};
use crate::store::{self, Source};

/// No file may be larger than this, in bytes. Ten minutes of the largest kind of WAV are half of it.
const LARGEST: u64 = 1 << 30;
/// Nor longer, in seconds: a small file can hold hours, and all of it is taken into memory.
const LONGEST: usize = 15 * 60;
/// Files that nobody has touched for this long go.
const KEPT: Duration = Duration::from_secs(86_400);
/// A file that is on its way in belongs to nobody yet. One older than this never will.
const ON_ITS_WAY: Duration = Duration::from_secs(600);

/// All files that wait, and what is known of each two.
#[derive(Default, Serialize, Deserialize)]
pub struct Tray {
    /// Another one after every change, so that nobody makes a song of other files than they see.
    id: String,
    files: Vec<Waiting>,
    /// How the second of two stands to the first, by their places.
    pairs: Vec<(usize, usize, Pair)>,
    /// The song that they are another take of. Two songs can have the same two files.
    #[serde(default)]
    song: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Waiting {
    /// Its place, from 1 on, which the page picks.
    n: usize,
    /// What the person calls it. It is only ever shown.
    name: String,
    /// What meek calls it, in `folder`.
    file: String,
    said: Option<Is>,
    heard: Option<Known>,
    /// Why it can't be used.
    cant: Option<String>,
}

impl Waiting {
    /// Whether nobody has listened to it yet.
    fn is_new(&self) -> bool {
        self.heard.is_none() && self.cant.is_none()
    }
}

#[derive(Serialize, Deserialize)]
struct Known {
    seconds: f64,
    outline: Vec<f32>,
    heard: Heard,
}

fn folder() -> PathBuf {
    store::home().join("new")
}

fn list() -> PathBuf {
    folder().join("tray.json")
}

fn now() -> String {
    format!("{:x}", SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos()))
}

fn is_older(path: &Path, than: Duration) -> bool {
    let written = fs::metadata(path).and_then(|about| about.modified()).ok();
    written.and_then(|at| at.elapsed().ok()).is_some_and(|ago| ago > than)
}

/// Throws away what nobody has touched for a day, and what an ended meek left half-written. The person has the files themselves.
pub fn empty() {
    if is_older(&list(), KEPT) {
        let _ = gone(Tray::load());
        let _ = fs::remove_dir(folder());
    }
    let here = Tray::load();
    for file in fs::read_dir(folder()).into_iter().flatten().flatten() {
        let is_ours = file.path() == list() || here.files.iter().any(|one| file.file_name() == one.file.as_str());
        if !is_ours && is_older(&file.path(), ON_ITS_WAY) {
            let _ = fs::remove_file(file.path());
        }
    }
}

impl Tray {
    /// One that can't be read is as good as none: it only has copies.
    fn load() -> Tray {
        fs::read(list())
            .ok()
            .and_then(|text| serde_json::from_slice(&text).ok())
            .unwrap_or_default()
    }

    fn save(&mut self) -> Result<(), (u16, String)> {
        self.id = now();
        let text = serde_json::to_string(self).map_err(|e| (500, e.to_string()))?;
        store::write(&list(), text).map_err(bad(500))
    }

    /// Takes a file off the list, and says where it lies: it may only go once the list is saved without it.
    #[must_use]
    fn drop(&mut self, n: usize) -> Option<PathBuf> {
        // Whatever was said around a file that goes was said about other files than there are now.
        if self.files.iter().any(|one| one.n == n && one.said.is_some()) {
            self.tell_again();
        }
        self.pairs.retain(|(a, b, _)| *a != n && *b != n);
        let at = self.files.iter().position(|one| one.n == n)?;
        Some(folder().join(self.files.remove(at).file))
    }

    /// Forgets what you said, so that meek tells by itself.
    fn tell_again(&mut self) {
        self.files.iter_mut().for_each(|one| one.said = None);
    }

    fn pair(&self, a: usize, b: usize) -> Pair {
        let known = self.pairs.iter().find_map(|(i, j, pair)| match (*i, *j) {
            at if at == (a, b) => Some(*pair),
            at if at == (b, a) => Some(pair.turned()),
            _ => None,
        });
        known.unwrap_or_default()
    }

    /// The files that could be heard, with what each of them is.
    fn sorted(&self) -> (Vec<&Waiting>, Sorted) {
        let (files, pieces): (Vec<&Waiting>, Vec<Piece>) = self
            .files
            .iter()
            .filter_map(|one| {
                let piece = Piece {
                    name: &one.name,
                    heard: &one.heard.as_ref()?.heard,
                    said: one.said,
                };
                Some((one, piece))
            })
            .unzip();
        let mut sorted = sort(&pieces, |i, j| self.pair(files[i].n, files[j].n));
        let at = |is: Is| sorted.files.iter().position(|placed| placed.is == Some(is));
        // What was wrong with the two files of a song that is there was asked when they came.
        if let Some((full, inst)) = at(Is::Original).zip(at(Is::OffVocal))
            && (sorted.wrong.is_some() || sorted.files[full].wrong.is_some())
            && let Some(known) = self.song_of(files[full], files[inst])
            && store::load_stored(&known).is_ok_and(|stored| stored.meta.doubted().is_none())
        {
            sorted.accept();
        }
        (files, sorted)
    }

    /// The song that was made of these two files, down to the last byte. One that a stopped meek has left without its numbers is that too,
    /// if no whole one is.
    fn song_of(&self, full: &Waiting, inst: &Waiting) -> Option<String> {
        let is_same = |one: &Waiting, path: &str| same_bytes(&folder().join(&one.file), Path::new(path)).unwrap_or(false);
        let mut all = store::all_songs();
        all.sort_by_key(|(name, song)| (self.song.as_ref() != Some(name), song.is_err()));
        all.into_iter().map(|(name, _)| name).find(|name| {
            let meta = store::load_stored(name).map(|stored| stored.meta);
            meta.is_ok_and(|meta| is_same(inst, &meta.inst) && is_same(full, &meta.full))
        })
    }

    fn told(&self) -> Answer {
        let (files, sorted) = self.sorted();
        let at = |is: Is| {
            files
                .iter()
                .zip(&sorted.files)
                .find(|(_, placed)| placed.is == Some(is))
                .map(|(one, _)| *one)
        };
        let songs = at(Is::Original).zip(at(Is::OffVocal));
        let known = songs.and_then(|(full, inst)| self.song_of(full, inst));
        let name = at(Is::Original).map(|one| song_name(&one.name));
        let taken = name.as_deref().filter(|_| known.is_none()).and_then(store::there);
        let all: Vec<_> = self
            .files
            .iter()
            .map(|one| {
                let placed = files.iter().position(|file| file.n == one.n).map(|i| &sorted.files[i]);
                let is_known =
                    known.is_some() && placed.is_some_and(|p| p.by == Some(By::You) && matches!(p.is, Some(Is::Original | Is::OffVocal)));
                json!({
                    "n": one.n,
                    "file": one.name,
                    "is": placed.and_then(|p| p.is),
                    "by": placed.and_then(|p| p.by),
                    "says": placed.map(|p| if is_known { "it is in your songs already" } else { p.says }),
                    "wrong": one.cant.as_deref().or(placed.and_then(|p| p.wrong)),
                    "seconds": one.heard.as_ref().map(|known| known.seconds),
                    "outline": one.heard.as_ref().map(|known| &known.outline),
                })
            })
            .collect();
        ok_json(&json!({
            "id": self.id,
            "files": all,
            "says": sorted.says,
            "ask": asked(&files, &sorted),
            "missing": sorted.missing,
            "wrong": sorted.wrong,
            "name": name,
            "taken": taken.filter(|name| is_song(name)),
            "known": known,
            "fps": store::ENVELOPE_FPS,
            // Where the original starts in its off-vocal, in seconds, to draw the singer out of it.
            "lag": songs.map(|(full, inst)| self.pair(inst.n, full.n).laid().lag as f64 / SR as f64),
        }))
    }
}

/// The question that is open, with the places of its files instead of their numbers.
fn asked(files: &[&Waiting], sorted: &Sorted) -> Option<serde_json::Value> {
    let ask = sorted.ask.as_ref()?;
    let choices: Vec<_> = ask
        .choices
        .iter()
        .map(|one| json!({ "n": files[one.file].n, "is": one.is, "text": one.text.unwrap_or(&files[one.file].name) }))
        .collect();
    Some(json!({ "text": ask.text, "choices": choices }))
}

fn is_song(name: &str) -> bool {
    store::song_file(name, "reference.json").is_ok_and(|path| path.is_file())
}

/// What a song is called if nobody gives it a name: the same as on the page (`songName` in format.ts).
fn song_name(file: &str) -> String {
    let bare = file.rsplit_once('.').map_or(file, |(bare, _)| bare);
    let fits = |c: char| c.is_alphanumeric() || " -_.()'!&".contains(c);
    let clean: String = bare.chars().map(|c| if fits(c) { c } else { ' ' }).collect();
    let words = clean.split(' ').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    let short: String = words.trim_start_matches(['.', ' ']).chars().take(64).collect();
    match short.trim() {
        "" => "song".into(),
        name => name.into(),
    }
}

fn same_bytes(a: &Path, b: &Path) -> std::io::Result<bool> {
    let (mut a, mut b) = (File::open(a)?, File::open(b)?);
    if a.metadata()?.len() != b.metadata()?.len() {
        return Ok(false);
    }
    let (mut one, mut two) = (vec![0; 1 << 16], vec![0; 1 << 16]);
    loop {
        let n = a.read(&mut one)?;
        if n == 0 {
            return Ok(true);
        }
        b.read_exact(&mut two[..n])?;
        if one[..n] != two[..n] {
            return Ok(false);
        }
    }
}

fn place(n: &str) -> Result<usize, (u16, String)> {
    let place = n.parse().ok().filter(|n| (1..=MOST).contains(n));
    place.ok_or_else(|| (404, format!("meek sorts {MOST} files at most, from 1 to {MOST}")))
}

/// What waits now, for a page that was loaded again. It waits too, until a song that is being made of them is there.
pub fn shown() -> Answer {
    let _guard = work();
    empty();
    // A meek that was ended while it listened has left some that nobody has heard.
    heard(Tray::load())?.told()
}

#[derive(Deserialize)]
struct Again {
    song: String,
}

/// Takes in the original and the off-vocal of a song that is there, so that only another take is missing. Whatever waited before goes.
pub fn again(body: &mut dyn Read) -> Answer {
    let ask: Again = read_json(body)?;
    let song = serve::song_name(&ask.song)?;
    let _guard = work();
    let meta = store::load_stored(&song).map_err(bad(422))?.meta;
    let own = [(meta.full, Is::Original), (meta.inst, Is::OffVocal)];
    if !own.iter().all(|(path, _)| Path::new(path).is_file()) {
        return Err((409, format!("the files of '{song}' aren't where they were. drop all three again")));
    }
    gone(Tray::load())?;
    fs::create_dir_all(folder()).map_err(|e| (500, e.to_string()))?;
    let mut tray = Tray {
        song: Some(song.clone()),
        ..Tray::default()
    };
    for (i, (path, is)) in own.iter().enumerate() {
        let from = Path::new(path);
        let ext = from.extension().unwrap_or_default().to_string_lossy();
        let file = format!("{}-{}.{ext}", i + 1, now());
        let to = folder().join(&file);
        fs::hard_link(from, &to)
            .or_else(|_| fs::copy(from, &to).map(drop))
            .map_err(|e| (500, e.to_string()))?;
        tray.files.push(Waiting {
            n: i + 1,
            name: store::called(&song, path).unwrap_or_else(|| format!("{song}.{ext}")),
            file,
            said: Some(*is),
            heard: None,
            cant: None,
        });
    }
    tray.save()?;
    heard(tray)?.told()
}

/// Takes a file in, instead of the one that had its place, and listens to it.
pub fn put(n: &str, query: &str, length: Option<usize>, body: &mut dyn Read) -> Answer {
    let n = place(n)?;
    let name = own_name(query).ok_or((400, "pass ?name= with the file's own name".to_string()))?;
    // meek names the file, and its ending is all that comes from outside.
    let ext = name.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase());
    let ext = ext.filter(|e| (1..=5).contains(&e.len()) && e.chars().all(|c| c.is_ascii_alphanumeric()));
    let file = format!("{n}-{}.{}", now(), ext.as_deref().unwrap_or("wav"));
    {
        let _guard = work();
        empty();
        fs::create_dir_all(folder()).map_err(|e| (500, e.to_string()))?;
    }
    // Several come at once, and none of them waits for another one's bytes.
    receive(&folder().join(&file), length, LARGEST, body)?;

    let _guard = work();
    let mut tray = Tray::load();
    let old = tray.drop(n);
    tray.files.push(Waiting {
        n,
        name,
        file,
        said: None,
        heard: None,
        cant: None,
    });
    tray.files.sort_by_key(|one| one.n);
    // Written down before it is heard, so that a meek that is ended meanwhile knows whose file it is.
    tray.save()?;
    old.map(fs::remove_file);
    heard(tray)?.told()
}

/// Has another meek listen to the files that are new, if there are any.
fn heard(tray: Tray) -> Result<Tray, (u16, String)> {
    if !tray.files.iter().any(Waiting::is_new) {
        return Ok(tray);
    }
    let mut tray = match (Job::Listen { tray }).run().map_err(bad(500))? {
        Ok(Ok(tray)) => serde_json::from_value(tray).map_err(|e| (500, e.to_string()))?,
        _ => {
            let mut tray = Tray::load();
            for one in tray.files.iter_mut().filter(|one| one.is_new()) {
                one.cant = Some("meek broke off while it listened to this file. is it a sound file?".into());
            }
            tray
        }
    };
    tray.save()?;
    Ok(tray)
}

/// Listens to the files that nobody has listened to, and lays them on the others.
pub fn listen(mut tray: Tray) -> Tray {
    let sounds: Vec<Result<(Audio, Track), String>> = thread::scope(|s| {
        let all: Vec<_> = tray.files.iter().map(|one| s.spawn(|| sound(one))).collect();
        // One that breaks off takes all of it with it, so that nobody goes on with half of the numbers.
        all.into_iter()
            .map(|one| one.join().unwrap_or_else(|why| resume_unwind(why)))
            .collect()
    });
    // One after another, because each has a copy of a whole song.
    for j in 0..sounds.len() {
        for i in 0..j {
            let (one, two) = (&tray.files[i], &tray.files[j]);
            if let (Ok((a, ta)), Ok((b, _)), true) = (&sounds[i], &sounds[j], one.is_new() || two.is_new()) {
                let known = (one.n, two.n, Pair::of((a, ta), b));
                tray.pairs.push(known);
            }
        }
    }
    for (one, sound) in tray.files.iter_mut().zip(sounds) {
        match sound {
            Ok((sound, track)) => {
                one.heard = Some(Known {
                    seconds: sound.len() as f64 / SR as f64,
                    outline: store::envelope(&track.k),
                    heard: Heard::of(&track),
                });
            }
            Err(why) => one.cant = Some(why),
        }
    }
    tray
}

fn sound(one: &Waiting) -> Result<(Audio, Track), String> {
    if let Some(why) = &one.cant {
        return Err(why.clone());
    }
    let path = folder().join(&one.file).display().to_string();
    // A second more than it may have, to tell one that is too long.
    let most = (LONGEST + 1).to_string();
    let sound = crate::decode(&path, &["-ar", &SR.to_string(), "-t", &most]).map_err(|why| {
        // Without ffmpeg no file can be read, and that is no fault of this one.
        if why.starts_with("can't run ffmpeg") {
            why
        } else {
            "this can't be read. is it a sound file?".into()
        }
    })?;
    if sound.len() > LONGEST * SR {
        return Err(format!(
            "this is longer than {} minutes. meek takes one song at a time",
            LONGEST / 60
        ));
    }
    let track = track(&sound, false);
    Ok((sound, track))
}

#[derive(Deserialize)]
struct Said {
    /// Nothing lets meek tell all of them again.
    is: Option<Is>,
}

/// What the person says a file is: an answer to a question, or another place for it. The file that has that place gets the one that
/// this file had, so that this swaps two.
pub fn say(n: &str, body: &mut dyn Read) -> Answer {
    let (n, said): (usize, Said) = (place(n)?, read_json(body)?);
    let _guard = work();
    let mut tray = Tray::load();
    if !tray.files.iter().any(|one| one.n == n) {
        return Err(none_there(n));
    }
    if let Some(is) = said.is {
        let (files, sorted) = tray.sorted();
        let places: Vec<(usize, Option<Is>)> = files.iter().zip(&sorted.files).map(|(one, placed)| (one.n, placed.is)).collect();
        let had = places.iter().find(|(file, _)| *file == n).and_then(|(_, had)| *had);
        let other = places
            .iter()
            .find(|(file, had)| *file != n && *had == Some(is))
            .map(|(file, _)| *file);
        for one in &mut tray.files {
            if one.n == n {
                one.said = Some(is);
            } else if Some(one.n) == other {
                one.said = had;
            }
        }
    } else {
        tray.tell_again();
    }
    tray.save()?;
    tray.told()
}

fn none_there(n: usize) -> (u16, String) {
    (404, format!("there is no file {n} any more. drop it again"))
}

pub fn take_out(n: &str) -> Answer {
    let n = place(n)?;
    let _guard = work();
    let mut tray = Tray::load();
    if !tray.files.iter().any(|one| one.n == n) {
        return Err(none_there(n));
    }
    let old = tray.drop(n);
    tray.save()?;
    old.map(fs::remove_file);
    tray.told()
}

pub fn clear() -> Answer {
    let _guard = work();
    gone(Tray::load())?;
    Tray::default().told()
}

/// Empties the tray, and leaves a file that is still on its way in.
fn gone(tray: Tray) -> Result<(), (u16, String)> {
    match fs::remove_file(list()) {
        Err(e) if e.kind() != ErrorKind::NotFound => return Err((500, e.to_string())),
        _ => {}
    }
    for one in tray.files {
        let _ = fs::remove_file(folder().join(one.file));
    }
    Ok(())
}

#[derive(Deserialize)]
struct Make {
    /// The files that the page shows.
    id: String,
    /// Without one, the song is called as its original's file is.
    name: Option<String>,
    sections: Option<String>,
    /// Even of files that look wrong.
    #[serde(default)]
    anyway: bool,
    /// A song of its own, also if another one has the same two files.
    #[serde(default)]
    own: bool,
    /// Without a take, whatever is there for one: a whole mix is held against the song afterwards.
    #[serde(default)]
    unsung: bool,
}

/// Makes a song of the files, and a take if there is a vocal. They stay until both are there, so that a wrong one can be changed.
pub fn make(body: &mut dyn Read) -> Answer {
    let ask: Make = read_json(body)?;
    let _guard = work();
    let tray = Tray::load();
    if tray.files.is_empty() || tray.id != ask.id {
        return Err((409, "these files have changed meanwhile. look at them once more".into()));
    }
    let (files, sorted) = tray.sorted();
    let at = |is: Is| (0..files.len()).find(|&i| sorted.files[i].is == Some(is));
    let refused = |n: usize, why: &str| Ok(json_reply(422, &json!({ "error": why, "n": n })));
    if sorted.ask.is_some() {
        let question = asked(&files, &sorted);
        return Ok(json_reply(409, &json!({ "error": sorted.says, "ask": question })));
    }
    // A file that can't be read may be the one that is missing.
    if let Some((one, why)) = tray.files.iter().find_map(|one| Some((one, one.cant.as_ref()?)))
        && !sorted.missing.is_empty()
    {
        return refused(one.n, why);
    }
    let Some((full, inst)) = at(Is::Original).zip(at(Is::OffVocal)) else {
        return Err((409, sorted.says));
    };
    let vocal = at(Is::You).filter(|_| !ask.unsung);
    if !ask.anyway {
        for i in [Some(full), Some(inst), vocal].into_iter().flatten() {
            if let Some(why) = sorted.files[i].wrong {
                return refused(files[i].n, why);
            }
        }
    }

    // The same two files again are one more take of their song, whatever it is called by now.
    let own = [("full", Some(full)), ("inst", Some(inst)), ("stem", at(Is::Singer))];
    let own: Vec<Own> = own.into_iter().filter_map(|(role, i)| Some((role, files[i?]))).collect();
    let laid = tray.pair(files[inst].n, files[full].n).laid();
    let song = match tray.song_of(files[full], files[inst]).filter(|_| !ask.own) {
        Some(known) => {
            more_of(&known, &own, vocal.is_some(), ask.sections, laid)?;
            known
        }
        None => {
            let name = ask.name.unwrap_or_else(|| song_name(&files[full].name)).trim().to_string();
            add(&name, &own, ask.sections, laid)?;
            name
        }
    };
    if ask.anyway && sorted.wrong.is_some() {
        store::go_on(&song).map_err(bad(500))?;
    }
    if let Some(vocal) = vocal.map(|i| files[i])
        && !is_take(&song, vocal)
        && let Err((status, why)) = add_take(&song, vocal)
    {
        // The song is there all the same, and these files are its next take once another vocal has come.
        return Ok(json_reply(status, &json!({ "error": why, "n": vocal.n, "song": song })));
    }
    gone(tray)?;
    detail(&song)
}

/// Whether a meek that was ended before the tray was empty has made a take of this file already, since it came.
fn is_take(song: &str, vocal: &Waiting) -> bool {
    let written = |path: &Path| fs::metadata(path).and_then(|about| about.modified()).ok();
    let (from, check) = (folder().join(&vocal.file), store::song_file(song, "check.json"));
    let is_later = check.is_ok_and(|check| written(&check) > written(&from));
    let last = store::load_check(song).ok().flatten().filter(|_| is_later);
    last.is_some_and(|last| same_bytes(&from, Path::new(&last.input)).unwrap_or(false))
}

/// Gives a song that is there already what these files and words add to it.
fn more_of(song: &str, own: &[Own], has_vocal: bool, sections: Option<String>, laid: Laid) -> Result<(), (u16, String)> {
    let stored = store::load_stored(song).map_err(bad(422))?;
    let sections = sections.filter(|s| !s.trim().is_empty());
    // A meek that was ended while it saved the song has left it without its voice, and maybe without its numbers.
    let is_whole = store::song_file(song, "voice.wav").is_ok_and(|voice| voice.is_file()) && store::load_reference(song).is_ok();
    if !is_whole || (stored.meta.stem.is_none() && own.iter().any(|(role, _)| *role == "stem")) {
        // Measuring the original again takes away what was made with it, so it waits for the take that makes it anew.
        if is_whole && !has_vocal {
            return Err((
                409,
                format!("'{song}' is here already, without the original singer's voice. add yours, and it gets both"),
            ));
        }
        // Its parts are saved with the rest, or a meek that is ended right after it has lost them.
        let parts = sections.map_or(Parts::Kept(stored.profile.sections), Parts::Marked);
        let measured = measure(song, own, Some(parts), laid);
        own.iter().try_for_each(|(role, _)| tidy(song, role, None))?;
        measured?;
    } else if let Some(sections) = sections {
        care::set_parts(song, &sections)?;
    }
    Ok(())
}

/// A file, and what it is to its song: one of `ROLES` in serve.rs.
type Own<'a> = (&'a str, &'a Waiting);

/// Makes a song of these files, or none if they can't be one.
fn add(name: &str, own: &[Own], sections: Option<String>, laid: Laid) -> Result<(), (u16, String)> {
    let dir = care::room_for(name, None)?;
    // Made here and now, so that whatever is in it came from here and can go again.
    fs::create_dir_all(store::home().join("songs"))
        .and_then(|()| fs::create_dir(&dir))
        .map_err(|e| (500, e.to_string()))?;
    let parts = sections.filter(|s| !s.trim().is_empty()).map(Parts::Marked);
    measure(name, own, parts, laid).inspect_err(|_| drop(fs::remove_dir_all(&dir)))
}

/// Puts these files among the song's own and measures it from them.
fn measure(name: &str, own: &[Own], parts: Option<Parts>, laid: Laid) -> Result<(), (u16, String)> {
    own.iter().try_for_each(|(role, one)| keep(name, role, one).map(drop))?;
    let job = Job::Reference {
        song: name.into(),
        full: path_of(name, "full")?,
        inst: path_of(name, "inst")?,
        stem: path_of(name, "stem").ok(),
        parts,
        laid: Some(laid),
    };
    match job.run().map_err(bad(500))? {
        Ok(Ok(_)) => Ok(()),
        Ok(Err(why)) => Err((422, in_their_words(name, own, why.why()))),
        Err(_) => Err((500, "meek broke off while it listened to these files. try it again".into())),
    }
}

fn add_take(song: &str, vocal: &Waiting) -> Result<(), (u16, String)> {
    let job = Job::Check {
        song: song.into(),
        input: keep(song, "yours", vocal)?.display().to_string(),
        source: Source::Vocal,
    };
    let done = match job.run().map_err(bad(500))? {
        Ok(Ok(_)) => Ok(()),
        Ok(Err(why)) => Err((422, in_their_words(song, &[("yours", vocal)], why.why()))),
        Err(Broke::Itself) => Err((422, misshapen(song))),
        Err(Broke::Stopped) => Err((500, "meek broke off while it listened to your vocal. try it again".into())),
    };
    tidy(song, "yours", None)?;
    done
}

/// Puts a file among a song's own, where it takes no room as long as it waits here too.
fn keep(song: &str, role: &str, one: &Waiting) -> Result<PathBuf, (u16, String)> {
    let failed = |e: std::io::Error| (500, format!("can't keep {}: {e}", one.name));
    let from = folder().join(&one.file);
    let files = store::song_file(song, "files").map_err(bad(400))?;
    fs::create_dir_all(&files).map_err(failed)?;
    let ext = from.extension().unwrap_or_default().to_string_lossy();
    let to = files.join(next_name(song, role, &ext));
    fs::hard_link(&from, &to)
        .or_else(|_| fs::copy(&from, &to).map(drop))
        .map_err(failed)?;
    store::call(song, &to, &one.name).map_err(bad(500))?;
    Ok(to)
}

/// Calls the files in a sentence what the person calls them.
fn in_their_words(song: &str, files: &[Own], why: String) -> String {
    files.iter().fold(why, |why, (role, one)| {
        let path = path_of(song, role).unwrap_or_default();
        let kept = Path::new(&path).file_name().and_then(|kept| kept.to_str());
        kept.map_or(why.clone(), |kept| why.replace(kept, &one.name))
    })
}
