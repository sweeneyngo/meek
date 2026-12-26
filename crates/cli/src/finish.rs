//! From your vocal to a finished song: what `reference` and `check` do, then a match, the sound of it, and the last step.

use std::path::{Path, PathBuf};
use std::thread;

use meek_core::align::align_to;
use meek_core::careful::{Guess, Moments};
use meek_core::chain::{Chain, Does};
use meek_core::compare::{Report, Status};
use meek_core::dsp::{Audio, HOP, SR, shift};
use meek_core::features::{Profile, Track, track};
use meek_core::files::{Wrong, alike};
use meek_core::fmt::{num, signed};
use meek_core::last::{Finished, loudness, sits};
use meek_core::sound::{Voice, sound};
use meek_core::stats::mean32;
use meek_core::take::{Aside, centred, clipped, faded, flat_topped, hush};
use meek_core::unheard::unheard;

use crate::store::{self, Stored};
use crate::{Original, Placed, absolute, decode, encoded, file_name, held, load, measured, placed};

/// A take this close to its place, in milliseconds, was sung there: a singer is late by that much, and a file is not.
const LEAVE_MS: isize = 40;
/// From here on it is said that a take is late or early all through, in milliseconds.
const LATE_MS: isize = 20;
/// A take that has to be moved by more than this, in seconds, and that fits the original no better than this, is not from this song.
/// The right takes tried reached 0.45 and more, wrong files 0.16 to 0.34.
const FAR_OFF: isize = 1;
const FITS: f64 = 0.35;
/// A vocal this much like the off-vocal has it inside. One without music is next to 0, a whole mix at 0.7.
const MIXED: f64 = 0.3;
/// Noise less than this far under the voice can be heard under the words, in dB. A guess, until somebody has listened.
const NOISY: f64 = 35.0;
/// An EQ that goes further than this, in dB, follows the other singer's voice more than their mix.
const FAR: f64 = 8.0;
/// A song that ends this much under the original's loudness is said to be quieter, in LU.
const QUIETER: f64 = 0.3;
/// No more lines than this about what is still off.
const LINES: usize = 8;
/// Words that are off for this share of the time are named, and so is a voice that is off by this much at a usual moment, in dB.
const OFTEN: f64 = 0.12;
const OFF: f64 = 1.0;

/// What somebody wants finished.
pub(crate) struct Asked<'a> {
    pub song: &'a str,
    /// The original and its off-vocal, for a song that isn't kept yet.
    pub files: Option<(&'a str, &'a str)>,
    pub vocal: &'a str,
    pub out: Option<&'a str>,
    /// Without it, a voice keeps its own tone.
    pub eq: bool,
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
    let (Recording { mut take, cuts, is_flat }, known) = (take?, known?);
    let ((stored, it, ref_k), inst) = known.kept(song, asked.anyway)?;
    let (sits, goal) = stands(song, &stored, &inst)?;
    let aside = centred(&mut take);
    let (music, placed) = thread::scope(|s| {
        let music = s.spawn(|| music_in(&take, &inst, &it));
        let placed = placed(&take, &ref_k, LEAVE_MS * SR as isize / 1000);
        (music.join().unwrap_or(0.0), placed)
    });
    let lost = placed.as_ref().is_ok_and(|p| is_lost(p, take.len() as f64 / inst.len() as f64));
    if !asked.anyway {
        is_the_take(vocal, music, placed.as_ref().ok().filter(|_| lost))?;
    }
    let mut placed = placed?;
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
    let ends = (take.len() as isize + placed.lag).max(0) as usize;
    let cut_off = faded(&mut placed.vocal, ends).then_some(ends);
    let mut stays = about(&placed, aside, cut_off, &inst);
    let original = stored.profile.clone();
    let heard = held(song, (stored, it, ref_k), placed, vocal, store::Source::Vocal)?;

    eprintln!("matching you to the original");
    let mut chain = Chain::usual();
    let eqs = chain.steps.iter_mut().filter(|b| matches!(b.does, Does::Eq { .. }));
    eqs.for_each(|b| b.on = asked.eq);
    let (chain, guess) = heard.rig.careful(&chain)?;
    let mut gain = heard.rig.play(&chain).gain;
    let noise = hush(&heard.vocal, &original.spans, &mut gain);
    stays.extend(cant_save(&heard.report, &cuts, noise, &chain));
    if is_flat {
        stays.push("your voice is flat at the top of its file. it was clipped before the file was made, or pressed by a limiter, and that can still be heard".into());
    }
    stays.extend(guess.map(|guess| guessed(guess, &original)));
    for line in stays {
        eprintln!("  {line}");
    }

    eprintln!("making the song");
    let voice = Voice {
        vocal: &heard.vocal,
        places: &heard.rig.places(&chain),
        gain: &gain,
    };
    let done = meek_core::last::finish(sound(&[voice], inst.len()), &inst, sits, goal);
    let path = match asked.out {
        Some(out) => saved([PathBuf::from(out)], &done.song)?.ok_or_else(|| taken(out))?,
        None => saved(beside(song, vocal), &done.song)?.ok_or("there is no name left for the song")?,
    };
    let off = still_off(&heard.rig.report(&chain)?, &heard.rig.moments(&chain), guess.is_some());
    Ok(said(&path, &done, goal, &off, guess.is_some()))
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

