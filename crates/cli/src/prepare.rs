#[path = "brief.rs"]
mod brief;
#[path = "edit_context.rs"]
mod edit_context;
#[path = "explain.rs"]
mod explain;
#[path = "foundation.rs"]
mod native;
#[path = "readback.rs"]
mod readback;
use meek_core::{
    dsp::{Audio, SR},
    prepare::{
        Ambience, MixPlan, Review, Source, Tone,
        records::Learned,
        refine::{Goal, Refinement, refine},
        render::Sends,
        review_toward,
        watch::{Check, checks, judge},
    },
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
    #[arg(long, required_unless_present = "inspect", conflicts_with = "inspect")]
    out: Option<PathBuf>,
    /// Show planned decisions without writing a session or opening REAPER
    #[arg(long)]
    inspect: bool,
    /// Have each Open script take one initial snapshot after saving the project
    #[arg(long, requires = "out", conflicts_with_all = ["inspect", "neutral"])]
    capture_import: bool,
    /// Leave both faders at unity, omit automation and warn about full-scale peaks
    #[arg(long)]
    neutral: bool,
    /// Level and headroom only, without EQ, compression, room or echo
    #[arg(long, conflicts_with_all = ["foundation", "responsive", "tone", "space", "bpm"])]
    light: bool,
    /// Only the fixed-strength stock vocal FX audition, unless combined with other switches
    #[arg(long, conflicts_with = "neutral")]
    foundation: bool,
    /// Only variable EQ depth, compression and de-essing ratios, unless combined
    #[arg(long, conflicts_with = "neutral")]
    responsive: bool,
    /// Only the shelf for a voice darker than finished records, unless combined
    #[arg(long, conflicts_with = "neutral")]
    tone: bool,
    /// Only the stock vocal FX with wet-only room and echo returns, unless combined
    #[arg(long, conflicts_with = "neutral")]
    space: bool,
    /// Reproduce the original fixed sends instead of estimating levels
    #[arg(long, requires = "space")]
    fixed_space: bool,
    /// Eighth-note delay tempo, otherwise use a short 120 ms reflection
    #[arg(long, conflicts_with = "neutral", value_parser=clap::value_parser!(u16).range(40..=240))]
    bpm: Option<u16>,
    /// Aim at the built-in records only, not the ones added with `meek records add`
    #[arg(long)]
    no_records: bool,
    /// Print every setting, measurement and reason instead of the short report
    #[arg(long)]
    details: bool,
    /// Emit a single JSON object, including on runtime failure
    #[arg(long)]
    json: bool,
}

