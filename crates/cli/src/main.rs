mod care;
mod logo;
mod serve;
mod store;

use std::io::Write;
use std::path::Path;
use std::process::{Command, ExitCode, Stdio};

use clap::{Args, Parser, Subcommand};
use meek_core::align::{align_to, place, separate};
use meek_core::compare::{analyse_with, render};
use meek_core::dsp::{Audio, HOP, SR, envelope, shift};
use meek_core::features::{SCALARS, profile, track};
use meek_core::fmt::{num, signed};
use meek_core::mixer::{Checked, Rig};
use meek_core::plot::timeline;
use meek_core::sections::parse;
use meek_core::tone::known;
use meek_core::unheard::unheard;

#[derive(Parser)]
#[command(
    name = "meek",
    before_help = logo::banner(),
    help_template = "{before-help}{usage-heading} {usage}\n\n{all-args}"
)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// measure the original: full version minus off-vocal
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
        /// write the recovered original vocal here to listen to it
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
    /// table of every song's original and your latest check
    Baseline,
    /// open the meek page in your browser: songs, playback, recipe, and checks by drag and drop
    Serve {
        #[arg(long, default_value_t = 7878)]
        port: u16,
    },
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

pub(crate) fn load(path: &str) -> Result<Audio, String> {
    let out = Command::new("ffmpeg")
        .args(["-v", "error", "-i", path, "-ac", "2", "-ar", &SR.to_string(), "-f", "f32le", "-"])
        .output()
        .map_err(|e| format!("can't run ffmpeg: {e}"))?;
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
            "pcm_f32le",
            path,
        ])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| format!("can't run ffmpeg: {e}"))?;
    let bytes: Vec<u8> = x.0[0]
        .iter()
        .zip(&x.0[1])
        .flat_map(|(a, b)| [a.to_le_bytes(), b.to_le_bytes()])
        .flatten()
        .collect();
    child
        .stdin
        .take()
        .ok_or("ffmpeg has no stdin")?
        .write_all(&bytes)
        .map_err(|e| e.to_string())?;
    let status = child.wait().map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("ffmpeg couldn't write {path}"))
    }
}

/// Saves sound that the page plays beside the song's numbers.
fn keep(song: &str, file: &str, x: &Audio) -> Result<(), String> {
    store::replace(&store::song_file(song, file)?, |tmp| save(&tmp.display().to_string(), x))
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
    marks: Option<&str>,
) -> Result<String, String> {
    store::song_dir(song)?;
    let inst = load(inst_path)?;
    let it = track(&inst, false);
    let (vocal, vt, bleed_db, bleed_bands, lag, corr) = if let Some(stem) = stem {
        let full_aligned = align_to(&inst, &it.k, &load(full)?, true)?;
        let vocal = align_to(&full_aligned.audio, &track(&full_aligned.audio, false).k, &load(stem)?, true)?.audio;
        let vt = track(&vocal, true);
        (vocal, vt, -120.0, None, full_aligned.lag, full_aligned.corr)
    } else {
        let s = separate(&load(full)?, &inst, &it)?;
        (s.vocal, s.track, s.bleed_db, Some(s.bleed_bands), s.lag, s.corr)
    };
    if let Some(path) = save_vocal {
        save(path, &vocal)?;
    }
    let mut prof = profile(&vt, &it, bleed_db, bleed_bands, None)?;
    if let Some(marks) = marks {
        prof.sections = parse(marks, &it)?;
    }
    let meta = store::Meta {
        full: absolute(full),
        inst: absolute(inst_path),
        stem: stem.map(String::from),
        lag_ms: 1000.0 * lag as f64 / SR as f64,
        onset_corr: corr,
    };
    store::save_reference(song, &meta, &prof, &it, &vt.k)?;
    keep(song, "voice.wav", &vocal)?;
    let warning = unheard(&prof).map_or_else(String::new, |found| format!("\n{}", found.full()));
    Ok(format!(
        "{song}: full aligned {} ms, bleed {} dB, {} phrases, vocal {} dB vs inst, voice {}-{} Hz{warning}",
        signed(meta.lag_ms, 1),
        num(prof.bleed, 0),
        prof.phrases.len(),
        signed(prof.level, 1),
        num(prof.f0[0], 0),
        num(prof.f0[2], 0)
    ))
}