struct Recording {
    take: Audio,
    /// Where it is clipped, in seconds.
    cuts: Vec<f64>,
    /// Whether it was clipped before it became this file.
    is_flat: bool,
}

fn recording(path: &str) -> Result<Recording, String> {
    let take = load(path)?;
    let own = decode(path, &[])?;
    let rate = SR as f64 * own.len() as f64 / take.len().max(1) as f64;
    let cuts = clipped(&own, rate);
    Ok(Recording {
        take,
        is_flat: cuts.is_empty() && flat_topped(&own),
        cuts,
    })
}

type Known = (Stored, Track, Vec<f32>);

/// A song and its off-vocal, as sound.
enum Song {
    Known(Box<Known>, Audio),
    New(Box<Original>),
}

impl Song {
    /// The song as meek keeps it. A new one is kept now, unless its files look wrong.
    fn kept(self, song: &str, anyway: bool) -> Result<(Known, Audio), String> {
        let new = match self {
            Song::Known(known, inst) => return Ok((*known, inst)),
            Song::New(new) => new,
        };
        let go_on = "--anyway makes the song all the same";
        match new.wrong.filter(|_| !anyway) {
            Some(Wrong::Strangers) => {
                return Err(format!(
                    "the off-vocal is not the music of this original. are --full and --inst from the same song and the same release? {go_on}"
                ));
            }
            Some(Wrong::Swapped) => {
                return Err(format!(
                    "the voice is in the off-vocal and not in the original. --full is the song with its singer, --inst the one without. {go_on}"
                ));
            }
            None => {}
        }
        new.keep(song)?;
        Ok((store::load_reference(song)?, new.inst))
    }
}

/// A song that meek knows, and its off-vocal. If `files` are given again, they have to be the same.
fn kept(song: &str, files: Option<(&str, &str)>) -> Result<Song, String> {
    let known = store::load_reference(song)?;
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
    let same = same_music(&track(&inst, false).k, &known.1.k);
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
    Ok(Song::Known(Box::new(known), inst))
}

/// Whether two off-vocals are one, by their loudness from frame to frame. Another version of meek or of ffmpeg may read the same
/// file a little differently.
fn same_music(a: &[f32], b: &[f32]) -> bool {
    let apart: Vec<f32> = a.iter().zip(b).map(|(a, b)| (a - b).abs()).collect();
    a.len() == b.len() && mean32(&apart) <= 0.01 * mean32(b)
}

/// How much louder the off-vocal is in the original than in its own file, in dB, and how loud the original is, in LUFS.
fn stands(song: &str, stored: &Stored, inst: &Audio) -> Result<(f64, f64), String> {
    let meta = &stored.meta;
    if let (Some(sits), Some(loudness)) = (meta.sits, meta.loudness) {
        return Ok((sits, loudness));
    }
    if !Path::new(&meta.full).is_file() {
        return Err(format!(
            "an older meek measured '{song}', and its original is no longer at {}. measure it again: meek reference {} --full ... --inst ...",
            meta.full,
            quoted(song)
        ));
    }
    let full = load(&meta.full)?;
    let voice = load(&store::song_file(song, "voice.wav")?.display().to_string())?;
    let lag = (meta.lag_ms * SR as f64 / 1000.0).round() as isize;
    Ok((sits(&shift(&full, lag, inst.len())?, &voice, inst), loudness(&full)))
}

/// How much of the off-vocal is in a take, from 0 to 1, wherever in it the song begins.
fn music_in(take: &Audio, inst: &Audio, it: &Track) -> f64 {
    align_to(inst, &it.k, take, true).map_or(0.0, |found| alike(&found.audio, inst))
}