impl Options {
    // With no processing switch, prepare applies everything AA recommends.
    // Naming any switch keeps the exact set that was asked for.
    fn resolve(mut self) -> std::result::Result<Self, String> {
        if !(self.neutral || self.light || self.inserts()) {
            (self.responsive, self.tone, self.space) = (true, true, true);
        }
        if self.bpm.is_some() && !self.space {
            return Err("--bpm needs --space when you choose individual switches".into());
        }
        Ok(self)
    }
    fn inserts(&self) -> bool {
        self.foundation || self.space || self.responsive || self.tone
    }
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

fn read_samples(mut pipe: impl Read, channels: usize, source_frames: usize, rate: usize) -> Result<Audio> {
    let expected = (source_frames as u64 * SR as u64).div_ceil(rate as u64) as usize;
    let tolerance = usize::from(rate != SR);
    let limit = (expected + tolerance).min(900 * SR);
    let mut audio = Audio([Vec::new(), Vec::new()]);
    // Check actual output against the probed length as it arrives. A forged duration
    // must neither allocate a full recording up front nor allow unbounded decoding.
    let mut block = Vec::with_capacity(32768);
    let stride = 4 * channels;
    loop {
        let remaining = limit - audio.0[0].len();
        let bytes = (remaining * stride + 1).min(32768);
        block.clear();
        pipe.by_ref().take(bytes as u64).read_to_end(&mut block)?;
        if !block.len().is_multiple_of(stride) {
            return Err("partial frame or excess decoded audio".into());
        }
        for frame in block.chunks_exact(stride) {
            for (out, offset) in audio.0.iter_mut().zip([0, stride - 4]) {
                let sample = f32::from_le_bytes(frame[offset..offset + 4].try_into().unwrap());
                if !sample.is_finite() || sample.abs() > 8. {
                    return Err("invalid audio samples".into());
                }
                out.push(sample);
            }
        }
        if block.len() < bytes {
            break;
        }
    }
    let n = audio.0[0].len();
    if n == 0 || n.abs_diff(expected) > tolerance {
        return Err("corrupt or truncated audio".into());
    }
    Ok(audio)
}

// Walk only top-level RIFF chunks. Searching raw PCM or arbitrary metadata for
// a byte string can mistake an unprocessed recording for a print.
fn check_print(file: &mut fs::File, end: u64) -> Result<()> {
    use std::io::{Seek, SeekFrom};
    let mut pos = 12;
    for _ in 0..8192 {
        if pos + 8 > end {
            return Ok(());
        }
        file.seek(SeekFrom::Start(pos))?;
        let mut chunk = [0; 8];
        file.read_exact(&mut chunk)?;
        let bytes = u64::from(u32::from_le_bytes(chunk[4..].try_into()?));
        if pos + 8 + bytes > end {
            return Err("truncated WAV chunk".into());
        }
        if &chunk[..4] == b"aaPr" && bytes == 16 {
            let mut value = [0; 16];
            file.read_exact(&mut value)?;
            if &value == b"meek-aa-print-v1" {
                return Err("AA print already rendered. Use the original dry vocal and instrumental for prepare.".into());
            }
        }
        pos += 8 + bytes + (bytes & 1);
    }
    Err("too many WAV chunks".into())
}

fn input(path: &Path, role: &str, stage: Option<&Path>) -> Result<Input> {
    use std::io::Seek;
    use std::process::Stdio;

    if !fs::metadata(path)?.is_file() {
        return Err("expected a regular file".into());
    }
    let mut f = fs::File::open(path)?;
    let meta = f.metadata()?;
    if !meta.is_file() || !(12..=1_100_000_000).contains(&meta.len()) {
        return Err("expected a nonempty regular WAV or FLAC up to 1.1 GB".into());
    }
    let mut header = [0; 12];
    f.read_exact(&mut header)?;
    let format = match &header[..4] {
        b"RIFF" | b"RF64" if &header[8..] == b"WAVE" => {
            let size = u32::from_le_bytes(header[4..8].try_into().unwrap());
            if &header[..4] == b"RIFF" {
                let end = u64::from(size) + 8;
                if end > meta.len() {
                    return Err("truncated WAV container".into());
                }
                check_print(&mut f, end)?;
            }
            "wav"
        }
        b"fLaC" => "flac",
        _ => return Err("expected WAV or FLAC".into()),
    };
    let name = format!("{role}.{format}");
    let media = if let Some(stage) = stage {
        let copy = std::path::absolute(stage)?.join(&name);
        f.rewind()?;
        if std::io::copy(&mut f.take(meta.len() + 1), &mut fs::File::create_new(&copy)?)? != meta.len() {
            return Err("input length changed while copying".into());
        }
        copy
    } else {
        fs::canonicalize(path)?
    };
    let fingerprint = hash(&media)?;
    let probe = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-f",
            format,
            "-select_streams",
            "a",
            "-show_entries",
            "stream=channels,channel_layout,sample_rate,duration_ts,time_base,codec_name",
            "-of",
            "json",
        ])
        .arg(&media)
        .output()
        .map_err(|e| crate::missing("ffprobe", &e))?;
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
    if !matches!(
        (format, codec),
        ("flac", "flac")
            | (
                "wav",
                "pcm_u8" | "pcm_s16le" | "pcm_s24le" | "pcm_s32le" | "pcm_f32le" | "pcm_f64le"
            )
    ) {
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
    if !matches!(
        (channels, s["channel_layout"].as_str()),
        (_, None | Some("unknown")) | (1, Some("mono")) | (2, Some("stereo"))
    ) {
        return Err("use a mono or stereo channel layout".into());
    }
    let mut child = Command::new("ffmpeg")
        .args(["-nostdin", "-xerror", "-v", "error", "-f", format, "-i"])
        .arg(&media)
        .args(["-map", "0:a:0", "-t", "901", "-ar", "48000", "-f", "f32le", "-"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| crate::missing("ffmpeg", &e))?;
    let result = read_samples(child.stdout.take().unwrap(), channels, frames, rate);
    if result.is_err() {
        let _ = child.kill();
    }
    let status = child.wait()?;
    let audio = result?;
    if !status.success() {
        return Err("corrupt or truncated audio".into());
    }
    if stage.is_none() && hash(&media)? != fingerprint {
        return Err("source changed during inspection".into());
    }
    Ok(Input {
        audio,
        source: Source { rate, channels, frames },
        name,
        hash: fingerprint,
    })
}

fn export(o: &Options) -> Result<Value> {
    match &o.out {
        Some(out) => publish(out, |dir| prepare(o, Some(dir))),
        None => prepare(o, None),
    }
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

struct Prepared {
    review: Review,
    stages: Vec<native::Stage>,
    sends: Vec<native::Return>,
    estimate: Option<Ambience>,
    tone: Option<Tone>,
    refinement: Option<Refinement>,
    learned: Option<Learned>,
    checks: Vec<Check>,
    neutral_headroom: Option<Value>,
}

// Estimate the three sample peaks checked by verify-render. Add aligned
// channels at unity, including unmatched tails, without allocating a mix.
fn neutral_headroom(vocal: &Audio, backing: &Audio) -> Option<Value> {
    let mut voice = 0_f32;
    let mut bed = 0_f32;
    let mut sum = 0_f32;
    for (v, b) in vocal.0.iter().zip(&backing.0) {
        for i in 0..v.len().max(b.len()) {
            let x = v.get(i).copied().unwrap_or_default();
            let y = b.get(i).copied().unwrap_or_default();
            voice = voice.max(x.abs());
            bed = bed.max(y.abs());
            sum = sum.max((x + y).abs());
        }
    }
    let peak = voice.max(bed).max(sum);
    if peak < 1. {
        return None;
    }
    // Round toward more attenuation for 1 dB of estimated sample headroom.
    let trim = ((-1. - 20. * f64::from(peak).log10()) * 100.).floor() / 100.;
    Some(json!({
        "vocal_peak":voice, "backing_peak":bed, "sum_peak":sum, "suggested_trim_db":trim
    }))
}

fn prepare(o: &Options, dir: Option<&Path>) -> Result<Value> {
    let v = input(&o.vocal, "vocal", dir).map_err(|e| format!("vocal: {e}"))?;
    let b = input(&o.inst, "instrumental", dir).map_err(|e| format!("instrumental: {e}"))?;
    if v.hash == b.hash || v.audio.0 == b.audio.0 {
        return Err("vocal and instrumental are identical".into());
    }

    let learned = if o.neutral || o.no_records {
        None
    } else {
        crate::records::learned()?
    };
    let targets = learned.as_ref().map(|l| l.targets.clone()).unwrap_or_default();
    let sources = [v.source.clone(), b.source.clone()];
    let mut review = review_toward(&v.audio, &b.audio, sources, o.neutral, o.responsive, &targets)?;
    let Review {
        plan: p,
        foundation,
        observations,
        ..
    } = &review;
    // Last in the chain, so the compressors keep the levels they were planned for.
    let mut tone = (o.tone && foundation.is_some())
        .then(|| meek_core::prepare::tone_toward(&v.audio, &b.audio, p, &targets))
        .flatten();
    let delay_ms = o.bpm.map_or(120., |bpm| (300000. / f64::from(bpm)).round() / 10.);
    let (mut sends, estimate) = if o.space {
        let estimate = (!o.fixed_space && foundation.is_some())
            .then(|| meek_core::prepare::ambience_toward(&v.audio, &b.audio, p, observations, delay_ms, &targets));
        let sends = if o.fixed_space && foundation.is_some() {
            Some(Sends {
                room_db: -18.,
                echo_db: Some(-24.),
                delay_ms,
            })
        } else {
            estimate.as_ref().and_then(|e| {
                Some(Sends {
                    room_db: e.room_db?,
                    echo_db: e.echo_db,
                    delay_ms,
                })
            })
        };

        (sends, estimate)
    } else {
        (None, None)
    };
    let outcome = (o.inserts() && foundation.is_some()).then(|| {
        let goal = Goal {
            targets: &targets,
            learned: learned.as_ref(),
            move_space: !o.fixed_space,
        };
        let evidence = review.foundation.as_mut();
        refine(&v.audio, &b.audio, &mut review.plan, evidence, &mut tone, &mut sends, &goal)
    });
    let checks = match &outcome {
        Some(done) => {
            let space = sends.is_some();
            judge(&v.audio, &b.audio, &done.mix, space, &review, tone.as_ref(), learned.as_ref())
        }
        None => checks(&v.audio, &b.audio, &review, tone.as_ref(), learned.as_ref()),
    };
    let mut stages = if o.inserts() {
        review.foundation.as_ref().map(native::stages).unwrap_or_default()
    } else {
        vec![]
    };
    stages.extend(tone.as_ref().and_then(native::tone));
    let sends = sends.map(|s| native::returns(s.delay_ms, s.room_db, s.echo_db)).unwrap_or_default();
    let result = Prepared {
        review,
        stages,
        sends,
        estimate,
        tone,
        refinement: outcome.map(|done| done.refinement),
        learned,
        checks,
        neutral_headroom: if o.neutral { neutral_headroom(&v.audio, &b.audio) } else { None },
    };
    if let Some(dir) = dir {
        save_session(dir, &result, &v, &b, o)
    } else {
        Ok(result.report(o, None))
    }
}

fn save_session(dir: &Path, result: &Prepared, v: &Input, b: &Input, o: &Options) -> Result<Value> {
    let p = &result.review.plan;
    let id = dir.file_name().unwrap().to_string_lossy().to_string()
        + &format!(
            "-{:x}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos()
        );
    write(dir.join("plan.json"), &p)?;
    let report = result.report(o, Some(id.clone()));
    write(dir.join("report.json"), &report)?;
    // Keep identity separate from reproducible options and actual insert/return controls.
    let mut settings = json!({
        "neutral":o.neutral, "foundation":o.inserts(),
        "responsive":o.responsive, "space":o.space, "fixed_space":o.fixed_space,
        "bpm":o.bpm, "stages":result.stages, "returns":result.sends
    });
    if o.tone {
        settings["tone"] = json!(true);
    }
    if let Some(learned) = &result.learned {
        settings["targets"] = json!(learned.targets);
    }
    let digest = format!("{:x}", Sha256::digest(serde_json::to_vec(&settings)?));
    let manifest = json!({
        "schema":1,"run":id,"version":env!("CARGO_PKG_VERSION"),
        "plan_sha256":hash(&dir.join("plan.json"))?,"settings_sha256":digest,
        "report_sha256":hash(&dir.join("report.json"))?,
        "vocal":{"file":v.name,"sha256":v.hash},
        "instrumental":{"file":b.name,"sha256":b.hash}
    });
    write(dir.join("manifest.json"), &manifest)?;
    let points = p
        .rides
        .iter()
        .flat_map(edit_context::corners)
        .map(|(time, gain)| format!("{{{time},{gain}}}"))
        .collect::<Vec<_>>()
        .join(",");
    let phrases = meek_core::prepare::phrases::points(&p.phrase_levels)
        .into_iter()
        .map(|(time, gain)| format!("{{{time},{gain}}}"))
        .collect::<Vec<_>>()
        .join(",");
    let sources = format!("local run='{id}'\nlocal names={{'{}','{}'}}\n", v.name, b.name);
    let config = format!(
        "{sources}local gains={{{},{}}}\nlocal lengths={{{}/{},{}/{}}}\nlocal points={{{points}}}\nlocal phrases={{{phrases}}}\n",
        p.vocal_db, p.instrumental_db, p.vocal.frames, p.vocal.rate, p.instrumental.frames, p.instrumental.rate
    );
    let reader = native::labels(&result.stages, &result.sends) + include_str!("snapshot.lua");
    let writer = include_str!("snapshot-write.lua");
    let manual = include_str!("snapshot-manual.lua");
    fs::write(dir.join("Snapshot.lua"), format!("{sources}{reader}{manual}{writer}"))?;

    // Run the embedded reader only after open.lua finishes its own pcall.
    // A snapshot failure must never enter the failed-import mute/bypass path.
    let mut open = include_str!("open.lua").to_owned();
    if o.capture_import {
        open.push_str(&format!(
            r#"
if ok then
  local expected=variant
  local captured=pcall(function()
    assert(r.GetPlayState()==0)
{reader}
    assert(not stopped and a~="null" and b~="null")
    local variant,slots=native()
    assert(variant=='"'..expected..'"' and slots~="null")
    local event=assert(capture())
    local failure=""
{writer}
  end)
  if not captured then
    r.ShowMessageBox("Project saved. Initial snapshot unconfirmed. Run Snapshot.lua before editing.","Meek",0)
  end
end
"#
        ));
    }
    fs::write(dir.join("Open Meek.lua"), format!("{config}local foundation,space=nil,nil\n{open}"))?;

    if !result.stages.is_empty() {
        fs::write(
            dir.join("Open Foundation.lua"),
            format!("{config}{}\n{open}", native::script(&result.stages)),
        )?;
    }
    if !result.sends.is_empty() {
        fs::write(
            dir.join("Open Space.lua"),
            format!(
                "{config}{}\n{}\n{open}",
                native::script(&result.stages),
                native::space_script(&result.sends)
            ),
        )?;
    }
    Ok(report)
}

impl Prepared {
    fn report(&self, o: &Options, id: Option<String>) -> Value {
        let Review {
            plan,
            placement,
            observations,
            sections,
            foundation,
        } = &self.review;
        let mut report = json!({"ok":true,"plan":plan,"placement":placement,"observations":observations,"sections":sections,"unsupported":["FX","mastering"]});
        if !plan.neutral {
            report["checks"] = json!(self.checks);
        }
        if let Some(refinement) = &self.refinement {
            report["finish"] = refinement.report(self.learned.as_ref());
        }
        if let Some(risk) = &self.neutral_headroom {
            report["neutral_headroom"] = risk.clone();
        }
        if let Some(learned) = &self.learned {
            report["records"] = json!(learned);
        }
        let status = |available: bool| {
            if !available {
                "insufficient_evidence"
            } else if o.inspect {
                "planned"
            } else {
                "audition_only"
            }
        };
        if let Some(run) = id {
            report["run"] = json!(run);
            report["entry"] = json!("Open Meek.lua");
            // The fullest session this export can offer.
            report["start"] = json!(if !self.sends.is_empty() {
                "Open Space.lua"
            } else if self.stages.is_empty() {
                "Open Meek.lua"
            } else {
                "Open Foundation.lua"
            });
        } else {
            report["status"] = json!("planned");
        }
        if o.inserts() {
            let available = !self.stages.is_empty();
            report["foundation"] = json!({"entry":(available&&!o.inspect).then_some("Open Foundation.lua"),"evidence":foundation,"stages":self.stages,"status":status(available)});
            if o.tone {
                report["foundation"]["tone"] = json!(self.tone);
            }
            report["unsupported"] = json!(["mastering"]);
        }
        if o.space {
            let available = !self.sends.is_empty();
            let mut routes = json!({"entry":(available&&!o.inspect).then_some("Open Space.lua"),"returns":self.sends,"status":status(available),"policy":if o.fixed_space{"fixed"}else{"adaptive"},"evidence":self.estimate});
            if available {
                routes["source"] = json!("Vocal");
                routes["mode"] = json!("post_fader");
                routes["wet_only"] = json!(true);
                routes["bpm"] = json!(o.bpm);
            }
            report["space"] = routes;
        }
        report
    }
}

fn control_unit<'a>(value: &Value, unit: &'a str) -> &'a str {
    if unit == "octaves" && value.as_f64() == Some(1.) {
        "octave"
    } else {
        unit
    }
}

