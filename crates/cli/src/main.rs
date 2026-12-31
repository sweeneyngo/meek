mod finish;
mod logo;
mod prepare;
mod records;
mod store;
mod verify;

use std::io::Write;
use std::path::Path;
use std::process::{Command, ExitCode, Stdio};
use std::thread;

use clap::{Args, Parser, Subcommand};
use meek_core::align::{Aligned, align_to, place, separate, separate_at};
use meek_core::compare::{analyse_with, render};
use meek_core::dsp::{Audio, HOP, SR, envelope, shift};
use meek_core::features::{Profile, SCALARS, Track, profile, track};
use meek_core::files::{Wrong, wrong};
use meek_core::fmt::{num, signed};
use meek_core::last::loudness;
use meek_core::mixer::{Checked, Rig};
use meek_core::music::Music;
use meek_core::notes::Notes;
use meek_core::sections::{Section, parse};
use meek_core::sort::Laid;
use meek_core::take::{Found, Pauses};
use meek_core::tone::known;
use meek_core::unheard::unheard;
use serde::{Deserialize, Serialize};

#[derive(Parser)]
#[command(
    name = "meek",
    version,
    before_help = logo::banner(),
    help_template = "{before-help}{usage-heading} {usage}\n\n{all-args}"
)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// AA v1: prepare a REAPER session from two aligned files
    Prepare(prepare::Options),
    /// Check whether a REAPER mix equals its wet vocal plus backing
    VerifyRender(verify::Options),
    /// Compare a local REAPER snapshot with the original AA plan
    Retained {
        #[arg(long)]
        bundle: std::path::PathBuf,
        #[arg(long)]
        snapshot: std::path::PathBuf,
        /// Show a readable summary instead of the default JSON
        #[arg(long)]
        text: bool,
    },
    /// AA v1: learn from finished records, or compare a mix with them
    #[command(subcommand)]
    Records(records::Cmd),
    /// measure a supplied stem or estimate the reference vocal by subtracting the off-vocal
    Reference {
        song: String,
        /// original full version
        #[arg(long)]
        full: String,
        /// off-vocal (the same file you mix on)
        #[arg(long)]
        inst: String,
        /// original vocal stem, if you have it (skips subtraction)
        #[arg(long)]
        stem: Option<String>,
        /// save the supplied stem or vocal estimate for review. Subtraction can leave backing or remove vocal detail
        #[arg(long)]
        save_vocal: Option<String>,
        /// name the sections yourself: '0:00 Intro, 0:14 Verse 1, 0:45 Chorus' (default: detected)
        #[arg(long)]
        sections: Option<String>,
    },
    /// compare your vocal against the song's reference
    Check {
        song: String,
        #[command(flatten)]
        source: Source,
        #[arg(long)]
        save_vocal: Option<String>,
    },
    /// make a finished song: your vocal, mixed like the original's, on the off-vocal, as loud as the original
    Finish {
        /// the song's name in meek, or a new one
        song: String,
        /// your vocal, sung over the off-vocal
        #[arg(long)]
        vocal: String,
        /// original full version, for a song that meek doesn't know yet
        #[arg(long, requires = "inst")]
        full: Option<String>,
        /// off-vocal (the same file you sang over), for a song that meek doesn't know yet
        #[arg(long, requires = "full")]
        inst: Option<String>,
        /// write the song here (default: '<song> finished.wav' beside your vocal)
        #[arg(long)]
        out: Option<String>,
        /// leave the tone of your voice as it is. The eq goes a part of the way to the original's, and some of that is the other singer's own voice
        #[arg(long)]
        no_eq: bool,
        /// leave every word as loud as you sang it. Without this, words that jump out of their line go back towards it
        #[arg(long)]
        no_words: bool,
        /// make the song even if a file looks like the wrong one
        #[arg(long)]
        anyway: bool,
    },
    /// table of every song's original and your latest check
    Baseline,
}