/// Whether the best place for a take is far off and fits badly. A file that is only a `share` as long as the song can't fit all of it.
fn is_lost(placed: &Placed, share: f64) -> bool {
    placed.lag.abs() > FAR_OFF * SR as isize && placed.corr < FITS * share.min(1.0).sqrt()
}

/// Whether a take is a voice alone, and one that sings this song. One that is `lost` fits it nowhere.
fn is_the_take(vocal: &str, music: f64, lost: Option<&Placed>) -> Result<(), String> {
    let file = file_name(vocal);
    if music > MIXED {
        return Err(format!(
            "the song's music is in {file}, and it would be in the finished song twice. render your voice alone. --anyway makes the song all the same"
        ));
    }
    let way_on = match lost {
        None => return Ok(()),
        Some(p) if p.from_start => "--anyway leaves it where it is, as rendered from the start of the song",
        Some(_) => "if it is, render it from the start of the song. --anyway puts it where it fits best",
    };
    Err(format!("{file} fits this song nowhere well. is it the right take? {way_on}"))
}

/// What was done to the take, and where it is in the song. `cut_off` is where it stops in the middle of a note, in samples.
fn about(placed: &Placed, aside: Option<Aside>, cut_off: Option<usize>, inst: &Audio) -> Vec<String> {
    let mut lines = Vec::new();
    lines.extend(aside.map(|aside| match aside {
        Aside::OneSide => "your voice was only on one side of the file. it is in the middle now".into(),
        Aside::Leaning => "your voice was louder on one side of the file. it is in the middle now".into(),
    }));
    let ms = |samples: isize| 1000 * samples / SR as isize;
    if placed.lag != 0 {
        lines.push(format!(
            "your vocal didn't start with the song. it is moved by {} ms",
            signed(ms(placed.lag) as f64, 0)
        ));
    } else if ms(placed.off).abs() >= LATE_MS {
        lines.push(format!(
            "you sing about {} ms {} the original all through. that stays",
            ms(placed.off).abs(),
            if placed.off < 0 { "after" } else { "before" }
        ));
    }
    if let Some(end) = cut_off {
        lines.push(if end + HOP >= inst.len() {
            "your last note goes on after the music is over. it fades out there".into()
        } else {
            format!(
                "your file stops in the middle of a note at {}. it fades out there",
                clock(end as f64 / SR as f64)
            )
        });
    }
    lines
}

/// Why the reverb is a guess.
fn guessed(guess: Guess, original: &Profile) -> String {
    match guess {
        Guess::Files => {
            let found = unheard(original).map_or_else(String::new, |found| found.full() + " ");
            format!("{found}your voice gets an ordinary reverb, and it may miss an echo")
        }
        Guess::Rests(n) => {
            let times = match n {
                0 => "never rests".into(),
                1 => "rests only once".into(),
                n => format!("rests only {n} times"),
            };
            format!(
                "the original {times} for long enough to hear its reverb well, so yours may be a little off, and an echo may be missing"
            )
        }
        Guess::Drowned => "the original's reverb is hardly louder than what is left of its music, so how long it is is a guess".into(),
        Guess::Misread => "something else sounds in the original's rests, such as a breath, so how long its reverb is is a guess".into(),
    }
}

fn clock(seconds: f64) -> String {
    format!("{}:{:02}", seconds as u64 / 60, seconds as u64 % 60)
}

