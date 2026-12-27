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

use crate::store::{self, Check, FINISHED, Made, Meta, Source, Stored};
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
    #[serde(default)]
    mine: Option<Mine>,
}

/// Whose the blocks are, by their ids, so that the page can open the song again as it was left: those that you set, whether you switched
/// the volume moves off, and those that you keep. It makes no difference to the song, which goes by locks and by `yours`.
#[derive(Clone, Serialize, Deserialize)]
struct Mine {
    blocks: Vec<u32>,
    moves: bool,
    keeps: Vec<u32>,
}

/// Why there is no song.
#[derive(Serialize, Deserialize)]
pub enum Refused {
    /// The files look wrong. Whoever is sure of them can go on `anyway`. `says` is what might help.
    Wrong { kind: String, why: String, says: Value },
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
    /// The take it was made from, by the time of its check, and how many songs were made from it by then.
    take: String,
    nth: u32,
    seconds: f64,
    loud: String,
    live: String,
    /// As they were sent. An older meek may not know all that is in them.
    chain: Value,
    says: Value,
    /// An older meek kept neither whose the blocks are nor how many readings are off in the song.
    #[serde(default)]
    mine: Option<Mine>,
    #[serde(default)]
    off: Option<usize>,
}

impl Kept {
    /// Its sound may be gone by now. The words are enough to set the blocks as they were.
    fn of(name: &str) -> Option<Kept> {
        let about = store::song_file(name, FINISHED[1]).ok()?;
        serde_json::from_slice(&std::fs::read(about).ok()?).ok()
    }

    fn from(name: &str, check: &Check) -> Option<Kept> {
        Kept::of(name).filter(|kept| kept.take == check.time)
    }

    /// Whether its sound is there, and as long as it was made: three bytes for each moment of each side.
    fn is_whole(&self, name: &str) -> bool {
        let least = 6 * (self.seconds * SR as f64).round() as u64;
        store::song_file(name, FINISHED[0]).is_ok_and(|sound| std::fs::metadata(sound).is_ok_and(|file| file.len() >= least))
    }

    fn is_saved(&self, made: &[Made]) -> bool {
        made.iter().any(|one| one.saved.as_ref() == Some(&self.id))
    }

    /// The answer for the page. `file` is a name to save it under.
    fn told(self, name: &str) -> Value {
        // A song that an older meek named `AC/DC` is still one file.
        let song = name.replace('/', "-");
        let made = store::made(name);
        let (take, saved) = (store::number(&made, &self.take), self.is_saved(&made));
        let nth = if self.nth > 1 { format!(" {}", self.nth) } else { String::new() };
        json!({
            "id": self.id,
            "seconds": self.seconds,
            "file": format!("{song} take {take} finished{nth}.wav"),
            "loud": self.loud,
            "live": self.live,
            "chain": self.chain,
            "says": self.says,
            "mine": self.mine,
            "saved": saved,
        })
    }
}

/// The song that was finished from this take, if there is one.
pub fn finished(name: &str, check: &Check) -> Option<Value> {
    Some(Kept::from(name, check)?.told(name))
}

/// What the list of songs says of one: the song that was finished from its last check, and the number of the take that was saved last.
pub fn listed(name: &str, check: Option<&Check>) -> (Value, Option<usize>) {
    let made = store::made(name);
    let kept = check.and_then(|check| Kept::from(name, check)).filter(|kept| kept.is_whole(name));
    let song = kept.map(|kept| json!({ "no": store::number(&made, &kept.take), "saved": kept.is_saved(&made), "off": kept.off }));
    (json!(song), made.iter().rposition(|one| one.saved.is_some()).map(|at| at + 1))
}