#[derive(Args)]
#[group(required = true, multiple = false)]
struct Source {
    /// your processed vocal bus (with FX returns), rendered on the off-vocal's timeline
    #[arg(long)]
    vocal: Option<String>,
    /// your full mix before mastering; the off-vocal is subtracted
    #[arg(long)]
    mix: Option<String>,
}

/// A vocal this far under the original's is noise, not a quiet take.
const TOO_QUIET: f64 = -45.0;

fn file_name(path: &str) -> String {
    Path::new(path).file_name().unwrap_or_default().to_string_lossy().into_owned()
}

/// The whole path, for ffmpeg: it takes a name with a colon in it for an address, and one that begins with a dash for an option.
fn whole(path: &str) -> String {
    std::path::absolute(path).map_or_else(|_| path.to_string(), |p| p.display().to_string())
}

/// Most people meet this on their first run, so say what to do about it.
pub(crate) fn missing(program: &str, e: &std::io::Error) -> String {
    let help = match e.kind() {
        std::io::ErrorKind::NotFound if cfg!(windows) => ". Install FFmpeg with \"winget install Gyan.FFmpeg\", then open a new terminal",
        std::io::ErrorKind::NotFound => ". Install FFmpeg, then open a new terminal",
        _ => "",
    };
    format!("{program} unavailable: {e}{help}")
}

pub(crate) fn load(path: &str) -> Result<Audio, String> {
    decode(path, &["-ar", &SR.to_string()])
}

/// Both sides of a file, as many samples a second as `rate` tells ffmpeg to make of it.
fn decode(path: &str, rate: &[&str]) -> Result<Audio, String> {
    let out = Command::new("ffmpeg")
        .args(["-v", "error", "-i", &whole(path), "-ac", "2"])
        .args(rate)
        .args(["-f", "f32le", "-"])
        .output()
        .map_err(|e| missing("ffmpeg", &e))?;
    if !out.status.success() {
        eprint!("{}", String::from_utf8_lossy(&out.stderr));
        return Err(format!("{} can't be read. Is it a sound file?", file_name(path)));
    }
    let channel = |c: usize| {
        out.stdout
            .chunks_exact(8)
            .map(|f| f32::from_le_bytes([f[4 * c], f[4 * c + 1], f[4 * c + 2], f[4 * c + 3]]))
            .collect()
    };
    Ok(Audio([channel(0), channel(1)]))
}

pub(crate) fn save(path: &str, x: &Audio) -> Result<(), String> {
    encode(path, x, "pcm_f32le")
}

fn encode(path: &str, x: &Audio, codec: &str) -> Result<(), String> {
    let mut child = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-y",
            "-f",
            "f32le",
            "-ar",
            &SR.to_string(),
            "-ac",
            "2",
            "-i",
            "-",
            "-c:a",
            codec,
            &whole(path),
        ])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| missing("ffmpeg", &e))?;
    let bytes: Vec<u8> = x.0[0]
        .iter()
        .zip(&x.0[1])
        .flat_map(|(a, b)| [a.to_le_bytes(), b.to_le_bytes()])
        .flatten()
        .collect();
    // Without room on the disk ffmpeg stops listening. It says why, and only its end tells whether the file is whole.
    let heard = child.stdin.take().ok_or("ffmpeg has no stdin")?.write_all(&bytes);
    let status = child.wait().map_err(|e| e.to_string())?;
    if status.success() && heard.is_ok() {
        Ok(())
    } else {
        Err(format!("ffmpeg couldn't write {path}. Is the disk full?"))
    }
}

/// Writes sound into `tmp`, which is to become `path`.
fn encoded(path: &Path, tmp: &Path, x: &Audio, codec: &str) -> Result<(), String> {
    encode(&tmp.display().to_string(), x, codec).map_err(|_| store::cant_save(path, "is the disk full?"))
}

fn absolute(path: &str) -> String {
    std::fs::canonicalize(path).map_or_else(|_| path.to_string(), |p| p.display().to_string())
}