/// What no setting puts right, for the singer to know before they wait for the song.
fn cant_save(report: &Report, cuts: &[f64], noise: f64, chain: &Chain) -> Vec<String> {
    let mut lines = Vec::new();
    if !report.missing.is_empty() {
        // Lines with hardly a breath between them are one gap for whoever reads this.
        let mut gaps: Vec<[f64; 2]> = Vec::new();
        for &[a, b] in &report.missing {
            match gaps.last_mut() {
                Some(gap) if a - gap[1] < 3.0 => gap[1] = b,
                _ => gaps.push([a, b]),
            }
        }
        let some: Vec<String> = gaps
            .iter()
            .take(4)
            .map(|[a, b]| format!("{} to {}", clock(*a), clock(*b)))
            .collect();
        let more = if gaps.len() > 4 { ", and more" } else { "" };
        lines.push(format!("the original sings here and you don't: {}{more}", some.join(", ")));
    }
    if let Some(first) = cuts.first() {
        let places = if cuts.len() == 1 {
            "once".into()
        } else {
            format!("in {} places, first", cuts.len())
        };
        lines.push(format!(
            "your file is clipped {places} at {}. that can still be heard",
            clock(*first)
        ));
    }
    if noise < NOISY {
        lines.push(format!(
            "there is noise {} dB under your voice: the room, or music from your headphones. it is off in the longer rests, and stays under your words",
            num(noise, 0)
        ));
    }
    let echoey = |r: &&meek_core::compare::Row| r.key == "tail_early" && r.status == Status::Fix && r.diff > 0.0;
    if let Some(room) = report.space.iter().find(echoey) {
        lines.push(format!(
            "just after the lines you are {} dB louder than the original's reverb. that is the room you sang in, or notes you hold longer, and it stays",
            num(room.diff, 0)
        ));
    }
    let bands = chain.blocks().filter_map(|b| match &b.does {
        Does::Eq { bands } => Some(bands),
        _ => None,
    });
    let most = bands.flatten().max_by(|a, b| a.gain.abs().total_cmp(&b.gain.abs()));
    if let Some(band) = most.filter(|b| b.gain.abs() > FAR) {
        lines.push(format!(
            "the eq goes {} dB at {} kHz to sound like the original. some of that is the other singer's own voice, and may not suit yours. --no-eq leaves your tone as it is",
            signed(band.gain, 1),
            num(band.freq / 1000.0, 2)
        ));
    }
    lines
}

/// A reading in the words of the page.
fn word(key: &str) -> &str {
    match key {
        "spread" => "swing",
        "micro" => "evenness",
        "presence_p10" => "presence",
        "sib_peak" => "esses",
        "tail_early" => "reverb",
        "tail_rt60" => "reverb decay",
        "tail_highs" => "reverb highs",
        "tail_lows" => "reverb lows",
        "tail_width" => "reverb width",
        other => other,
    }
}

/// What is still not as in the original once the chain is set. A reverb that is a guess has nothing to be held against.
fn still_off(report: &Report, moments: &Moments, is_guess: bool) -> Vec<String> {
    let known = |key: &str| !is_guess || !(key.starts_with("tail") || key == "delay");
    let by = |key: &str, diff: f64| {
        let unit = if key == "tail_rt60" { "s" } else { "dB" };
        let digits = if key == "tail_rt60" { 2 } else { 1 };
        format!("{} {} {unit}", word(key), signed(diff, digits))
    };
    let mut lines = Vec::new();
    if moments.off.abs() >= OFF || moments.far >= OFTEN {
        lines.push(format!(
            "single words: {} dB at a usual moment, and over {} dB off for {}% of the time",
            signed(moments.off, 1),
            num(meek_core::careful::FAR, 0),
            num(100.0 * moments.far, 0)
        ));
    }
    let rows = report.dynamics.iter().chain(&report.space).filter(|r| r.status == Status::Fix);
    lines.extend(rows.filter(|r| known(r.key)).map(|r| by(r.key, r.diff)));
    if report.delay.status == Status::Fix && known("delay") {
        lines.push("delay".into());
    }
    if report.tone.fit.as_ref().is_some_and(|fit| !fit.bands.is_empty()) {
        lines.push("tone".into());
    }
    let parts = report.sections.iter().filter(|s| s.status == Status::Fix);
    lines.extend(parts.map(|s| format!("{} at {}: level {} dB", s.name, clock(s.start), signed(s.diff, 1))));
    lines.extend(report.odd.iter().filter(|odd| known(odd.key)).map(|odd| {
        // A tone and a delay have more to them than one number.
        let what = if matches!(odd.key, "tone" | "delay") {
            odd.key.into()
        } else {
            by(odd.key, odd.diff)
        };
        format!("only in {}: {what}", odd.part)
    }));
    lines
}

fn said(path: &Path, done: &Finished, goal: f64, off: &[String], is_guess: bool) -> String {
    let most = done.gain.iter().copied().fold(1.0, f32::min);
    let mut lines = vec![
        path.display().to_string(),
        format!(
            "{}, {} LUFS, the original {} LUFS, highest peak {} dB, limiter {} dB at most",
            clock(done.song.len() as f64 / SR as f64),
            num(done.loudness, 1),
            num(goal, 1),
            num(done.peak, 1),
            num((20.0 * f64::from(most).log10()).abs(), 1)
        ),
    ];
    if done.loudness < goal - QUIETER {
        lines.push(format!(
            "it ends {} dB quieter than the original: any louder, and you would hear the limiter",
            num(goal - done.loudness, 1)
        ));
    }
    if off.is_empty() {
        let but = if is_guess { ", but for the reverb and the echo" } else { "" };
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
