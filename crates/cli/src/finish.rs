//! From your files to a finished song: how a take is taken in, by `check` too, which files are refused, and what is said about it all.

use std::path::{Path, PathBuf};
use std::thread;

use meek_core::align::align_to;
use meek_core::chain::{Chain, Does};
use meek_core::dsp::{Audio, SR, shift};
use meek_core::features::{Profile, Track, track};
use meek_core::files::{Wrong, alike, wrong};
use meek_core::finish::{Done, Wanted, Yours, is_quieter};
use meek_core::fmt::{clock, num};
use meek_core::last::loudness;
use meek_core::music::Music;
use meek_core::notes::Notes;
use meek_core::stats::mean32;
use meek_core::take::{Found, Pauses, centred, clipped, faded, flat_topped};

use crate::store::{self, Meta, Stored};
use crate::{Original, Placed, absolute, decode, encoded, file_name, held, load, measured, placed};

/// A take this close to its place, in milliseconds, was sung there: a singer is late by that much, and a file is not.
const LEAVE_MS: isize = 40;
/// A take that has to be moved by more than this, in seconds, and that fits the original no better than this, is not from this song.
/// The right takes tried reached 0.45 and more, wrong files 0.16 to 0.34.
const FAR_OFF: isize = 1;
const FITS: f64 = 0.35;
/// No more lines than this about what is still off.
const LINES: usize = 8;

/// What somebody wants finished.
pub(crate) struct Asked<'a> {
    pub song: &'a str,
    /// The original and its off-vocal, for a song that isn't kept yet.
    pub files: Option<(&'a str, &'a str)>,
    pub vocal: &'a str,
    pub out: Option<&'a str>,
    /// Without it, a voice keeps its own tone.
    pub eq: bool,
    /// Without it, every word stays as loud as it was sung.
    pub words: bool,
    /// Even with files that look wrong.
    pub anyway: bool,
}

pub(crate) fn finish(asked: &Asked) -> Result<String, String> {
    ready(asked)?;
    let &Asked { song, files, vocal, .. } = asked;
    let new = files.filter(|_| store::load_reference(song).is_err());
    eprintln!("listening to {}", if new.is_some() { "the original and to you" } else { "you" });
    let (known, take) = thread::scope(|s| {
        let take = s.spawn(|| recording(vocal));
        let known = match new {
            Some((full, inst)) => measured(full, inst, None, None, None).map(Box::new).map(Song::New),
            None => kept(song, files),
        };
        (known, take.join().unwrap_or_else(|_| Err("the vocal can't be read".into())))
    });
    // A new song is only kept once both are known to be sound files, and the right ones.
    let (take, known) = (take?, known?);
    let ((stored, it, ref_k), inst) = known.kept(song, asked.anyway)?;
    let (music, goal) = stands(&stored.meta)?;
    let placed = taken_in(take, &stored.profile, &ref_k, Some((&inst, &it)), notes_of(song).as_ref())?;
    if !asked.anyway {
        is_the_take(vocal, &placed.found)?;
    }
    let found = placed.found.clone();
    let again = stored.profile.space.whole.is_none().then(|| {
        let [name, full, off] = [song, &stored.meta.full, &stored.meta.inst].map(quoted);
        format!(
            "an older meek measured this song. measure it again to hear its reverb better: meek reference {name} --full {full} --inst {off}"
        )
    });
    let heard = held(song, (stored, it, ref_k), placed, vocal, store::Source::Vocal, store::utc_now())?;

    eprintln!("matching you to the original");
    let mut chain = Chain::usual();
    let eqs = chain.steps.iter_mut().filter(|b| matches!(b.does, Does::Eq { .. }));
    eqs.for_each(|b| b.on = asked.eq);
    let done = meek_core::finish::finish(Wanted {
        rig: &heard.rig,
        vocal: &heard.vocal,
        inst: &inst,
        music: &music,
        goal,
        chain,
        yours: Yours {
            as_sung: !asked.words,
            ..Yours::default()
        },
        file: &found,
    })?;
    for say in &done.all {
        eprintln!("  {}", say.text);
    }

    eprintln!("making the song");
    let path = match asked.out {
        Some(out) => saved([PathBuf::from(out)], &done.song)?.ok_or_else(|| taken(out))?,
        None => saved(beside(song, vocal), &done.song)?.ok_or("there is no name left for the song")?,
    };
    Ok(said(&path, &done, goal, again))
}