pub(crate) fn check(song: &str, vocal_path: Option<&str>, mix_path: Option<&str>, save_vocal: Option<&str>) -> Result<String, String> {
    let (stored, it, ref_k) = store::load_reference(song)?;
    let (vocal, vt, bleed_db, bleed_bands, lag, corr, sure) = if let Some(mix) = mix_path {
        let s = separate(&load(mix)?, &load(&stored.meta.inst)?, &it)?;
        (s.vocal, s.track, s.bleed_db, Some(s.bleed_bands), s.lag, s.corr, true)
    } else {
        let raw = load(vocal_path.ok_or("pass --vocal or --mix")?)?;
        let length = HOP * (it.k.len() - 1);
        let found = place(&envelope(&ref_k), &envelope(&track(&raw, false).k));
        let vocal = shift(&raw, found.lag, length)?;
        let vt = track(&vocal, true);
        (vocal, vt, -120.0, None, found.lag, found.corr, found.sure)
    };
    if let Some(path) = save_vocal {
        save(path, &vocal)?;
    }
    let nobody = |_| {
        let file = file_name(mix_path.or(vocal_path).unwrap_or_default());
        format!("{file} has no voice where the original sings. Is it the right file?")
    };
    let prof = profile(&vt, &it, bleed_db, bleed_bands, Some(&stored.profile)).map_err(nobody)?;
    let (house, n) = store::house();
    let lag_ms = 1000.0 * lag as f64 / SR as f64;
    let before = store::before(song, &stored.profile, &it);
    let has = known(&stored.profile, &prof, before.iter().map(|(then, mixed)| (then, mixed)));
    let data = analyse_with(&stored.profile, &prof, &has, house.as_ref(), n, lag_ms, corr);
    if data.level < TOO_QUIET {
        return Err(nobody(String::new()));
    }
    // Asked after the voice: a file without one fits everywhere, and saying that would not help.
    if !sure {
        let file = file_name(vocal_path.unwrap_or_default());
        return Err(format!(
            "{file} fits more than one part of the song, so meek can't tell where it belongs. Render it from the start of the song, with more lines if you have them."
        ));
    }
    let text = render(song, &data);
    let plot = store::song_dir(song)?.join("timeline.html");
    store::write(&plot, timeline(song, &data))?;
    let source = if mix_path.is_some() {
        store::Source::Mix
    } else {
        store::Source::Vocal
    };
    let input = absolute(mix_path.or(vocal_path).unwrap_or_default());
    let checked = Checked {
        bleed: prof.bleed,
        bleed_bands: prof.bleed_bands.clone(),
        lag_ms,
        corr,
    };
    let (envelope, inst) = (store::envelope(&vt.k), store::stamp(&it.k));
    let rig = Rig::new(&vocal, vt, it, ref_k, stored.profile, checked).with_eq(has);
    let made = store::Check {
        time: store::utc_now(),
        input,
        source,
        lag_ms,
        corr,
        envelope,
        profile: prof,
        inst: Some(inst),
        mixed: rig.mixed().ok(),
    };
    keep(song, "vocal.wav", &vocal)?;
    store::write(&store::song_file(song, "rig.bin")?, rig.to_bytes()?)?;
    store::save_check(song, &made)?;
    Ok(format!("{text}\n\nTimeline chart: {}", plot.display()))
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
    for (name, prof) in store::all_songs() {
        let prof = match prof {
            Ok(prof) => prof,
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
        Cmd::Serve { port } => serve::run(port),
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
