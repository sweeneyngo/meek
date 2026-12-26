//! The finished song for the page: made from the take it shows, kept beside that take, and named the way a person would look for it.

use std::path::Path;
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use meek_core::chain::Chain;
use meek_core::dsp::{Audio, SR};
use meek_core::features::track;
use meek_core::files::Wrong;
use meek_core::finish::{Done, Match, Say, Wanted, Yours, finish_as};
use meek_core::mixer::Rig;
use meek_core::take::Found;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::store::{self, Check, FINISHED, Source, Stored};
use crate::{encoded, finish as files, load};

/// What the page asks for. `take` is the time of the check it shows.
#[derive(Serialize, Deserialize)]
pub struct Ask {
    take: String,
    chain: Chain,
    #[serde(default)]
    yours: Yours,
    #[serde(default)]
    anyway: bool,
}

/// Why there is no song.
#[derive(Serialize, Deserialize)]
pub enum Refused {
    /// The files look wrong. Whoever is sure of them can go on `anyway`. `says` is what might help.
    Wrong { why: String, says: Value },
    /// Something else has to be done first, or it went wrong. With the HTTP status that says so.
    Cant(u16, String),
}

impl Refused {
    pub fn why(self) -> String {
        match self {
            Refused::Wrong { why, .. } | Refused::Cant(_, why) => why,
        }
    }
}

impl From<(u16, String)> for Refused {
    fn from((status, why): (u16, String)) -> Refused {
        Refused::Cant(status, why)
    }
}

fn cant(status: u16) -> impl Fn(String) -> Refused {
    move |why| Refused::Cant(status, why)
}

/// What is kept of a finished song beside its sound. Its name is not, because the song may get another one.
#[derive(Serialize, Deserialize)]
struct Kept {
    id: String,
    /// The take it was made from, by the time of its check and by its number, and how many songs were made from it by then.
    take: String,
    no: Option<u32>,
    nth: u32,
    seconds: f64,
    loud: String,
    live: String,
    /// As they were sent. An older meek may not know all that is in them.
    chain: Value,
    says: Value,
}

impl Kept {
    fn of(name: &str) -> Option<Kept> {
        let [sound, about] = FINISHED.map(|file| store::song_file(name, file).ok());
        let kept = serde_json::from_slice(&std::fs::read(about?).ok()?).ok()?;
        sound?.is_file().then_some(kept)
    }

    /// The answer for the page. `file` is a name to save it under.
    fn told(self, name: &str) -> Value {
        // A song that an older meek named `AC/DC` is still one file.
        let song = name.replace('/', "-");
        let take = self.no.map_or_else(String::new, |no| format!(" take {no}"));
        let nth = if self.nth > 1 { format!(" {}", self.nth) } else { String::new() };
        json!({
            "id": self.id,
            "seconds": self.seconds,
            "file": format!("{song}{take} finished{nth}.wav"),
            "loud": self.loud,
            "live": self.live,
            "chain": self.chain,
            "says": self.says,
        })
    }
}

/// The song that was finished from this take, if there is one.
pub fn finished(name: &str, check: &Check) -> Option<Value> {
    let kept = Kept::of(name).filter(|kept| kept.take == check.time)?;
    Some(kept.told(name))
}

/// Whether the song that is kept now has this id.
pub fn is_kept(name: &str, id: &str) -> bool {
    Kept::of(name).is_some_and(|kept| kept.id == id)
}

/// A file as it was at some moment. None if it isn't there.
type Stamp = Option<(String, u64, SystemTime)>;

fn stamp(path: &Path) -> Stamp {
    let about = std::fs::metadata(path).ok().filter(std::fs::Metadata::is_file)?;
    Some((path.display().to_string(), about.len(), about.modified().ok()?))
}