pub(crate) fn reference(
    song: &str,
    full: &str,
    inst_path: &str,
    stem: Option<&str>,
    save_vocal: Option<&str>,
    parts: Option<Parts>,
    laid: Option<Laid>,
) -> Result<String, String> {
    store::song_dir(song)?;
    measured(full, inst_path, stem, save_vocal, parts, laid)?.keep(song)
}

/// The parts of a song, where meek isn't to find them by itself.
#[derive(Serialize, Deserialize)]
pub(crate) enum Parts {
    /// As a person writes them.
    Marked(String),
    /// Those it has, when the same off-vocal is measured again.
    Kept(Vec<Section>),
}

/// An original that is measured, and not kept yet.
struct Original {
    meta: store::Meta,
    profile: Profile,
    /// Its off-vocal, as sound and as numbers.
    inst: Audio,
    it: Track,
    voice: Audio,
    loud: Vec<f32>,
}

/// `laid` is what is known already of how the two files lie on each other.
fn measured(
    full: &str,
    inst_path: &str,
    stem: Option<&str>,
    save_vocal: Option<&str>,
    parts: Option<Parts>,
    laid: Option<Laid>,
) -> Result<Original, String> {
    let inst = load(inst_path)?;
    let it = track(&inst, false);
    let song_file = load(full)?;
    let (vocal, vt, bleed_db, bleed_bands, lag, corr) = if let Some(stem) = stem {
        let full_aligned = match laid {
            Some(Laid { lag, corr, .. }) => Aligned {
                audio: shift(&song_file, lag, inst.len())?,
                lag,
                corr,
            },
            None => align_to(&inst, &it.k, &song_file, true)?,
        };
        let vocal = align_to(&full_aligned.audio, &track(&full_aligned.audio, false).k, &load(stem)?, true)?.audio;
        let vt = track(&vocal, true);
        (vocal, vt, -120.0, None, full_aligned.lag, full_aligned.corr)
    } else {
        let s = match laid {
            Some(Laid { lag, corr, .. }) => separate_at(&song_file, &inst, &it, lag, corr)?,
            None => separate(&song_file, &inst, &it)?,
        };
        (s.vocal, s.track, s.bleed_db, Some(s.bleed_bands), s.lag, s.corr)
    };
    if let Some(path) = save_vocal {
        save(path, &vocal)?;
    }
    let aligned = shift(&song_file, lag, inst.len())?;
    let looks = wrong(&aligned, &inst);
    // Laying the two on each other has told more already, but for whether anybody sings there at all.
    let wrong = laid.map_or(looks, |laid| laid.wrong.or(looks.filter(|wrong| *wrong == Wrong::Twins)));
    // With another song's off-vocal there may be no line to hear, and that is the reason to give.
    let mut profile = profile(&vt, &it, bleed_db, bleed_bands, None).map_err(|why| wrong.map_or(why, |wrong| wrong.text().into()))?;
    match parts {
        Some(Parts::Marked(marks)) => profile.sections = parse(&marks, &it)?,
        Some(Parts::Kept(sections)) => profile.sections = sections,
        None => {}
    }
    let music = Music::read(&aligned, &vocal, &inst, bleed_db);
    let meta = store::Meta {
        full: absolute(full),
        inst: absolute(inst_path),
        stem: stem.map(String::from),
        lag_ms: 1000.0 * lag as f64 / SR as f64,
        onset_corr: corr,
        loudness: Some(loudness(&song_file)),
        sits: Some(music.sung),
        music: Some(music),
        wrong: Some(wrong),
        anyway: false,
    };
    Ok(Original {
        meta,
        profile,
        inst,
        it,
        voice: vocal,
        loud: vt.k,
    })
}

// A supplied stem has a placeholder bleed value. Only the source tells us whether it was measured.
fn reference_source(supplied: bool, bleed: f64) -> String {
    if supplied {
        return "supplied stem, bleed unmeasured".into();
    }
    let residual = if bleed.is_finite() {
        format!("residual vs inst p10 {} dB", num(bleed, 0))
    } else {
        "residual level unavailable".into()
    };
    format!("vocal estimate by subtraction ({residual}). Backing may remain or vocal detail may be lost")
}

