#[path = "foundation.rs"]
mod native;
use meek_core::{
    dsp::{Audio, SR},
    prepare::{MixPlan, Review, Source, review_with_inserts},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(clap::Args)]
pub struct Options {
    /// Dry voice, WAV or FLAC. Keep leading rests.
    #[arg(long)]
    vocal: PathBuf,
    /// Backing exported from the same time zero
    #[arg(long)]
    inst: PathBuf,
    /// New directory under an existing parent
    #[arg(long)]
    out: PathBuf,
    /// Leave both faders at unity and omit automation
    #[arg(long)]
    neutral: bool,
    /// Also offer a separate stock vocal FX audition when evidence supports it
    #[arg(long, conflicts_with = "neutral")]
    foundation: bool,
    /// Audition variable EQ depth, compression and de-essing ratios
    #[arg(long, conflicts_with = "neutral")]
    responsive: bool,
    /// Include a separate Foundation audition with wet-only vocal returns
    #[arg(long, conflicts_with = "neutral")]
    space: bool,
    /// Reproduce the original fixed sends instead of estimating levels
    #[arg(long, requires = "space")]
    fixed_space: bool,
    /// Eighth-note delay tempo, otherwise use a short 120 ms reflection
    #[arg(long, requires="space", value_parser=clap::value_parser!(u16).range(40..=240))]
    bpm: Option<u16>,
    /// Emit a single JSON object, including on runtime failure
    #[arg(long)]
    json: bool,
}

fn read(path: &Path) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
fn write(path: PathBuf, v: &impl serde::Serialize) -> Result<()> {
    Ok(fs::write(path, serde_json::to_vec_pretty(v)?)?)
}
fn hash(path: &Path) -> Result<String> {
    let mut file = fs::File::open(path)?;
    let mut digest = Sha256::new();
    std::io::copy(&mut file, &mut digest)?;
    Ok(format!("{:x}", digest.finalize()))
}
struct Input {
    audio: Audio,
    source: Source,
    name: String,
    hash: String,
}
fn input(path: &Path, role: &str, stage: &Path) -> Result<Input> {
    let mut f = fs::File::open(path)?;
    let meta = f.metadata()?;
    if !meta.is_file() || meta.len() > 1_100_000_000 {
        return Err("expected a regular file under 1.1 GB".into());
    }
    let mut magic = [0; 4];
    f.read_exact(&mut magic)?;
    let format = match &magic {
        b"RIFF" | b"RF64" => "wav",
        b"fLaC" => "flac",
        _ => return Err("expected WAV or FLAC".into()),
    };
    let name = format!("{role}.{format}");
    let copy = stage.join(&name);
    fs::copy(path, &copy)?;
    let hash = hash(&copy)?;
    let probe = Command::new("ffprobe")
        .current_dir(stage)
        .args([
            "-v",
            "error",
            "-f",
            format,
            "-show_entries",
            "stream=channels,sample_rate,duration_ts,time_base,codec_name",
            "-of",
            "json",
            &name,
        ])
        .output()
        .map_err(|e| format!("ffprobe unavailable: {e}"))?;
    if !probe.status.success() {
        return Err("cannot read audio metadata".into());
    }
    let info: Value = serde_json::from_slice(&probe.stdout)?;
    let streams = info["streams"].as_array().ok_or("no streams")?;
    if streams.len() != 1 {
        return Err("expected one audio stream".into());
    }
    let s = &streams[0];
    let codec = s["codec_name"].as_str().unwrap_or_default();
    if !(codec == "flac" || codec.starts_with("pcm_")) {
        return Err("use PCM WAV or FLAC".into());
    }
    let rate: usize = s["sample_rate"].as_str().ok_or("missing rate")?.parse()?;
    let channels = s["channels"].as_u64().ok_or("missing channels")? as usize;
    let frames = usize::try_from(s["duration_ts"].as_u64().ok_or("missing length")?)?;
    if !(8000..=192000).contains(&rate)
        || !(1..=2).contains(&channels)
        || !(1..=900 * rate).contains(&frames)
        || s["time_base"] != format!("1/{rate}")
    {
        return Err("expected 1-2 channels, 8-192 kHz, up to 15 minutes".into());
    }
    let decoded = Command::new("ffmpeg")
        .current_dir(stage)
        .args([
            "-nostdin", "-xerror", "-v", "error", "-f", format, "-i", &name, "-t", "901", "-ar", "48000", "-f", "f32le", "-",
        ])
        .output()
        .map_err(|e| format!("ffmpeg unavailable: {e}"))?;
    let n = decoded.stdout.len() / (channels * 4);
    if !decoded.status.success() || n == 0 || n.abs_diff((frames as u64 * SR as u64).div_ceil(rate as u64) as usize) > 1 {
        return Err("corrupt or truncated audio".into());
    }
    let channel = |c: usize| {
        decoded
            .stdout
            .chunks_exact(4 * channels)
            .map(|v| f32::from_le_bytes(v[c * 4..c * 4 + 4].try_into().unwrap()))
            .collect()
    };
    let audio = Audio([channel(0), channel(channels - 1)]);
    if audio.0.iter().flatten().any(|s| !s.is_finite() || s.abs() > 8.) {
        return Err("invalid audio samples".into());
    }
    Ok(Input {
        audio,
        source: Source { rate, channels, frames },
        name,
        hash,
    })
}