/// Whether there is anything to work with, and room for what comes out. Asked before all the work.
fn ready(asked: &Asked) -> Result<(), String> {
    let &Asked { song, files, vocal, .. } = asked;
    let given = files.map_or_else(Vec::new, |(full, inst)| vec![full, inst]);
    if let Some(missing) = given.into_iter().chain([vocal]).find(|path| !Path::new(path).is_file()) {
        return Err(format!("there is no file {missing}"));
    }
    if files.is_none() && !store::song_file(song, "reference.json")?.is_file() {
        return Err(format!(
            "meek doesn't know '{song}' yet. give it the original and its off-vocal too: meek finish {} --full original.flac --inst off-vocal.flac --vocal {}",
            quoted(song),
            quoted(vocal)
        ));
    }
    store::song_dir(song)?;
    asked.out.map_or(Ok(()), free)
}

/// A name the way a shell takes it for one word.
fn quoted(name: &str) -> String {
    format!("'{}'", name.replace('\'', "'\\''"))
}

/// A take as it is in its file, and what only the file tells.
pub(crate) struct Recording {
    pub take: Audio,
    found: Found,
}

pub(crate) fn recording(path: &str) -> Result<Recording, String> {
    let take = load(path)?;
    let own = decode(path, &[])?;
    let rate = SR as f64 * own.len() as f64 / take.len().max(1) as f64;
    let clipped = clipped(&own, rate);
    let found = Found {
        looked: true,
        flat: clipped.is_empty() && flat_topped(&own),
        clipped,
        ..Found::default()
    };
    Ok(Recording { take, found })
}

/// Brings a take to its place in the song, into the middle and to a soft end, and writes down what was wrong with it. `music` is the
/// off-vocal, to look for it in the take, and `notes` are the original's.
pub(crate) fn taken_in(
    raw: Recording,
    original: &Profile,
    ref_k: &[f32],
    music: Option<(&Audio, &Track)>,
    notes: Option<&Notes>,
) -> Result<Placed, String> {
    let Recording { mut take, found } = raw;
    let aside = centred(&mut take);
    let inst = music.map(|(inst, _)| inst);
    let (music, placed) = thread::scope(|s| {
        let take = &take;
        let music = music.map(|(inst, it)| s.spawn(move || music_in(take, inst, it)));
        let placed = placed(take, ref_k, LEAVE_MS * SR as isize / 1000);
        (music.map(|m| m.join().unwrap_or(0.0)), placed)
    });
    let mut placed = placed?;
    let lost = is_lost(&placed, take.len() as f64 / placed.vocal.len() as f64);
    if lost && placed.from_start {
        let vocal = shift(&take, 0, placed.vocal.len())?;
        placed = Placed {
            track: track(&vocal, true),
            vocal,
            lag: 0,
            off: 0,
            sure: true,
            ..placed
        };
    }
    placed.pauses = Pauses::of(&placed.track, &original.spans);
    let leaks = inst.is_some_and(|inst| placed.pauses.leak(&placed.vocal, inst));
    let ends = (take.len() as isize + placed.lag).max(0) as usize;
    placed.found = Found {
        aside,
        moved: placed.lag,
        off: placed.off,
        cut_off: faded(&mut placed.vocal, ends).then_some(ends),
        music,
        leaks,
        noise: placed.pauses.noise(leaks),
        key: notes.and_then(|notes| notes.moved(&Notes::of(&placed.vocal))),
        nowhere: lost,
        from_start: placed.from_start,
        ..found
    };
    Ok(placed)
}

type Known = (Stored, Track, Vec<f32>);

/// A song and its off-vocal, as sound.
enum Song {
    Known(Box<Known>, Audio),
    New(Box<Original>),
}

impl Song {
    /// The song as meek keeps it, unless its files look wrong. A new one is only kept now.
    fn kept(self, song: &str, anyway: bool) -> Result<(Known, Audio), String> {
        let meta = match &self {
            Song::Known(known, _) => &known.0.meta,
            Song::New(new) => &new.meta,
        };
        if let Some(wrong) = meta.wrong.flatten().filter(|_| !anyway) {
            let hint = match wrong {
                Wrong::Strangers => "are --full and --inst from the same song and the same release?",
                Wrong::Swapped => "--full is the song with its singer, --inst the one without.",
            };
            return Err(format!("{}. {hint} --anyway makes the song all the same", wrong.text()));
        }
        let new = match self {
            Song::Known(known, inst) => return Ok((*known, inst)),
            Song::New(new) => new,
        };
        new.keep(song)?;
        Ok((store::load_reference(song)?, new.inst))
    }
}