impl Original {
    /// Keeps it as `song`, and says what it is like.
    fn keep(&self, song: &str) -> Result<String, String> {
        let p = &self.profile;
        let [voice, notes] = ["voice.wav", "notes.bin"].map(|file| store::song_file(song, file));
        let (voice, notes, heard) = (voice?, notes?, Notes::of(&self.voice).to_bytes());
        // The last check goes with the reference before, so on a full disk that has to be found out first.
        store::new_folder(song)?;
        store::replace(&voice, |voice_tmp| {
            encoded(&voice, voice_tmp, &self.voice, "pcm_f32le")?;
            store::replace(&notes, |notes_tmp| {
                std::fs::write(notes_tmp, heard).map_err(|e| store::cant_save(&notes, e))?;
                store::save_reference(song, &self.meta, p, &self.it, &self.loud)
            })
        })?;
        let warning = unheard(p).map_or_else(String::new, |found| format!("\n{}", found.full()));
        Ok(format!(
            "{song}: full aligned {} ms, {} phrases, vocal {} dB vs inst, voice {}-{} Hz\nReference: {}{warning}",
            signed(self.meta.lag_ms, 1),
            p.phrases.len(),
            signed(p.level, 1),
            num(p.f0[0], 0),
            num(p.f0[2], 0),
            reference_source(self.meta.stem.is_some(), p.bleed)
        ))
    }
}

/// A vocal at its place in the song, measured.
struct Placed {
    vocal: Audio,
    track: Track,
    bleed_db: f64,
    bleed_bands: Option<Vec<f64>>,
    lag: isize,
    /// How far it was from its place, moved there or not.
    off: isize,
    corr: f64,
    sure: bool,
    /// Whether it looks rendered from the start of the song.
    from_start: bool,
    found: Found,
    /// Where nothing of it counts. A whole mix has none: what is left of its music is known already.
    pauses: Pauses,
}

/// Finds where in the song a vocal belongs, by the original's loudness. One that is no more than `leave` samples from there
/// stays where it is.
fn placed(raw: &Audio, ref_k: &[f32], leave: isize) -> Result<Placed, String> {
    let found = place(&envelope(ref_k), &envelope(&track(raw, false).k));
    let lag = if found.lag.abs() <= leave { 0 } else { found.lag };
    let vocal = shift(raw, lag, HOP * (ref_k.len() - 1))?;
    Ok(Placed {
        track: track(&vocal, true),
        vocal,
        bleed_db: -120.0,
        bleed_bands: None,
        lag,
        off: found.lag,
        corr: found.corr,
        sure: found.sure,
        from_start: found.from_start,
        found: Found::default(),
        pauses: Pauses::default(),
    })
}

/// What a check found: in words, in numbers, and what a match needs.
struct Heard {
    text: String,
    vocal: Audio,
    rig: Rig,
}

