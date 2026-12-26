//! From your vocal to a finished song: what `reference` and `check` do, then a match, the sound of it, and the last step.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::thread;

use meek_core::chain::{Chain, Does};
use meek_core::compare::{Report, Status};
use meek_core::dsp::{Audio, SR, shift};
use meek_core::features::{Profile, Track};
use meek_core::fmt::{num, signed};
use meek_core::last::{Finished, loudness, sits};
use meek_core::sound::{Voice, sound};
use meek_core::take::{centred, clipped, hush};
use meek_core::unheard::unheard;

use crate::store::{self, Stored};
use crate::{decode, encode, held, load, measured, placed};

/// A take this close to its place, in milliseconds, was sung there: a singer is late by that much, and a file is not.
const LEAVE_MS: isize = 40;
/// Noise less than this far under the voice can be heard under the words, in dB. A guess, until somebody has listened.
const NOISY: f64 = 35.0;
/// An EQ that goes further than this, in dB, follows the other singer's voice more than their mix.
const FAR: f64 = 8.0;
/// A song that ends this much under the original's loudness is said to be quieter, in LU.
const QUIETER: f64 = 0.3;
/// No more lines than this about what is still off.
const LINES: usize = 8;

/// `files` are the original and its off-vocal, for a song that isn't kept yet.
/// Without an `eq`, a voice keeps its own tone.
pub(crate) fn finish(song: &str, files: Option<(&str, &str)>, vocal: &str, out: Option<&str>, eq: bool) -> Result<String, String> {
    ready(song, files, vocal, out)?;
    eprintln!("listening to {}", if files.is_some() { "the original and to you" } else { "you" });
    let (known, take) = thread::scope(|s| {
        let take = s.spawn(|| recording(vocal));
        let known = song_kept(song, files);
        (known, take.join().unwrap_or_else(|_| Err("the vocal can't be read".into())))
    });
    let ((stored, it, ref_k), inst) = known?;
    let (mut take, cuts) = take?;
    let (sits, goal) = stands(song, &stored, &inst)?;
    let was_on_one_side = centred(&mut take);
    let take = placed(&take, &ref_k, LEAVE_MS * SR as isize / 1000)?;
    let moved = take.lag;
    let original = stored.profile.clone();
    let heard = held(song, (stored, it, ref_k), take, vocal, store::Source::Vocal)?;

    eprintln!("matching you to the original");
    let mut chain = Chain::usual();
    let eqs = chain.steps.iter_mut().filter(|b| matches!(b.does, Does::Eq { .. }));
    eqs.for_each(|b| b.on = eq);
    let chain = heard.rig.matched(&chain, None)?;
    let mut gain = heard.rig.play(&chain).gain;
    let noise = hush(&heard.vocal, &original.spans, &mut gain);
    let mut stays = Vec::new();
    if was_on_one_side {
        stays.push("your voice was only on one side of the file. it is in the middle now".into());
    }
    if moved != 0 {
        let ms = 1000.0 * moved as f64 / SR as f64;
        stays.push(format!(
            "your vocal didn't start with the song. it is moved by {} ms",
            signed(ms, 0)
        ));
    }
    stays.extend(cant_save(&heard.report, &original, &cuts, noise, &chain));
    for line in stays {
        eprintln!("  {line}");
    }

    eprintln!("making the song");
    let voice = Voice {
        vocal: &heard.vocal,
        chain: &chain,
        gain: &gain,
    };
    let done = meek_core::last::finish(sound(&[voice], inst.len()), &inst, sits, goal);
    let path = match out {
        Some(out) => keep_at(PathBuf::from(out), &done.song)?.ok_or_else(|| taken(out))?,
        None => keep_beside(song, vocal, &done.song)?,
    };
    Ok(said(&path, &done, goal, &still_off(&heard.rig.report(&chain)?)))
}

/// Whether there is anything to work with, and room for what comes out. Asked before all the work.
fn ready(song: &str, files: Option<(&str, &str)>, vocal: &str, out: Option<&str>) -> Result<(), String> {
    let given = files.map_or_else(Vec::new, |(full, inst)| vec![full, inst]);
    if let Some(missing) = given.into_iter().chain([vocal]).find(|path| !Path::new(path).is_file()) {
        return Err(format!("there is no file {missing}"));
    }
    if files.is_none() && !store::song_file(song, "reference.json")?.is_file() {
        return Err(format!(
            "meek doesn't know '{song}' yet. give it the original and its off-vocal too: meek finish '{song}' --full original.flac --inst off-vocal.flac --vocal {vocal}"
        ));
    }
    out.map_or(Ok(()), free)
}

/// The take, and where it is clipped, in seconds.
fn recording(path: &str) -> Result<(Audio, Vec<f64>), String> {
    let take = load(path)?;
    let own = decode(path, &[])?;
    let rate = SR as f64 * own.len() as f64 / take.len().max(1) as f64;
    Ok((take, clipped(&own, rate)))
}