/// A song that meek knows, and its off-vocal. If `files` are given again, they have to be the same.
fn kept(song: &str, files: Option<(&str, &str)>) -> Result<Song, String> {
    let mut known = store::load_reference(song)?;
    let meta = &known.0.meta;
    let again = format!("to measure the song anew: meek reference {} --full ... --inst ...", quoted(song));
    let given = files.map(|(full, inst)| [full, inst].map(absolute));
    let elsewhere = given.filter(|[full, inst]| [full, inst] != [&meta.full, &meta.inst]);
    let at = elsewhere.as_ref().map_or(&meta.inst, |[_, inst]| inst);
    if !Path::new(at).is_file() {
        return Err(format!(
            "the off-vocal of '{song}' is no longer at {at}. give --full and --inst again"
        ));
    }
    let inst = load(at)?;
    let same = is_same(&inst, &known.1);
    if let Some([full, at]) = &elsewhere {
        let is = meta
            .loudness
            .is_some_and(|l| same && load(full).is_ok_and(|x| (loudness(&x) - l).abs() < 0.05));
        if !is {
            return Err(format!(
                "meek knows '{song}' already, from other files. give this song another name, or {again}"
            ));
        }
        store::moved(song, meta, full, at)?;
    } else if !same {
        return Err(format!(
            "the off-vocal at {at} is not the one that '{song}' was measured with. {again}"
        ));
    }
    let meta = &known.0.meta;
    if !is_complete(meta) && !Path::new(&meta.full).is_file() {
        return Err(format!(
            "an older meek measured '{song}', and its original is no longer at {}. measure it again: meek reference {} --full ... --inst ...",
            meta.full,
            quoted(song)
        ));
    }
    if !complete(song, &mut known.0, &inst)? {
        let full = &known.0.meta.full;
        return Err(format!(
            "the original at {full} is not the one that '{song}' was measured with. {again}"
        ));
    }
    Ok(Song::Known(Box::new(known), inst))
}

/// The notes that the original sings. For a song from an older meek they are worked out from its voice, and kept from then on.
pub(crate) fn notes_of(song: &str) -> Option<Notes> {
    let [kept, voice] = [store::song_file(song, "notes.bin").ok()?, store::song_file(song, "voice.wav").ok()?];
    let made = |path: &Path| path.metadata().and_then(|file| file.modified()).ok();
    // An older meek that measures the song again leaves the notes of the original before that behind.
    if let (true, Ok(bytes)) = (made(&kept) >= made(&voice), std::fs::read(&kept)) {
        return Some(Notes::from_bytes(&bytes));
    }
    let notes = Notes::of(&load(&voice.display().to_string()).ok()?);
    // The next take only waits a little longer without the file.
    let _ = store::write(&kept, notes.to_bytes());
    Some(notes)
}

/// Whether this is the off-vocal that a song was measured with.
pub(crate) fn is_same(inst: &Audio, it: &Track) -> bool {
    same_music(&track(inst, false).k, &it.k)
}

/// Whether two off-vocals are one, by their loudness from frame to frame. Another version of meek or of ffmpeg may read the same
/// file a little differently.
fn same_music(a: &[f32], b: &[f32]) -> bool {
    let apart: Vec<f32> = a.iter().zip(b).map(|(a, b)| (a - b).abs()).collect();
    a.len() == b.len() && mean32(&apart) <= 0.01 * mean32(b)
}

/// How loud the off-vocal is in the original, and how loud the original is, in LUFS. An older meek's number is still better than none.
pub(crate) fn stands(meta: &Meta) -> Result<(Music, f64), String> {
    let music = meta.music.clone().or(meta.sits.map(Music::at));
    music
        .zip(meta.loudness)
        .ok_or_else(|| "nobody knows how loud the original is".into())
}

/// Whether all that this takes is known, or nobody can find out more: an older meek kept less, and the original may be gone.
pub(crate) fn is_complete(meta: &Meta) -> bool {
    meta.loudness.is_some() && meta.music.is_some() || stands(meta).is_ok() && !Path::new(&meta.full).is_file()
}

/// Finds what an older meek didn't write down of a song, from the files it was measured with, and keeps it. Not if another original
/// has the name of the song's own by now: what that one tells would be kept for good. Whether it is the one.
pub(crate) fn complete(song: &str, stored: &mut Stored, inst: &Audio) -> Result<bool, String> {
    let meta = &mut stored.meta;
    if is_complete(meta) {
        return Ok(true);
    }
    let full = load(&meta.full)?;
    let voice = load(&store::song_file(song, "voice.wav")?.display().to_string())?;
    let lag = (meta.lag_ms * SR as f64 / 1000.0).round() as isize;
    let aligned = shift(&full, lag, inst.len())?;
    // The singer's own track may have come at any level.
    let own = if meta.stem.is_some() { 0.1..f64::INFINITY } else { OWN_VOICE };
    if !own.contains(&holds(&aligned, &voice)) {
        return Ok(false);
    }
    meta.loudness = Some(loudness(&full));
    let music = Music::read(&aligned, &voice, inst, stored.profile.bleed);
    meta.sits = Some(music.sung);
    meta.music = Some(music);
    meta.wrong = Some(wrong(&aligned, inst));
    store::completed(song, meta).map(|()| true)
}

/// How loud a voice is in the song that it was taken out of, over how loud it was kept. Music that is left over in it makes it more.
const OWN_VOICE: std::ops::Range<f64> = 0.7..1.6;