/// Whether the song that is kept now has this id, and is whole.
pub fn is_kept(name: &str, id: &str) -> bool {
    Kept::of(name).is_some_and(|kept| kept.id == id && kept.is_whole(name))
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
    let mine = ask.mine;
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
    } else if stored.meta.doubted().is_some() {
        // Said once of the song's own files, it holds for its next take too.
        store::go_on(name).map_err(cant(500))?;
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
        .filter(|rig| check.is_in(rig))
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
    let mut done = found.and_then(|found| finish_as(found, wanted)).map_err(cant(422))?;
    let off = rig.report(&done.chain).ok().map(|report| crate::serve::off_in(&report));
    // A command in a terminal waits for nobody, and may have checked another take or measured another song meanwhile.
    let check = asked_for(name, &ask.take)?;
    if made_from() != from {
        return Err(newer());
    }
    done.says.splice(0..0, gone_on(&stored.meta));
    Ok(keep(name, &check, &done, mine, off)?.told(name))
}

fn keep(name: &str, check: &Check, done: &Done, mine: Option<Mine>, off: Option<usize>) -> Result<Kept, Refused> {
    let before = Kept::from(name, check);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let kept = Kept {
        id: format!("{now:x}"),
        take: check.time.clone(),
        nth: before.map_or(1, |kept| kept.nth.saturating_add(1)),
        seconds: done.song.len() as f64 / SR as f64,
        loud: done.loud.clone(),
        live: done.live.clone(),
        chain: json!(done.chain),
        says: json!(done.says),
        mine,
        off,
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

pub fn gone(name: &str, what: &str, path: &str) -> Refused {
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

/// A file that isn't what it was given as, in the words of the command. By its `kind` the page knows what puts it right, and by `line` an
/// older page does.
#[derive(Serialize)]
pub struct Doubt {
    kind: &'static str,
    why: String,
    hint: Option<String>,
    #[serde(skip)]
    line: &'static str,
}

/// What is wrong with a song's two files, unless somebody goes on with them.
pub fn doubt_of_song(meta: &Meta) -> Option<Doubt> {
    let wrong = meta.doubted()?;
    let (kind, stays) = match wrong {
        Wrong::Strangers => ("strangers", "the original stays. "),
        Wrong::Swapped => ("swapped", ""),
        Wrong::Twins => ("twins", ""),
    };
    let why = wrong.text().into();
    Some(Doubt {
        kind,
        why,
        hint: Some(format!("{stays}{}", look_for(wrong))),
        line: "new",
    })
}

/// What two files to look for in place of these.
pub fn look_for(wrong: Wrong) -> &'static str {
    match wrong {
        Wrong::Strangers => "pick the off-vocal of the same song and the same release",
        Wrong::Swapped | Wrong::Twins => "the original is the song with its singer, the off-vocal the one without",
    }
}

/// What is in a song that somebody went on with, though its two files looked wrong. `line` puts it right.
fn gone_on(meta: &Meta) -> Option<Say> {
    let (text, line) = match meta.wrong.flatten()? {
        Wrong::Swapped => ("so the other singer is in this song too", "swap"),
        Wrong::Twins => ("so meek heard no singer to set yours by", "new song"),
        Wrong::Strangers => return None,
    };
    let why = meta.wrong.flatten()?.text();
    Some(Say {
        text: format!("{why}, {text}"),
        line: Some(line.into()),
    })
}

/// What is wrong with a take, if it isn't a voice alone that sings this song.
pub fn doubt_of_take(found: &Found) -> Option<Doubt> {
    let why = found.refused("your vocal")?;
    let (kind, hint) = if found.is_mixed() {
        ("mixed", None)
    } else if found.from_start {
        (
            "nowhere",
            Some("finish anyway leaves it where it is, as rendered from the start of the song".into()),
        )
    } else {
        (
            "nowhere",
            Some("if it is of this one, render it from the start of the song. finish anyway puts it where it fits best".into()),
        )
    };
    Some(Doubt {
        kind,
        why,
        hint,
        line: "vocal",
    })
}

fn look_right(stored: &Stored, found: &Found) -> Result<(), Refused> {
    let Some(Doubt { kind, why, hint, line }) = doubt_of_song(&stored.meta).or_else(|| doubt_of_take(found)) else {
        return Ok(());
    };
    let say = |text: String| Say {
        text,
        line: Some(line.into()),
    };
    Err(Refused::Wrong {
        kind: kind.into(),
        why,
        says: json!(hint.map(say).as_slice()),
    })
}