type Known = (Stored, Track, Vec<f32>);

/// The song as meek keeps it, and its off-vocal. With `files` it is measured first.
fn song_kept(song: &str, files: Option<(&str, &str)>) -> Result<(Known, Audio), String> {
    if let Some((full, inst)) = files {
        let (_, inst) = measured(song, full, inst, None, None, None)?;
        return Ok((store::load_reference(song)?, inst));
    }
    let known = store::load_reference(song)?;
    let at = &known.0.meta.inst;
    if !Path::new(at).is_file() {
        return Err(format!(
            "the off-vocal of '{song}' is no longer at {at}. give --full and --inst again"
        ));
    }
    let inst = load(at)?;
    Ok((known, inst))
}

/// How much louder the off-vocal is in the original than in its own file, in dB, and how loud the original is, in LUFS.
fn stands(song: &str, stored: &Stored, inst: &Audio) -> Result<(f64, f64), String> {
    let meta = &stored.meta;
    if let (Some(sits), Some(loudness)) = (meta.sits, meta.loudness) {
        return Ok((sits, loudness));
    }
    let full = load(&meta.full)?;
    let voice = load(&store::song_file(song, "voice.wav")?.display().to_string())?;
    let lag = (meta.lag_ms * SR as f64 / 1000.0).round() as isize;
    Ok((sits(&shift(&full, lag, inst.len())?, &voice, inst), loudness(&full)))
}

fn clock(seconds: f64) -> String {
    format!("{}:{:02}", seconds as u64 / 60, seconds as u64 % 60)
}

/// What no setting puts right, for the singer to know before they wait for the song.
fn cant_save(report: &Report, original: &Profile, cuts: &[f64], noise: f64, chain: &Chain) -> Vec<String> {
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
            "there is noise {} dB under your voice: the room, or music from your headphones. it is off between your lines, and stays under your words",
            num(noise, 0)
        ));
    }
    let echoey = |r: &&meek_core::compare::Row| r.key == "tail_early" && r.status == Status::Fix && r.diff > 0.0;
    if let Some(room) = report.space.iter().find(echoey) {
        lines.push(format!(
            "just after the lines you are {} dB louder than the original's reverb. that is the room you sang in, or notes you hold longer, and it stays. your voice gets less reverb for it",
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
    lines.extend(unheard(original).map(|found| found.full()));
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

/// What is still not as in the original once the chain is set.
fn still_off(report: &Report) -> Vec<String> {
    let by = |key: &str, diff: f64| {
        let unit = if key == "tail_rt60" { "s" } else { "dB" };
        let digits = if key == "tail_rt60" { 2 } else { 1 };
        format!("{} {} {unit}", word(key), signed(diff, digits))
    };
    let rows = report.dynamics.iter().chain(&report.space).filter(|r| r.status == Status::Fix);
    let mut lines: Vec<String> = rows.map(|r| by(r.key, r.diff)).collect();
    if report.delay.status == Status::Fix {
        lines.push("delay".into());
    }
    if report.tone.fit.as_ref().is_some_and(|fit| !fit.bands.is_empty()) {
        lines.push("tone".into());
    }
    let parts = report.sections.iter().filter(|s| s.status == Status::Fix);
    lines.extend(parts.map(|s| format!("{} at {}: level {} dB", s.name, clock(s.start), signed(s.diff, 1))));
    lines.extend(report.odd.iter().map(|odd| {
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

fn said(path: &Path, done: &Finished, goal: f64, off: &[String]) -> String {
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
        lines.push("by its settings, every reading of your voice is as close to the original as meek can tell".into());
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

/// `<song> finished.wav` beside the vocal, or `finished 2` and so on if there is one.
fn keep_beside(song: &str, vocal: &str, x: &Audio) -> Result<PathBuf, String> {
    // A song that an older meek named `AC/DC` is still one file.
    let name = song.replace('/', "-");
    let mut n = 1;
    loop {
        let file = if n == 1 {
            format!("{name} finished.wav")
        } else {
            format!("{name} finished {n}.wav")
        };
        if let Some(path) = keep_at(Path::new(vocal).with_file_name(file), x)? {
            return Ok(path);
        }
        n += 1;
    }
}

/// Writes a song, unless something has that name. The name is claimed with an empty file first, so that nothing is ever
/// written over, and the song only takes its place once it is whole.
fn keep_at(path: PathBuf, x: &Audio) -> Result<Option<PathBuf>, String> {
    let path = std::path::absolute(&path).unwrap_or(path);
    match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
        Ok(_) => {}
        Err(e) if e.kind() == ErrorKind::AlreadyExists => return Ok(None),
        Err(e) => return Err(store::cant_save(&path, e)),
    }
    let done = store::replace(&path, |tmp| encode(&tmp.display().to_string(), x, "pcm_s24le"));
    if done.is_err() {
        let _ = fs::remove_file(&path);
    }
    done.map(|()| Some(path))
}