/// How loud `voice` is in `song`, sample by sample: 1 as it is, and 0 if it isn't there.
fn holds(song: &Audio, voice: &Audio) -> f64 {
    let sum = |of: fn(f64, f64) -> f64| -> f64 {
        let sides = song.0.iter().zip(&voice.0);
        let both = sides.flat_map(|(song, voice)| song.iter().zip(voice));
        both.map(|(&s, &v)| of(f64::from(s), f64::from(v))).sum()
    };
    sum(|s, v| s * v) / sum(|_, v| v * v)
}

/// How much of the off-vocal is in a take, from 0 to 1, wherever in it the song begins.
fn music_in(take: &Audio, inst: &Audio, it: &Track) -> f64 {
    align_to(inst, &it.k, take, true).map_or(0.0, |found| alike(&found.audio, inst))
}

/// Whether the best place for a take is far off and fits badly. A file that is only a `share` as long as the song can't fit all of it.
fn is_lost(placed: &Placed, share: f64) -> bool {
    placed.lag.abs() > FAR_OFF * SR as isize && placed.corr < FITS * share.min(1.0).sqrt()
}

/// Whether a take is a voice alone, and one that sings this song.
fn is_the_take(vocal: &str, found: &Found) -> Result<(), String> {
    let Some(why) = found.refused(&file_name(vocal)) else {
        return Ok(());
    };
    let way_on = if found.is_mixed() {
        "--anyway makes the song all the same"
    } else if found.from_start {
        "--anyway leaves it where it is, as rendered from the start of the song"
    } else {
        "if it is, render it from the start of the song. --anyway puts it where it fits best"
    };
    Err(format!("{why} {way_on}"))
}

fn said(path: &Path, done: &Done, goal: f64, again: Option<String>) -> String {
    let off = &done.off;
    let mut lines = vec![
        path.display().to_string(),
        format!(
            "{}, {} LUFS, the original {} LUFS, highest peak {} dB, limiter {} dB at most",
            clock(done.song.len() as f64 / SR as f64),
            num(done.loudness, 1),
            num(goal, 1),
            num(done.peak, 1),
            num(done.limited, 1)
        ),
    ];
    if is_quieter(done.loudness, goal) {
        lines.push(format!(
            "it ends {} dB quieter than the original: any louder, and you would hear the limiter",
            num(goal - done.loudness, 1)
        ));
    }
    if off.is_empty() {
        let but = [(done.leaves_tone, "your tone"), (done.is_guess, "the reverb and the echo")];
        let but: Vec<&str> = but.into_iter().filter_map(|(is, what)| is.then_some(what)).collect();
        let but = if but.is_empty() {
            String::new()
        } else {
            format!(", but for {}", but.join(" and "))
        };
        lines.push(format!(
            "by its settings, every reading of your voice is as close to the original as meek can tell{but}"
        ));
    } else {
        lines.push("still off against the original, by its settings:".into());
        lines.extend(off.iter().take(LINES).map(|line| format!("  {line}")));
        if off.len() > LINES {
            lines.push(format!("  and {} more", off.len() - LINES));
        }
    }
    lines.extend(again);
    lines.push("listen to it before you publish it: meek measures, and can't hear whether it is good".into());
    lines.join("\n")
}

fn taken(out: &str) -> String {
    format!("{out} is there already. give --out a name that is free")
}

/// Whether a song can go there.
fn free(out: &str) -> Result<(), String> {
    let path = Path::new(out);
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("wav")) {
        return Err(format!(
            "a finished song is a WAV file. give --out a name that ends in .wav, not {out}"
        ));
    }
    if path.symlink_metadata().is_ok() {
        return Err(taken(out));
    }
    let folder = std::path::absolute(path).ok().and_then(|p| p.parent().map(Path::is_dir));
    if folder == Some(true) {
        Ok(())
    } else {
        Err(format!("there is no folder for {out}"))
    }
}

/// `<song> finished.wav` beside the vocal, then `finished 2` and so on.
fn beside(song: &str, vocal: &str) -> impl Iterator<Item = PathBuf> {
    // A song that an older meek named `AC/DC` is still one file.
    let name = song.replace('/', "-");
    let vocal = PathBuf::from(vocal);
    (1..=u32::MAX).map(move |n| {
        let number = if n == 1 { String::new() } else { format!(" {n}") };
        vocal.with_file_name(format!("{name} finished{number}.wav"))
    })
}

/// Writes a song under the first of these names that is free.
fn saved(names: impl IntoIterator<Item = PathBuf>, x: &Audio) -> Result<Option<PathBuf>, String> {
    let whole = |path: PathBuf| std::path::absolute(&path).unwrap_or(path);
    store::add(names.into_iter().map(whole), |path, tmp| encoded(path, tmp, x, "pcm_s24le"))
}