fn echo_boundary(evidence: &Value) -> Option<&'static str> {
    let tested = evidence["tested_starts"].as_u64()?;
    if tested < 5 || !evidence["echo_exposure_db"].is_number() {
        return None;
    }
    let overlaps = evidence["overlapping_starts"].as_u64()?;
    // First whole count at or above 75%, including totals not divisible by four.
    let cutoff = tested - tested / 4;
    match evidence["reason"].as_str()? {
        "filtered_room_and_echo" if overlaps == cutoff - 1 => Some(
            "One more overlap would omit Echo (75% cutoff). The 10 ms grid can miss a brief tail. Check whether it could mask the first word.",
        ),
        "echo_overlaps_entries" if overlaps == cutoff => Some(
            "One fewer overlap would allow Echo. The 10 ms grid can count a near miss. Check whether a repeat would mask the first word.",
        ),
        _ => None,
    }
}

pub fn run(o: Options) -> std::result::Result<String, String> {
    let json = o.json;
    let o = o.resolve().inspect_err(|e| {
        if json {
            println!("{}", json!({"ok":false,"error":e}));
        }
    })?;
    match export(&o) {
        Ok(value) if o.json => Ok(value.to_string()),
        Ok(value) if !o.details => Ok(brief::text(&value, &o)),
        Ok(value) => {
            let p = &value["plan"];
            let detail = if o.inspect { "--json" } else { "report.json" };
            let count = p["rides"].as_array().unwrap().len();
            let mut lines = vec![format!(
                "AA v1 | Vocal {} dB | Instrumental {} dB | {} pre-FX ride{}",
                p["vocal_db"],
                p["instrumental_db"],
                count,
                if count == 1 { "" } else { "s" }
            )];
            if let Some(n) = value["records"]["records"].as_u64() {
                lines.push(format!(
                    "Aimed closer to the {n} records you added. Compare without them: --no-records"
                ));
            }
            lines.extend(explain::summary(&value));
            if let Some(trim) = value["neutral_headroom"]["suggested_trim_db"].as_f64() {
                lines.push(format!(
                    "Neutral headroom warning | An input or the sum reaches full scale at 48 kHz. For 1 dB of estimated sample headroom, try {trim:.2} dB on separate copies of both inputs. No trim applied. Verify the render."
                ));
            }
            for r in p["phrase_levels"]
                .as_array()
                .into_iter()
                .flatten()
                .chain(p["rides"].as_array().unwrap())
            {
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
                lines.push("Suggested section changes | Post-FX vocal volume | Unapplied".into());
                lines.push(
                    "Each 4 s block needs a median gap of at least 1 dB across paired frames, after planned faders and before FX or rides."
                        .into(),
                );
                for (index, n) in sections.iter().take(3).enumerate() {
                    let trim = n["audition_db"].as_f64().unwrap();
                    lines.push(format!("Section {} | {:.2}-{:.2} s | backing {:+.1} dB vs typical, vocal {:+.1} dB | try {:+.2} dB with gentle ramps. Check headroom and phrasing.",
                        index+1,
                        n["start"].as_f64().unwrap()/48000., n["end"].as_f64().unwrap()/48000.,
                        n["backing_change_db"].as_f64().unwrap(), n["vocal_change_db"].as_f64().unwrap(), trim));
                    let shifted = n["shifted_auditions_db"].as_array().unwrap();
                    let moves = || shifted.iter().filter_map(Value::as_f64);
                    let same = moves().filter(|db| db * trim > 0.).count();
                    if same < shifted.len() {
                        let action = if moves().any(|db| db * trim < 0.) {
                            "The direction can reverse. Keep the original until you check the words."
                        } else {
                            "Block timing matters. Compare with the unchanged passage first."
                        };
                        lines.push(format!(
                            "  At the midpoint, {same} of 3 shifted block alignments suggest the same direction. {action}"
                        ));
                    }
                    let first = n["min_gap_start"].as_f64().unwrap() / SR as f64;
                    let gap = n["min_gap_db"].as_f64().unwrap();
                    let direction = if trim > 0. { "below" } else { "above" };
                    lines.push(format!(
                        "  Smallest median gap | {first:.2}-{:.2} s | vocal {gap:.2} dB {direction} backing.",
                        first + 4.
                    ));
                    // Both values are already rounded to hundredths in the report.
                    if trim.abs() == gap {
                        lines.push("  The suggested trim uses the full gap here. Listen for overcorrection.".into());
                    }
                    for (edge, field) in [("first", "opposing_start_db"), ("last", "opposing_end_db")] {
                        if let Some(change) = n[field].as_f64() {
                            lines.push(format!(
                                "  Check the {edge} second. Median backing was {change:+.2} dB vs typical on paired frames, opposite to the section change. Compare the ramp with the unchanged mix."
                            ));
                        }
                    }
                    if let (Some(a), Some(z)) = (n["evidence_start"].as_f64(), n["evidence_end"].as_f64()) {
                        lines.push(format!(
                            "  Measured across {:.2}-{:.2} s. The shorter trial leaves uncertain edges alone. Check the neighboring words.",
                            a / SR as f64,
                            z / SR as f64
                        ));
                    }
                    if n["basis"] == "vocal" {
                        lines.push(
                            "  The vocal shift may be expressive. Compare with the unchanged mix. Keep the original if phrasing suffers."
                                .into(),
                        );
                    }
                }
                lines.push("Try one section in the Windows preview helper (scripts/preview.cjs --trial-section=1 for the first). Listen across both 600 ms ramps.".into());
                if sections.len() > 3 {
                    lines.push(format!("See {detail} for all {} sections.", sections.len()));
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
                    lines.push(format!("See {detail} for all {} passages.", notes.len()));
                }
            }
            let observations = value["observations"].as_array().unwrap();
            if !observations.is_empty() {
                lines.push("Dry vocal listening checks (before processing):".into());
                // Repeated early consonants must not hide a later lift or
                // the stereo tail that caused AA to withhold both sends.
                let mut shown = std::collections::BTreeSet::new();
                for n in observations {
                    if !shown.insert(n["kind"].as_str().unwrap()) {
                        continue;
                    }
                    let unit = match n["metric"].as_str() {
                        Some("high_band_percent") => "% of weighted energy near 5–10 kHz",
                        Some("presence_band_percent") => "% of weighted energy near 2–4 kHz",
                        Some("frequency_hz") => " Hz",
                        Some("tail_decay_db") => " dB decay",
                        _ => " dB above surrounding levels",
                    };
                    lines.push(format!(
                        "{:.2}–{:.2} s · {} ({}) · {:.1}{}.{} {}",
                        n["start"].as_f64().unwrap() / SR as f64,
                        n["end"].as_f64().unwrap() / SR as f64,
                        n["kind"].as_str().unwrap().replace('_', " "),
                        n["confidence"].as_str().unwrap(),
                        n["value"].as_f64().unwrap(),
                        unit,
                        explain::deess_note(&value, n),
                        n["cue"].as_str().unwrap()
                    ));
                    if let Some(evidence) = n["tone_evidence"].as_object() {
                        let seconds = |key: &str| evidence[key].as_f64().unwrap() / SR as f64;
                        lines.push(format!(
                            "Listen near {:.2} s. {} matching readings, first at {:.2} s and last at {:.2} s. Widest spacing {:.2} s. These points do not establish when the tone starts or stops.",
                            seconds("audition_frame"), evidence["readings"], seconds("first_frame"),
                            seconds("last_frame"), seconds("largest_spacing_frames")
                        ));
                    }
                    if let Some(support) = n["support"].as_array() {
                        let times = support
                            .iter()
                            .map(|note| {
                                format!(
                                    "{:.2}–{:.2} s ({:.0} Hz pitch)",
                                    note["start"].as_f64().unwrap() / SR as f64,
                                    note["end"].as_f64().unwrap() / SR as f64,
                                    note["pitch_hz"].as_f64().unwrap()
                                )
                            })
                            .collect::<Vec<_>>();
                        lines.push(format!("Compare notes at {}.", times.join(", ")));
                    }
                }
                if observations.len() > shown.len() {
                    lines.push(format!("See {detail} for all {} vocal checks.", observations.len()));
                }
            }
            if let Some(out) = &o.out {
                let balance = out.join("Open Meek.lua");
                let start = value["start"].as_str().unwrap_or("Open Meek.lua");
                if start == "Open Meek.lua" {
                    lines.push(format!(
                        "Balance only. No FX or mastering. In a new blank REAPER project run {}",
                        balance.display()
                    ));
                } else {
                    lines.insert(
                        1,
                        format!("Start here | In a new blank REAPER project run {}", out.join(start).display()),
                    );
                    lines.push(format!("Balance only, without FX: {}", balance.display()));
                }
            } else {
                lines.insert(0, "Planned only. No session written.".into());
            }
            if o.inserts() {
                if o.responsive {
                    let detail = &value["foundation"]["evidence"]["response"];
                    if !detail.is_null() {
                        lines.push(format!(
                            "Responsive audition | low-mid overlap {}% | peak criteria met in {} of {} usable one-second windows | burst level {}",
                            value["foundation"]["evidence"]["low_mid_overlap_percent"],
                            detail["peak_windows"],
                            detail["active_windows"],
                            detail["burst_relative_db"]
                                .as_f64()
                                .map_or_else(|| "unavailable".into(), |db| format!("{db:+.1} dB vs active vocal"))
                        ));
                    }
                }
                if !value["foundation"]["stages"].as_array().unwrap().is_empty() {
                    if let Some(out) = &o.out {
                        lines.push(format!(
                            "Vocal FX without room or echo, in its own empty project: {}",
                            out.join("Open Foundation.lua").display()
                        ));
                    }
                    for stage in value["foundation"]["stages"].as_array().unwrap() {
                        let controls = stage["controls"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .map(|c| {
                                let unit = control_unit(&c["value"], c["unit"].as_str().unwrap());
                                format!("{} {} {unit}", c["label"].as_str().unwrap(), c["value"])
                            })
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
                    lines.push(format!("Room check | vocal vs later backing {room:+.1} dB at the 90th percentile."));
                    let tested = &evidence["tested_starts"];
                    let both = &evidence["overlapping_starts"];
                    let consecutive = &evidence["sustained_coincident_starts"];
                    if tested != 0 {
                        lines.push(format!(
                            "Echo check | Vocal activity in both 80 ms windows (entry and one tap earlier) at {both} of {tested} phrase starts."
                        ));
                        if both != consecutive {
                            lines.push(format!(
                                "Timing estimate | Shared active 10 ms frames at {} of {tested} starts. Consecutive matches at {consecutive}.",
                                evidence["coincident_starts"]
                            ));
                        }
                    }
                }
                match evidence["reason"].as_str() {
                    Some("few_phrase_starts") => lines.push("Echo omitted. Fewer than five usable phrase starts.".into()),
                    Some("echo_overlaps_entries") if evidence["echo_exposure_db"].is_number() => {
                        lines.push("Echo omitted. The 75% cutoff counts activity anywhere in both windows.".into())
                    }
                    Some("echo_overlaps_entries" | "insufficient_echo_overlap") => {
                        lines.push("Echo omitted. Insufficient backing at repeat time.".into())
                    }
                    _ => {}
                }
                if let Some(note) = echo_boundary(evidence) {
                    lines.push(note.into());
                }
                if !value["space"]["returns"].as_array().unwrap().is_empty() {
                    if let Some(out) = &o.out {
                        lines.push(format!(
                            "Vocal FX with room and echo, in its own empty project: {}. Mute returns to compare. Check peaks.",
                            out.join("Open Space.lua").display()
                        ));
                    }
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
            if o.out.is_some() && !o.neutral {
                lines.push("After mixing, save your edited copy, stop playback and run Snapshot.lua in REAPER.".into());
                lines.push("To compare with the plan, run this inside the output folder. Replace N with the number REAPER shows.".into());
                lines.push("meek retained --bundle . --snapshot snapshot-N.json --text".into());
                lines.push(if o.capture_import {
                    "Each Open script attempts an initial snapshot after saving. Note its number before editing.".into()
                } else {
                    "For a before-and-after check, also capture the untouched import. Snapshots cannot show editing time or intent.".into()
                });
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

// The tolerance is strict. Decimal readings such as 2.15 and 2.14 can
// subtract to slightly less than 0.01 after conversion to binary.
fn same_db(a: f64, b: f64) -> bool {
    let rounding = 4. * f64::EPSILON * a.abs().max(b.abs()).max(1.);
    (a - b).abs() < 0.01 - rounding
}

// Only legacy tracks can lack both checks. Never accept a static position
// alongside a non-default or explicitly unreadable Volume envelope.
fn static_fader(track: &Value) -> Option<bool> {
    if let Some(post) = track.get("post_fx_volume") {
        return Some(post == false && track["static_fader"] == true);
    }
    track.get("static_fader").map(|flag| flag == true)
}

// Fader positions only. Subtract before rounding so an equal trim cancels.
// Older snapshots cannot distinguish a static fader from Volume automation.
fn fader_balance(p: &MixPlan, s: &Value) -> Option<[f64; 3]> {
    if p.neutral {
        return None;
    }
    let level = |track: &Value| {
        let db = track["db"].as_f64()?;
        (static_fader(track) == Some(true) && (-150.0..=24.0).contains(&db)).then_some(db)
    };
    let planned = p.vocal_db - p.instrumental_db;
    let measured = level(&s["vocal"])? - level(&s["instrumental"])?;
    Some([planned, measured, measured - planned].map(|db| (db * 1000.).round() / 1000.))
}

// Preserve the writer's observation across exports. Never mint an ID here or
// forward arbitrary fields from a private snapshot. Older snapshots lack it.
fn snapshot_capture(snapshot: &Value) -> Option<Value> {
    let capture = &snapshot["capture"];
    let id = capture["id"].as_str()?;
    let unix_s = capture["unix_s"].as_u64()?;
    if !id.split('-').map(str::len).eq([8, 4, 4, 4, 12])
        || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
        || id == "00000000-0000-0000-0000-000000000000"
        || !(1..=9_007_199_254_740_991).contains(&unix_s)
    {
        return None;
    }
    Some(json!({"id":id.to_ascii_lowercase(),"unix_s":unix_s}))
}

fn compare(bundle: &Path, snapshot: &Path, text: bool) -> Result<String> {
    let m = read(&bundle.join("manifest.json"))?;
    let s = read(snapshot)?;
    let path = bundle.join("plan.json");
    if m["schema"] != 1 || s["schema"] != 1 || !m["run"].is_string() || s["run"] != m["run"] || m["plan_sha256"] != hash(&path)? {
        return Err("run, schema or plan mismatch".into());
    }
    for role in ["vocal", "instrumental"] {
        let name = m[role]["file"].as_str().ok_or("missing media name")?;
        if name != format!("{role}.wav") && name != format!("{role}.flac") {
            return Err(format!("unexpected {role} filename").into());
        }
        let media = bundle.join(name);
        let meta = media.symlink_metadata().map_err(|_| format!("missing {role} media"))?;
        if !meta.is_file() || meta.len() > 1_100_000_000 || m[role]["sha256"] != hash(&media)? {
            return Err(format!("{role} media mismatch").into());
        }
    }
    let p: MixPlan = serde_json::from_value(read(&path)?)?;
    p.validate()?;
    if let Some(stopped) = s.get("import_stopped") {
        let reason = match stopped["reason"].as_str() {
            Some("missing_fx") => "missing_fx",
            Some("unsupported_control") => "unsupported_control",
            _ => "setup_failed",
        };
        let bypassed = stopped["muted_and_bypassed"] == true;
        if text {
            let state = if bypassed {
                "Tracks muted and FX bypassed"
            } else {
                "Mute or bypass unconfirmed. Do not play"
            };
            return Ok(format!(
                "AA import stopped | {reason} | {state}. Discard the partial project without saving."
            ));
        }
        return Ok(
            json!({"run":m["run"],"capture":snapshot_capture(&s),"status":"import_stopped","reason":reason,"muted_and_bypassed":bypassed,
             "vocal":"unknown","instrumental":"unknown","fader_balance":null,"edit_context":null,"item_placement":null,"rides":[],"fx":"unavailable"})
            .to_string(),
        );
    }
    let fader = |key: &str, expected: f64| match s[key]["db"].as_f64() {
        None => "unknown",
        Some(x) if !(-150.0..=24.0).contains(&x) || static_fader(&s[key]) == Some(false) => "unknown",
        Some(x) if same_db(x, expected) => "kept",
        Some(x) if same_db(x, 0.) => "removed",
        _ => "adjusted",
    };
    let v = &s["vocal"];
    let balance = fader_balance(&p, &s);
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
        if let Some([planned, measured, delta]) = balance {
            lines.push(format!(
                "Fader difference (vocal minus instrumental) | planned {planned:+.2} dB | snapshot {measured:+.2} dB | change {delta:+.2} dB"
            ));
        } else if !p.neutral {
            lines.push("Fader difference unavailable. Check both tracks and their Volume automation with playback stopped.".into());
        }
        if p.rides.is_empty() {
            lines.push("No pre-FX rides planned.".into());
        }
    }
    let mut rides = vec![];
    let points = edit_context::points(v);
    for r in &p.rides {
        let expected = edit_context::corners(r);
        let status = match points.as_deref() {
            None => "unknown",
            Some(_) if !v["active"].is_boolean() => "unknown",
            Some(points) => {
                let first = points.partition_point(|pt| pt.0 < r.start);
                let last = points.partition_point(|pt| pt.0 <= r.end);
                let inside = &points[first..last];
                if inside.is_empty() {
                    "removed"
                } else if v["active"] == false {
                    "bypassed"
                } else if inside.len() == 4
                    && inside
                        .iter()
                        .zip(expected)
                        .all(|(pt, (t, g))| pt.0 == t && same_db(pt.1, g) && pt.2 == 0)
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
    let fx = readback::compare(bundle, &m, &s);
    let context = edit_context::compare(&p.rides, &p.phrase_levels, &s, &fx);
    let placement = json!({
        "vocal":edit_context::placement(&p.vocal, &s["vocal"]),
        "instrumental":edit_context::placement(&p.instrumental, &s["instrumental"])
    });
    if text {
        lines.push(edit_context::text(&context));
        lines.push(edit_context::placement_text("Vocal", &placement["vocal"]));
        lines.push(edit_context::placement_text("Backing", &placement["instrumental"]));
        lines.extend(readback::text(&fx));
        return Ok(lines.join("\n"));
    }
    let faders = balance.map(|[planned, measured, delta]| json!({"planned_db":planned,"measured_db":measured,"delta_db":delta}));
    let result = json!({"run":m["run"],"capture":snapshot_capture(&s),"vocal":vocal,"instrumental":instrumental,
        "fader_balance":faders,"edit_context":context,"item_placement":placement,"rides":rides,"fx":fx});
    Ok(result.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn echo_boundary_requires_one_decisive_overlap_and_usable_backing() {
        let included = "filtered_room_and_echo";
        let omitted = "echo_overlaps_entries";
        let evidence = |tested: u64, overlaps: u64, reason: &str| {
            json!({
                "tested_starts": tested,
                "overlapping_starts": overlaps,
                "echo_exposure_db": 0.,
                "reason": reason
            })
        };
        // 75% of seven is 5.25, so six is the first omitted count.
        for (count, reason, near) in [(4, included, false), (5, included, true), (6, omitted, true), (7, omitted, false)] {
            assert_eq!(echo_boundary(&evidence(7, count, reason)).is_some(), near);
        }
        assert_eq!(echo_boundary(&evidence(4, 3, "few_phrase_starts")), None);
        assert_eq!(echo_boundary(&evidence(8, 5, "insufficient_echo_overlap")), None);
        let mut uncovered = evidence(8, 6, omitted);
        uncovered["echo_exposure_db"] = Value::Null;
        assert_eq!(echo_boundary(&uncovered), None);
    }

    #[test]
    fn neutral_peaks_respect_alignment_polarity_and_unmatched_tails() {
        let mut voice = Audio([vec![0.75, 0.], vec![0., 0.75]]);
        let mut bed = Audio([vec![-0.5, 0.75, 0.], vec![0.75, 0., 0.]]);
        assert!(neutral_headroom(&voice, &bed).is_none());
        // A unity stem can fail verification even when its mix cancels.
        voice.0[0][0] = 1.;
        let stem = neutral_headroom(&voice, &bed).unwrap();
        assert_eq!(stem["vocal_peak"], 1.);
        assert_eq!(stem["sum_peak"], 0.75);
        assert_eq!(stem["suggested_trim_db"], -1.);
        bed.0[1][2] = -1.5;
        let tail = neutral_headroom(&voice, &bed).unwrap();
        assert_eq!(tail["backing_peak"], 1.5);
        assert_eq!(tail["sum_peak"], 1.5);
        assert_eq!(tail["suggested_trim_db"], -4.53);
    }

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