pub(crate) fn check(song: &str, vocal_path: Option<&str>, mix_path: Option<&str>, save_vocal: Option<&str>) -> Result<String, String> {
    let known = store::load_reference(song)?;
    let (stored, it, ref_k) = &known;
    let (placed, path, source) = if let Some(mix) = mix_path {
        let s = separate(&load(mix)?, &load(&stored.meta.inst)?, it)?;
        let placed = Placed {
            vocal: s.vocal,
            track: s.track,
            bleed_db: s.bleed_db,
            bleed_bands: Some(s.bleed_bands),
            lag: s.lag,
            off: s.lag,
            corr: s.corr,
            sure: true,
            from_start: true,
            found: Found::default(),
            pauses: Pauses::default(),
        };
        (placed, mix, store::Source::Mix)
    } else {
        let vocal = vocal_path.ok_or("pass --vocal or --mix")?;
        // The off-vocal may be gone since the song was measured. Then nobody looks for it in the take.
        let inst = Path::new(&stored.meta.inst);
        let (raw, inst) = thread::scope(|s| {
            let inst = s.spawn(|| inst.is_file().then(|| load(&stored.meta.inst).ok()).flatten());
            (finish::recording(vocal), inst.join().unwrap_or(None))
        });
        let placed = finish::taken_in(
            raw?,
            &stored.profile,
            ref_k,
            inst.as_ref().map(|inst| (inst, it)),
            finish::notes_of(song).as_ref(),
        )?;
        (placed, vocal, store::Source::Vocal)
    };
    if let Some(path) = save_vocal {
        save(path, &placed.vocal)?;
    }
    // Right under the heading: the numbers after it are of a voice that is in the middle and at its place.
    let told = placed.found.told(&file_name(path), placed.vocal.len());
    let reference = reference_source(stored.meta.stem.is_some(), stored.profile.bleed);
    let (Heard { text, .. }, ()) = held(song, known, placed, path, source, store::utc_now(), |_| ())?;
    let (heading, rest) = text.split_once('\n').unwrap_or((&text, ""));
    let told: String = told.iter().map(|line| format!("\n  {line}")).collect();
    Ok(format!("{heading}{told}\nReference: {reference}\n{rest}"))
}

/// Holds a vocal against the original, and keeps that as the song's last check. `path` is the file it came from, and `time` tells
/// this take from the others. `meanwhile` can work with what was heard while it is being saved.
fn held<X>(
    song: &str,
    (stored, it, ref_k): (store::Stored, Track, Vec<f32>),
    placed: Placed,
    path: &str,
    source: store::Source,
    time: String,
    meanwhile: impl FnOnce(&Rig) -> X,
) -> Result<(Heard, X), String> {
    let Placed {
        vocal,
        track: mut vt,
        bleed_db,
        bleed_bands,
        lag,
        corr,
        sure,
        found,
        pauses,
        ..
    } = placed;
    // The picture of it still has all that you did.
    let envelope = store::envelope(&vt.k);
    pauses.silence(&mut vt);
    let nobody = |_| format!("{} has no voice where the original sings. Is it the right file?", file_name(path));
    let prof = profile(&vt, &it, bleed_db, bleed_bands, Some(&stored.profile)).map_err(nobody)?;
    let (house, n) = store::house();
    let lag_ms = 1000.0 * lag as f64 / SR as f64;
    let before = store::before(song, &stored.profile, &it);
    let has = known(&stored.profile, &prof, before.iter().map(|(then, mixed)| (then, mixed)));
    let data = analyse_with(&stored.profile, &prof, has.as_deref(), house.as_ref(), n, lag_ms, corr);
    if data.level < TOO_QUIET {
        return Err(nobody(String::new()));
    }
    // Asked after the voice: a file without one fits everywhere, and saying that would not help.
    if !sure {
        let file = file_name(path);
        return Err(format!(
            "{file} fits more than one part of the song, so meek can't tell where it belongs. Render it from the start of the song, with more lines if you have them."
        ));
    }
    let text = render(song, &data);
    let checked = Checked {
        bleed: prof.bleed,
        bleed_bands: prof.bleed_bands.clone(),
        lag_ms,
        corr,
    };
    let inst = store::stamp(&it.k);
    let rig = Rig::new(&vocal, vt, it, ref_k, stored.profile, checked).with_eq(has);
    let made = store::Check {
        time,
        input: absolute(path),
        source,
        lag_ms,
        corr,
        envelope,
        profile: prof,
        inst: Some(inst),
        found,
        mixed: rig.mixed().ok(),
    };
    let save = || {
        store::save_check(song, &made, |[sound, pack], [sound_tmp, pack_tmp]| {
            encoded(sound, sound_tmp, &vocal, "pcm_f32le")?;
            std::fs::write(pack_tmp, rig.to_bytes()?).map_err(|e| store::cant_save(pack, e))
        })
    };
    let (saved, found) = thread::scope(|s| {
        let saved = s.spawn(save);
        let found = meanwhile(&rig);
        (
            saved
                .join()
                .unwrap_or_else(|_| Err("meek broke off while it saved your vocal".into())),
            found,
        )
    });
    saved?;
    Ok((Heard { text, vocal, rig }, found))
}