/// Makes a song and keeps it.
pub fn finish(name: &str, ask: Ask) -> Result<Value, Refused> {
    ask.chain.check().map_err(cant(400))?;
    if !store::song_file(name, "reference.json").map_err(cant(400))?.is_file() {
        return Err(Refused::Cant(404, format!("there is no song called '{name}' any more")));
    }
    let mut check = asked_for(name, &ask.take)?;
    let (mut stored, it, _) = crate::serve::reference_of(name)?;
    let backing = stored.meta.inst.clone();
    if !Path::new(&backing).is_file() {
        return Err(gone(name, "the off-vocal of", &backing));
    }
    let off_vocal = || {
        let inst = load(&backing).map_err(cant(422))?;
        files::is_same(&inst, &it).then_some(inst).ok_or_else(|| {
            let why =
                format!("the off-vocal at {backing} is not the one that '{name}' was measured with. add the song again, then your vocal");
            Refused::Cant(422, why)
        })
    };
    // What an older meek left out is made up for first, and only with the song's own off-vocal.
    let unheard = !check.found.looked && Path::new(&check.input).is_file();
    let mut inst = None;
    if unheard || !files::is_complete(&stored.meta) {
        let own = off_vocal()?;
        complete(name, &mut stored, &own)?;
        if unheard && crate::listen_again(name, &check, &own).is_ok() {
            check = asked_for(name, &ask.take)?;
        }
        inst = Some(own);
    }
    if !ask.anyway {
        look_right(&stored, &check.found)?;
    }
    let (music, goal) = files::stands(&stored.meta).map_err(cant(422))?;

    let [pack, sound] = ["rig.bin", "vocal.wav"].map(|file| store::song_file(name, file).map_err(cant(400)));
    let (pack, sound) = (pack?, sound?);
    let made_from = || [pack.as_path(), &sound, Path::new(&backing)].map(stamp);
    let from = made_from();
    // The sound and the numbers have to be the check's own. One that was ended while it saved them leaves them apart.
    let again = || {
        let damaged = format!("the last check of '{name}' is damaged. drop your vocal again");
        asked_for(name, &ask.take).err().unwrap_or(Refused::Cant(422, damaged))
    };
    let rig = std::fs::read(&pack)
        .ok()
        .and_then(|bytes| Rig::from_bytes(&bytes).ok())
        .filter(|rig| check.is_of(&rig.play(&Chain::usual()).track.k))
        .ok_or_else(again)?;
    let (found, vocal, inst) = thread::scope(|s| {
        let vocal = s.spawn(|| {
            load(&sound.display().to_string())
                .ok()
                .filter(|vocal| check.is_of(&track(vocal, false).k))
        });
        let inst = s.spawn(|| inst.map_or_else(off_vocal, Ok));
        let found = Match::find(&rig, &ask.chain, ask.yours.clone());
        (found, vocal.join(), inst.join())
    });
    let vocal = vocal.ok().flatten().ok_or_else(again)?;
    let inst = inst.map_err(|_| again())??;
    let wanted = Wanted {
        rig: &rig,
        vocal: &vocal,
        inst: &inst,
        music: &music,
        goal,
        chain: ask.chain,
        yours: ask.yours,
        file: &check.found,
    };
    let done = found.and_then(|found| finish_as(found, wanted)).map_err(cant(422))?;
    // A command in a terminal waits for nobody, and may have checked another take or measured another song meanwhile.
    let check = asked_for(name, &ask.take)?;
    if made_from() != from {
        return Err(newer());
    }
    Ok(keep(name, &check, &done)?.told(name))
}

fn keep(name: &str, check: &Check, done: &Done) -> Result<Kept, Refused> {
    let before = Kept::of(name).filter(|kept| kept.take == check.time);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let kept = Kept {
        id: format!("{now:x}"),
        take: check.time.clone(),
        no: store::takes(name).find(|(_, take)| take.time == check.time).map(|(no, _)| no),
        nth: before.map_or(1, |kept| kept.nth.saturating_add(1)),
        seconds: done.song.len() as f64 / SR as f64,
        loud: done.loud.clone(),
        live: done.live.clone(),
        chain: json!(done.chain),
        says: json!(done.says),
    };
    let about = serde_json::to_string(&kept).map_err(|e| Refused::Cant(500, e.to_string()))?;
    store::save_finished(name, &about, |path, tmp| encoded(path, tmp, &done.song, "pcm_s24le")).map_err(cant(500))?;
    Ok(kept)
}

/// The take that the page shows, if it is still the last one.
fn asked_for(name: &str, take: &str) -> Result<Check, Refused> {
    let check = store::load_check(name)
        .map_err(cant(422))?
        .ok_or_else(|| Refused::Cant(409, format!("there is no vocal for '{name}' any more. drop it again")))?;
    if check.time != take {
        return Err(newer());
    }
    if check.source == Source::Mix {
        let why = "this take was checked as a whole mix. drop your vocal alone, and finish that";
        return Err(Refused::Cant(422, why.into()));
    }
    Ok(check)
}

fn newer() -> Refused {
    Refused::Cant(
        409,
        "a newer vocal came in meanwhile. open the song again to finish that one".into(),
    )
}

fn gone(name: &str, what: &str, path: &str) -> Refused {
    Refused::Cant(
        422,
        format!("{what} '{name}' is no longer at {path}. add the song again, then your vocal"),
    )
}

/// An older meek kept less of a song. What is missing is found once, from the files it was measured with.
fn complete(name: &str, stored: &mut Stored, inst: &Audio) -> Result<(), Refused> {
    let full = &stored.meta.full;
    if !files::is_complete(&stored.meta) && !Path::new(full).is_file() {
        return Err(gone(name, "an older meek measured this song, and the original of", full));
    }
    if files::complete(name, stored, inst).map_err(cant(422))? {
        return Ok(());
    }
    let full = &stored.meta.full;
    let why = format!("the original at {full} is not the one that '{name}' was measured with. add the song again, then your vocal");
    Err(Refused::Cant(422, why))
}

/// Whether the files are what they were given as, in the words of the command. `line` is where another one is dropped.
fn look_right(stored: &Stored, found: &Found) -> Result<(), Refused> {
    let refused = |why: String, hint: Option<&str>, line: &str| {
        let say = |text: &str| Say {
            text: text.into(),
            line: Some(line.into()),
        };
        Err(Refused::Wrong {
            why,
            says: json!(hint.map(say).as_slice()),
        })
    };
    if let Some(wrong) = stored.meta.wrong.flatten() {
        let hint = match wrong {
            Wrong::Strangers => "are the two from the same song and the same release?",
            Wrong::Swapped => "the original is the song with its singer, the off-vocal the one without",
        };
        return refused(wrong.text().into(), Some(hint), "new");
    }
    let Some(why) = found.refused("your vocal") else {
        return Ok(());
    };
    let hint = if found.is_mixed() {
        None
    } else if found.from_start {
        Some("finish anyway leaves it where it is, as rendered from the start of the song")
    } else {
        Some("if it is, render it from the start of the song. finish anyway puts it where it fits best")
    };
    refused(why, hint, "vocal")
}
