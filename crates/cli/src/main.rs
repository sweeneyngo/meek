mod diagnose;
mod logo;
mod records;
mod store;
mod take;

use std::io::Write;
use std::path::Path;
use std::process::{Command, ExitCode, Stdio};
use std::thread;

use clap::{Args, Parser, Subcommand};
use meek_core::align::{align_to, place, separate};
use meek_core::compare::{analyse, render};
use meek_core::dsp::{Audio, HOP, SR, envelope, shift};
use meek_core::features::{Profile, SCALARS, Track, profile, track};
use meek_core::files::wrong;
use meek_core::fmt::{num, signed};
use meek_core::notes::Notes;
use meek_core::sections::parse;
use meek_core::take::{Found, Pauses};
use meek_core::unheard::unheard;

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
    /// Measure your mix, and show where it reads unlike finished records
    Diagnose(diagnose::Options),
    /// Add finished records of your own to compare with
    #[command(subcommand)]
    Records(records::Cmd),
    /// Measure the original of a song, to compare your vocal with it. Uses a supplied stem or estimates the reference vocal by subtracting the off-vocal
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
    /// Compare your vocal with the original's
    Check {
        song: String,
        #[command(flatten)]
        source: Source,
        #[arg(long)]
        save_vocal: Option<String>,
    },
    /// List every song's original beside your latest check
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
    parts: Option<&str>,
) -> Result<String, String> {
    store::song_dir(song)?;
    measured(full, inst_path, stem, save_vocal, parts)?.keep(song)
}

/// An original that is measured, and not kept yet.
struct Original {
    meta: store::Meta,
    profile: Profile,
    it: Track,
    voice: Audio,
    loud: Vec<f32>,
}

fn measured(full: &str, inst_path: &str, stem: Option<&str>, save_vocal: Option<&str>, parts: Option<&str>) -> Result<Original, String> {
    let inst = load(inst_path)?;
    let it = track(&inst, false);
    let song_file = load(full)?;
    let (vocal, vt, bleed_db, bleed_bands, lag, corr) = if let Some(stem) = stem {
        let full_aligned = align_to(&inst, &it.k, &song_file, true)?;
        let vocal = align_to(&full_aligned.audio, &track(&full_aligned.audio, false).k, &load(stem)?, true)?.audio;
        let vt = track(&vocal, true);
        (vocal, vt, -120.0, None, full_aligned.lag, full_aligned.corr)
    } else {
        let s = separate(&song_file, &inst, &it)?;
        (s.vocal, s.track, s.bleed_db, Some(s.bleed_bands), s.lag, s.corr)
    };
    if let Some(path) = save_vocal {
        save(path, &vocal)?;
    }
    let aligned = shift(&song_file, lag, inst.len())?;
    let wrong = wrong(&aligned, &inst);
    // With another song's off-vocal there may be no line to hear, and that is the reason to give.
    let mut profile = profile(&vt, &it, bleed_db, bleed_bands, None).map_err(|why| wrong.map_or(why, |wrong| wrong.text().into()))?;
    if let Some(marks) = parts {
        profile.sections = parse(marks, &it)?;
    }
    let meta = store::Meta {
        full: absolute(full),
        inst: absolute(inst_path),
        stem: stem.map(String::from),
        lag_ms: 1000.0 * lag as f64 / SR as f64,
        onset_corr: corr,
    };
    Ok(Original {
        meta,
        profile,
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
            (take::recording(vocal), inst.join().unwrap_or(None))
        });
        let placed = take::taken_in(
            raw?,
            &stored.profile,
            ref_k,
            inst.as_ref().map(|inst| (inst, it)),
            take::notes_of(song).as_ref(),
        )?;
        (placed, vocal, store::Source::Vocal)
    };
    if let Some(path) = save_vocal {
        save(path, &placed.vocal)?;
    }
    // Right under the heading: the numbers after it are of a voice that is in the middle and at its place.
    let told = placed.found.told(&file_name(path), placed.vocal.len());
    let reference = reference_source(stored.meta.stem.is_some(), stored.profile.bleed);
    let text = held(song, known, placed, path, source)?;
    let (heading, rest) = text.split_once('\n').unwrap_or((&text, ""));
    let told: String = told.iter().map(|line| format!("\n  {line}")).collect();
    Ok(format!("{heading}{told}\nReference: {reference}\n{rest}"))
}

/// Holds a vocal against the original, and keeps that as the song's last check. `path` is the file it came from.
fn held(
    song: &str,
    (stored, it, _): (store::Stored, Track, Vec<f32>),
    placed: Placed,
    path: &str,
    source: store::Source,
) -> Result<String, String> {
    let Placed {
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
    pauses.silence(&mut vt);
    let nobody = |_| format!("{} has no voice where the original sings. Is it the right file?", file_name(path));
    let prof = profile(&vt, &it, bleed_db, bleed_bands, Some(&stored.profile)).map_err(nobody)?;
    let (house, n) = store::house();
    let lag_ms = 1000.0 * lag as f64 / SR as f64;
    let data = analyse(&stored.profile, &prof, house.as_ref(), n, lag_ms, corr);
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
    store::save_check(
        song,
        &store::Check {
            time: store::utc_now(),
            input: absolute(path),
            source,
            lag_ms,
            corr,
            profile: prof,
            found,
        },
    )?;
    Ok(render(song, &data))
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
        Cmd::Diagnose(options) => diagnose::run(&options),
        Cmd::Records(cmd) => records::run(cmd),
        Cmd::Reference {
            song,
            full,
            inst,
            stem,
            save_vocal,
            sections,
        } => reference(&song, &full, &inst, stem.as_deref(), save_vocal.as_deref(), sections.as_deref()),
        Cmd::Check { song, source, save_vocal } => check(&song, source.vocal.as_deref(), source.mix.as_deref(), save_vocal.as_deref()),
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