fn baseline() -> Result<String, String> {
    let row = |name: &str, tag: &str, values: &dyn Fn(&str) -> f64| {
        format!(
            "{name:24} {tag:6} {}",
            SCALARS
                .iter()
                .map(|k| format!("{:>12}", num(values(k), 1)))
                .collect::<Vec<_>>()
                .join(" ")
        )
    };
    let mut lines = vec![format!(
        "{:24} {:6} {}",
        "song",
        "",
        SCALARS.iter().map(|k| format!("{k:>12}")).collect::<Vec<_>>().join(" ")
    )];
    for (name, stored) in store::all_songs() {
        let prof = match stored {
            Ok(stored) => stored.profile,
            Err(why) => {
                lines.push(why);
                continue;
            }
        };
        lines.push(row(&name, "orig", &|k| prof.get(k)));
        if let Some(last) = store::history(&name)?.pop() {
            lines.push(row("", "yours", &|k| {
                last.get(k).and_then(serde_json::Value::as_f64).unwrap_or(f64::NAN)
            }));
        }
    }
    if let (Some(h), n) = store::house() {
        lines.push(row("house median", &format!("n={n}"), &|k| {
            SCALARS.iter().position(|s| *s == k).map_or(f64::NAN, |i| h[i])
        }));
    }
    Ok(lines.join("\n"))
}

fn main() -> ExitCode {
    let result = match Cli::parse().cmd {
        Cmd::VerifyRender(options) => return verify::run(options),
        Cmd::Prepare(options) => prepare::run(options),
        Cmd::Records(cmd) => records::run(cmd),
        Cmd::Retained { bundle, snapshot, text } => prepare::retained(&bundle, &snapshot, text),
        Cmd::Reference {
            song,
            full,
            inst,
            stem,
            save_vocal,
            sections,
        } => reference(
            &song,
            &full,
            &inst,
            stem.as_deref(),
            save_vocal.as_deref(),
            sections.map(Parts::Marked),
            None,
        ),
        Cmd::Check { song, source, save_vocal } => check(&song, source.vocal.as_deref(), source.mix.as_deref(), save_vocal.as_deref()),
        Cmd::Finish {
            song,
            vocal,
            full,
            inst,
            out,
            no_eq,
            no_words,
            anyway,
        } => finish::finish(&finish::Asked {
            song: &store::there(&song).unwrap_or(song),
            files: full.as_deref().zip(inst.as_deref()),
            vocal: &vocal,
            out: out.as_deref(),
            eq: !no_eq,
            words: !no_words,
            anyway,
        }),
        Cmd::Baseline => baseline(),
    };
    match result {
        Ok(text) => {
            println!("{text}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reference_source_uses_provenance_even_at_the_placeholder_level() {
        assert_eq!(reference_source(true, -120.0), "supplied stem, bleed unmeasured");
        assert_eq!(reference_source(true, -27.0), reference_source(true, -120.0));
        let estimate = reference_source(false, -120.0);
        assert!(estimate.contains("vocal estimate by subtraction"));
        assert!(estimate.contains("residual vs inst p10 -120 dB"));
        assert!(estimate.contains("Backing may remain"));
        assert!(reference_source(false, f64::NAN).contains("residual level unavailable"));
    }

    #[test]
    fn reference_help_explains_the_limits_of_subtraction() {
        let help = Cli::try_parse_from(["meek", "reference", "--help"]).err().unwrap().to_string();
        let text = help.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(text.contains("supplied stem or vocal estimate"));
        assert!(text.contains("Subtraction can leave backing or remove vocal detail"));
    }
}