fn export(o: &Options) -> Result<Value> {
    publish(&o.out, |dir| build_bundle(o, dir))
}

fn publish(out: &Path, build: impl FnOnce(&Path) -> Result<Value>) -> Result<Value> {
    if out.as_os_str().is_empty() || out.symlink_metadata().is_ok() {
        return Err("choose a new output folder".into());
    }
    let parent = out.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let temp = tempfile::Builder::new().prefix(".meek-").tempdir_in(parent)?;
    let dir = temp.path();
    let report = build(dir)?;
    if out.symlink_metadata().is_ok() {
        return Err("destination occupied".into());
    }
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    rustix::fs::renameat_with(rustix::fs::CWD, dir, rustix::fs::CWD, out, rustix::fs::RenameFlags::NOREPLACE)?;
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    fs::rename(dir, out)?;
    let _ = temp.keep();
    Ok(report)
}
fn build_bundle(o: &Options, dir: &Path) -> Result<Value> {
    let v = input(&o.vocal, "vocal", dir).map_err(|e| format!("vocal: {e}"))?;
    let b = input(&o.inst, "instrumental", dir).map_err(|e| format!("instrumental: {e}"))?;
    if v.hash == b.hash {
        return Err("vocal and instrumental are identical".into());
    }
    let Review {
        plan: p,
        placement,
        observations,
        foundation,
        sections,
    } = review_with_inserts(&v.audio, &b.audio, v.source, b.source, o.neutral, o.responsive)?;
    let id = dir.file_name().unwrap().to_string_lossy().to_string()
        + &format!(
            "-{:x}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos()
        );
    write(dir.join("plan.json"), &p)?;
    let manifest = json!({"schema":1,"run":id,"version":env!("CARGO_PKG_VERSION"),"plan_sha256":hash(&dir.join("plan.json"))?,"vocal":{"file":v.name,"sha256":v.hash},"instrumental":{"file":b.name,"sha256":b.hash}});
    write(dir.join("manifest.json"), &manifest)?;
    let points = p
        .rides
        .iter()
        .map(|r| {
            format!(
                "{{{},0}},{{{},{}}},{{{},{}}},{{{},0}}",
                r.start,
                r.start + 960,
                r.gain_db,
                r.end - 960,
                r.gain_db,
                r.end
            )
        })
        .collect::<Vec<_>>()
        .join(",");
    let config = format!(
        "local run='{id}'\nlocal names={{'{}','{}'}}\nlocal gains={{{},{}}}\nlocal lengths={{{}/{},{}/{}}}\nlocal points={{{points}}}\n",
        v.name, b.name, p.vocal_db, p.instrumental_db, p.vocal.frames, p.vocal.rate, p.instrumental.frames, p.instrumental.rate
    );
    fs::write(
        dir.join("Open Meek.lua"),
        format!("{config}local foundation,space=nil,nil\n{}", include_str!("open.lua")),
    )?;
    fs::write(
        dir.join("Snapshot.lua"),
        format!("local run='{id}'\n{}", include_str!("snapshot.lua")),
    )?;
    let mut report = json!({"ok":true,"run":id,"entry":"Open Meek.lua","plan":p,"placement":placement,"observations":observations,"sections":sections,"unsupported":["FX","mastering"]});
    if o.foundation || o.space || o.responsive {
        let stages = foundation.as_ref().map(native::stages).unwrap_or_default();
        let mut entry = None;
        if !stages.is_empty() {
            let file = "Open Foundation.lua";
            fs::write(
                dir.join(file),
                format!("{config}{}\n{}", native::script(&stages), include_str!("open.lua")),
            )?;
            entry = Some(file);
        }
        report["foundation"] = json!({"entry":entry,"evidence":foundation,"stages":stages,"status":if entry.is_some() {"audition_only"}else{"insufficient_evidence"}});
        if o.space {
            let delay_ms = o.bpm.map_or(120., |bpm| (300000. / f64::from(bpm)).round() / 10.);
            let estimate = (!o.fixed_space && foundation.is_some())
                .then(|| meek_core::prepare::ambience(&v.audio, &b.audio, &p, &observations, delay_ms));
            let sends = if o.fixed_space && foundation.is_some() {
                native::returns(delay_ms, -18., Some(-24.))
            } else if let Some(e) = &estimate {
                e.room_db.map(|room| native::returns(delay_ms, room, e.echo_db)).unwrap_or_default()
            } else {
                vec![]
            };
            let mut routes = if !sends.is_empty() {
                let file = "Open Space.lua";
                fs::write(
                    dir.join(file),
                    format!(
                        "{config}{}\n{}\n{}",
                        native::script(&stages),
                        native::space_script(&sends),
                        include_str!("open.lua")
                    ),
                )?;
                json!({"entry":file,"status":"audition_only","source":"Vocal","mode":"post_fader","wet_only":true,"bpm":o.bpm,"returns":sends})
            } else {
                json!({"entry":null,"status":"insufficient_evidence","returns":[]})
            };
            routes["policy"] = json!(if o.fixed_space { "fixed" } else { "adaptive" });
            routes["evidence"] = json!(estimate);
            report["space"] = routes;
        }
        report["unsupported"] = json!(["mastering"]);
    }
    write(dir.join("report.json"), &report)?;
    Ok(report)
}
pub fn run(o: Options) -> std::result::Result<String, String> {
    match export(&o) {
        Ok(value) if o.json => Ok(value.to_string()),
        Ok(value) => {
            let p = &value["plan"];
            let mut lines = vec![format!(
                "AA v1 | Vocal {} dB | Instrumental {} dB | {} pre-FX rides",
                p["vocal_db"],
                p["instrumental_db"],
                p["rides"].as_array().unwrap().len()
            )];
            for r in p["rides"].as_array().unwrap() {
                lines.push(format!(
                    "{:.3}-{:.3} s: {} dB",
                    r["start"].as_f64().unwrap() / 48000.,
                    r["end"].as_f64().unwrap() / 48000.,
                    r["gain_db"]
                ))
            }
            for s in p["reasons"].as_array().unwrap() {
                lines.push(s.as_str().unwrap().into())
            }
            let sections = value["sections"].as_array().unwrap();
            if !sections.is_empty() {
                lines.push("Section balance auditions only (post-FX vocal volume, unapplied):".into());
                for n in sections.iter().take(3) {
                    lines.push(format!("{:.2}-{:.2} s | backing {:+.1} dB vs typical, vocal {:+.1} dB | try {:+.2} dB with gentle ramps. Check headroom and phrasing.",
                        n["start"].as_f64().unwrap()/48000., n["end"].as_f64().unwrap()/48000.,
                        n["backing_change_db"].as_f64().unwrap(), n["vocal_change_db"].as_f64().unwrap(), n["audition_db"].as_f64().unwrap()));
                }
                if sections.len() > 3 {
                    lines.push(format!("See report.json for all {} sections.", sections.len()));
                }
            }
            let notes = value["placement"].as_array().unwrap();
            if !notes.is_empty() {
                lines.push("Listen in context (input levels before the suggested changes):".into());
                for n in notes.iter().take(3) {
                    lines.push(format!(
                        "{:.2}–{:.2} s · {} ({}) · vocal {:+.1} dB vs backing · {:.0}% spectral overlap. {}",
                        n["start"].as_f64().unwrap() / SR as f64,
                        n["end"].as_f64().unwrap() / SR as f64,
                        if n["kind"] == "low_vocal" {
                            "Low vocal"
                        } else {
                            "Possible masking"
                        },
                        n["confidence"].as_str().unwrap(),
                        n["vocal_minus_bed_db"].as_f64().unwrap(),
                        n["shared_percent"].as_f64().unwrap(),
                        n["cue"].as_str().unwrap()
                    ));
                }
                if notes.len() > 3 {
                    lines.push(format!("See report.json for all {} passages.", notes.len()));
                }
            }
            let observations = value["observations"].as_array().unwrap();
            if !observations.is_empty() {
                lines.push("Dry vocal listening checks (before processing):".into());
                for n in observations.iter().take(3) {
                    let unit = match n["metric"].as_str() {
                        Some("high_band_percent") => "% of weighted energy near 5–10 kHz",
                        Some("presence_band_percent") => "% of weighted energy near 2–4 kHz",
                        Some("tail_decay_db") => " dB decay",
                        _ => " dB above surrounding levels",
                    };
                    lines.push(format!(
                        "{:.2}–{:.2} s · {} ({}) · {:.1}{}. {}",
                        n["start"].as_f64().unwrap() / SR as f64,
                        n["end"].as_f64().unwrap() / SR as f64,
                        n["kind"].as_str().unwrap().replace('_', " "),
                        n["confidence"].as_str().unwrap(),
                        n["value"].as_f64().unwrap(),
                        unit,
                        n["cue"].as_str().unwrap()
                    ));
                }
                if observations.len() > 3 {
                    lines.push(format!("See report.json for all {} vocal checks.", observations.len()));
                }
            }
            lines.push(format!(
                "Balance only. No FX or mastering. In a new blank REAPER project run {}",
                o.out.join("Open Meek.lua").display()
            ));
            if o.foundation || o.space || o.responsive {
                if o.responsive {
                    let detail = &value["foundation"]["evidence"]["response"];
                    if !detail.is_null() {
                        lines.push(format!(
                            "Responsive audition | low-mid overlap {}% | recurring peaks in {} of {} usable seconds | burst level {}",
                            value["foundation"]["evidence"]["low_mid_overlap_percent"],
                            detail["peak_windows"],
                            detail["active_windows"],
                            detail["burst_relative_db"]
                                .as_f64()
                                .map_or_else(|| "unavailable".into(), |db| format!("{db:+.1} dB vs active vocal"))
                        ));
                    }
                }
                if let Some(entry) = value["foundation"]["entry"].as_str() {
                    lines.push(format!(
                        "Optional vocal FX audition in a separate empty project: {}",
                        o.out.join(entry).display()
                    ));
                    for stage in value["foundation"]["stages"].as_array().unwrap() {
                        let controls = stage["controls"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .map(|c| format!("{} {} {}", c["label"].as_str().unwrap(), c["value"], c["unit"].as_str().unwrap()))
                            .collect::<Vec<_>>();
                        lines.push(format!(
                            "{} | {} | {}",
                            stage["role"].as_str().unwrap(),
                            stage["effect"].as_str().unwrap(),
                            controls.join(", ")
                        ));
                    }
                } else {
                    lines.push("No vocal insert audition. Insufficient evidence for a change.".into());
                }
            }
            if o.space {
                let evidence = &value["space"]["evidence"];
                if let Some(room) = evidence["room_exposure_db"].as_f64() {
                    lines.push(format!("Room check | vocal vs later backing {room:+.1} dB at the 90th percentile. Estimated echo overlap at {} of {} phrase starts.",evidence["overlapping_starts"],evidence["tested_starts"]));
                }
                match evidence["reason"].as_str() {
                    Some("few_phrase_starts") => lines.push("Echo omitted. Fewer than five usable phrase starts.".into()),
                    Some("echo_overlaps_entries") => lines.push("Echo omitted. The repeat could cover the next line.".into()),
                    Some("insufficient_echo_overlap") => lines.push("Echo omitted. Insufficient backing at repeat time.".into()),
                    _ => {}
                }
                if let Some(file) = value["space"]["entry"].as_str() {
                    lines.push(format!(
                        "Separate ambience audition: {}. Mute returns to compare. Check peaks.",
                        o.out.join(file).display()
                    ));
                    for route in value["space"]["returns"].as_array().unwrap() {
                        lines.push(format!(
                            "Vocal post-fader | {} {} dB wet only | {}",
                            route["effect"].as_str().unwrap(),
                            route["send_db"],
                            route["summary"].as_str().unwrap()
                        ));
                    }
                } else if evidence["reason"] == "check_existing_tail" {
                    lines.push("No ambience audition. Check the possible stereo tail in the vocal first.".into());
                } else {
                    lines.push("No ambience audition. Insufficient paired activity or uncertain balance.".into());
                }
            }
            Ok(lines.join("\n"))
        }
        Err(e) => {
            if o.json {
                println!("{}", json!({"ok":false,"error":e.to_string()}))
            }
            Err(e.to_string())
        }
    }
}

pub fn retained(bundle: &Path, snapshot: &Path, text: bool) -> std::result::Result<String, String> {
    compare(bundle, snapshot, text).map_err(|e| e.to_string())
}
fn compare(bundle: &Path, snapshot: &Path, text: bool) -> Result<String> {
    let m = read(&bundle.join("manifest.json"))?;
    let s = read(snapshot)?;
    let path = bundle.join("plan.json");
    if m["schema"] != 1 || s["schema"] != 1 || !m["run"].is_string() || s["run"] != m["run"] || m["plan_sha256"] != hash(&path)? {
        return Err("run, schema or plan mismatch".into());
    }
    let p: MixPlan = serde_json::from_value(read(&path)?)?;
    p.validate()?;
    let fader = |key: &str, expected: f64| match s[key]["db"].as_f64() {
        None => "unknown",
        Some(x) if (x - expected).abs() < 0.01 => "kept",
        Some(x) if x.abs() < 0.01 => "removed",
        _ => "adjusted",
    };
    let v = &s["vocal"];
    let vocal = fader("vocal", p.vocal_db);
    let instrumental = fader("instrumental", p.instrumental_db);
    let mut lines = Vec::new();
    if text {
        lines.push("AA edit review | plan vs snapshot".to_owned());
        for (name, key, gain, status) in [
            ("Vocal", "vocal", p.vocal_db, vocal),
            ("Instrumental", "instrumental", p.instrumental_db, instrumental),
        ] {
            let actual = s[key]["db"]
                .as_f64()
                .map_or_else(|| "unavailable".to_string(), |x| format!("{x:+.2} dB"));
            lines.push(format!("{name} fader: {status} | planned {gain:+.2} dB | snapshot {actual}"));
        }
        if p.rides.is_empty() {
            lines.push("No pre-FX rides planned.".into());
        }
    }
    let mut rides = vec![];
    for r in p.rides {
        let expected = [(r.start, 0.), (r.start + 960, r.gain_db), (r.end - 960, r.gain_db), (r.end, 0.)];
        let status = match v["points"].as_array() {
            None => "unknown",
            Some(_) if !v["active"].is_boolean() => "unknown",
            Some(points) if points.is_empty() => "removed",
            Some(_) if v["active"] == false => "bypassed",
            Some(points) if points.iter().any(|pt| !pt[0].is_u64() || !pt[1].is_number() || !pt[2].is_u64()) => "unknown",
            Some(points) => {
                let inside: Vec<_> = points
                    .iter()
                    .filter(|pt| pt[0].as_u64().is_some_and(|x| (r.start..=r.end).contains(&(x as usize))))
                    .collect();
                if inside.is_empty() {
                    "removed"
                } else if inside.len() == 4
                    && inside
                        .iter()
                        .zip(expected)
                        .all(|(pt, (t, g))| pt[0] == t && pt[1].as_f64().is_some_and(|x| (x - g).abs() < 0.01) && pt[2] == 0)
                {
                    "kept"
                } else {
                    "adjusted"
                }
            }
        };
        if text {
            lines.push(format!(
                "Vocal pre-FX {:.3}-{:.3} s: {status} | planned {:+.2} dB",
                r.start as f64 / SR as f64,
                r.end as f64 / SR as f64,
                r.gain_db
            ));
        } else {
            rides.push(json!({"start":r.start,"status":status}));
        }
    }
    if text {
        lines.push("FX unplanned. Only planned gain changes are compared.".into());
        return Ok(lines.join("\n"));
    }
    Ok(json!({"run":m["run"],"vocal":vocal,"instrumental":instrumental,"rides":rides,"fx":"unplanned"}).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interrupted_or_full_disk_preserves_destination() -> Result<()> {
        let parent = tempfile::tempdir()?;
        let out = parent.path().join("take");
        for error in [std::io::ErrorKind::StorageFull, std::io::ErrorKind::Interrupted] {
            assert!(
                publish(&out, |stage| {
                    fs::write(stage.join("partial"), "unfinished")?;
                    Err(std::io::Error::from(error).into())
                })
                .is_err()
            );
            assert_eq!(fs::read_dir(parent.path())?.count(), 0);
        }
        publish(&out, |stage| {
            fs::write(stage.join("complete"), "ready")?;
            Ok(Value::Null)
        })?;
        assert!(out.join("complete").is_file());
        let late = parent.path().join("late");
        assert!(
            publish(&late, |_| {
                fs::create_dir(&late)?;
                fs::write(late.join("edits"), "mine")?;
                Ok(Value::Null)
            })
            .is_err()
        );
        assert_eq!(fs::read_to_string(late.join("edits"))?, "mine");
        #[cfg(unix)]
        {
            let link = parent.path().join("link");
            std::os::unix::fs::symlink(parent.path().join("absent"), &link)?;
            assert!(publish(&link, |_| Ok(Value::Null)).is_err());
            assert!(link.is_symlink());
        }
        Ok(())
    }
}
