//! Temporary: prints what every kind of file leaves behind. Goes before this is merged.
mod common;

use std::io::Write;
use std::process::Command;

use common::*;
use meek_core::align::separate;
use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR, shift, subtract};
use meek_core::features::{Profile, profile, track};
use meek_core::stats::db;

fn say(line: String) {
    writeln!(std::io::stderr(), "NUMBERS {line}").expect("stderr");
}

fn power(a: &Audio) -> f64 {
    a.0.iter().flatten().map(|&v| f64::from(v) * f64::from(v)).sum::<f64>() / (2 * a.len()) as f64
}

fn codec(x: &Audio, rate: &str, name: &str) -> Audio {
    let dir = std::env::temp_dir().join(format!("meek-numbers-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("temp dir");
    let (raw, mp3, back) = (
        dir.join(format!("{name}.raw")),
        dir.join(format!("{name}.mp3")),
        dir.join(format!("{name}.out")),
    );
    let bytes: Vec<u8> = (0..x.len())
        .flat_map(|s| [x.0[0][s], x.0[1][s]])
        .flat_map(f32::to_le_bytes)
        .collect();
    std::fs::write(&raw, bytes).expect("raw");
    let run = |args: &mut Command| assert!(args.status().expect("ffmpeg").success());
    run(Command::new("ffmpeg")
        .args(["-v", "error", "-y", "-f", "f32le", "-ar", "48000", "-ac", "2", "-i"])
        .arg(&raw)
        .args(["-c:a", "libmp3lame", "-b:a", rate])
        .arg(&mp3));
    run(Command::new("ffmpeg")
        .args(["-v", "error", "-y", "-i"])
        .arg(&mp3)
        .args(["-f", "f32le", "-ar", "48000", "-ac", "2"])
        .arg(&back));
    let got: Vec<f32> = std::fs::read(&back)
        .expect("decoded")
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect();
    Audio(std::array::from_fn(|c| got.iter().skip(c).step_by(2).copied().collect()))
}

/// The gain `after` has over `before`, in blocks of a millisecond.
fn gains(before: &Audio, after: &Audio) -> Vec<f32> {
    (0..before.len())
        .step_by(SR / 1000)
        .map(|a| {
            let at = (a..(a + SR / 1000).min(before.len()))
                .max_by(|&i, &j| before.0[0][i].abs().total_cmp(&before.0[0][j].abs()))
                .unwrap_or(a);
            if before.0[0][at] == 0.0 {
                1.0
            } else {
                after.0[0][at] / before.0[0][at]
            }
        })
        .collect()
}

fn times(x: &Audio, gain: &[f32]) -> Audio {
    Audio(
        x.0.clone()
            .map(|ch| ch.iter().enumerate().map(|(s, v)| v * gain[s / (SR / 1000)]).collect()),
    )
}

fn one(name: &str, full: &Audio, inst: &Audio, truth: &Audio) {
    let it = track(inst, false);
    let got = separate(full, inst, &it).expect("separate");
    let n = truth.len();
    let (mut error, mut own, mut dot) = (0.0, 0.0, 0.0);
    for c in 0..2 {
        for s in 0..n {
            let (v, t) = (f64::from(got.vocal.0[c][s]), f64::from(truth.0[c][s]));
            error += (v - t) * (v - t);
            own += t * t;
            dot += v * t;
        }
    }
    let (mut left, mut music) = (0.0, 0.0);
    for a in (0..n - 4800).step_by(4800) {
        let block = |x: &Audio| -> f64 {
            (0..2)
                .flat_map(|c| x.0[c][a..a + 4800].iter())
                .map(|&v| f64::from(v) * f64::from(v))
                .sum()
        };
        let near = (a.saturating_sub(2400)..(a + 7200).min(n)).all(|s| f64::from(truth.0[0][s]).abs() < 1e-5);
        if near {
            left += block(&got.vocal);
            music += block(inst);
        }
    }
    let rests = if music > 0.0 {
        format!("{:.1}", db(left) - db(music))
    } else {
        "-".to_string()
    };
    say(format!(
        "{name} | error {:.1} | level {:.2} | rests {rests} | bleed {:.1} | lag {}",
        db(error) - db(own),
        20.0 * (dot / own).log10(),
        got.bleed_db,
        got.lag,
    ));
    let want = profile(&track(truth, true), &it, -120.0, None, None).expect("truth");
    let read = profile(
        &got.track,
        &it,
        got.bleed_db,
        Some(got.bleed_bands.clone()),
        Some(want.spans.clone()),
    );
    let read = match read {
        Ok(read) => read,
        Err(e) => return say(format!("{name} | read: {e}")),
    };
    let off = |f: fn(&Profile) -> f64| format!("{:.2}", f(&read) - f(&want));
    say(format!(
        "{name} | read: lines {}/{} level {} swing {} evenness {} presence {} esses {} width {} reverb {} ({:.1} to {:.1})",
        read.sung.iter().filter(|&&s| s).count(),
        want.spans.len(),
        off(|p| p.level),
        off(|p| p.spread),
        off(|p| p.micro),
        off(|p| p.presence_p10),
        off(|p| p.sib_peak),
        off(|p| p.width),
        off(|p| p.space.tail_early),
        want.space.tail_early,
        read.space.tail_early,
    ));
}

fn cases(song: &str, inst: &Audio, voice: &Audio, no_rests: &Audio, moves: bool) {
    let full = mix(inst, voice);
    let level = db(power(&full));
    one(&format!("{song}: lossless"), &full, inst, voice);
    let eqd = eq(
        inst,
        &[
            Band {
                kind: Kind::Bell,
                freq: 1000.0,
                gain: 1.5,
                bw: 2.0,
            },
            Band {
                kind: Kind::HighShelf,
                freq: 5000.0,
                gain: 3.0,
                bw: 1.0,
            },
        ],
    );
    one(&format!("{song}: other EQ"), &mix(&eqd, voice), inst, voice);
    // A loop lines up with itself at every round, so only a song that goes somewhere can be shifted.
    if moves {
        let late = shift(&full, 1234, full.len() + 1234).expect("shift");
        one(&format!("{song}: shifted"), &late, inst, voice);
    }
    let limited = compress(&full, level + 2.0, 4.0);
    let g = gains(&full, &limited);
    one(&format!("{song}: gain ride"), &limited, inst, &times(voice, &g));
    let hot = scale(&full, 8.0);
    let loud = compress(&hot, level + 8.0, 20.0);
    let g = gains(&hot, &loud);
    one(&format!("{song}: mastered loud"), &loud, inst, &times(&scale(voice, 8.0), &g));
    one(&format!("{song}: mp3 320k"), &codec(&full, "320k", "full"), inst, voice);
    one(
        &format!("{song}: two mp3 128k"),
        &codec(&full, "128k", "full"),
        &codec(inst, "128k", "inst"),
        voice,
    );
    let mut extra = Audio::zeros(inst.len());
    for c in 0..2 {
        for s in 21 * SR..23 * SR {
            extra.0[c][s] = inst.0[c][s - 3 * SR] * 0.2;
        }
    }
    one(&format!("{song}: injected bleed"), &mix(&full, &extra), inst, &mix(voice, &extra));
    one(&format!("{song}: hardly any rests"), &mix(inst, no_rests), inst, no_rests);
    let quiet = scale(voice, -24.0);
    one(&format!("{song}: very quiet voice"), &mix(inst, &quiet), inst, &quiet);
    let wet = reverb(voice, 4.0, -6.0, 1, 0.0);
    one(&format!("{song}: long reverb"), &mix(inst, &wet), inst, &wet);
}

fn memory_kb(key: &str) -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .unwrap_or_default()
        .lines()
        .find(|l| l.starts_with(key))
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|v| v.parse().ok())
        .unwrap_or(0)
}

#[test]
fn numbers() {
    let (inst, voice) = looped(240);
    let full = mix(&inst, &voice);
    for run in 0..3 {
        std::fs::write("/proc/self/clear_refs", "5").ok();
        let before = memory_kb("VmRSS:");
        let start = std::time::Instant::now();
        let vocal = subtract(&full, &inst);
        let took = start.elapsed().as_secs_f64();
        say(format!(
            "4 min, run {run}: subtract {took:.2} s, {} MB above what was held, {} threads, {}",
            (memory_kb("VmHWM:").saturating_sub(before)) / 1024,
            std::thread::available_parallelism().map_or(0, usize::from),
            vocal.len()
        ));
    }
    let (inst, voice) = looped(32);
    let round = |x: &Audio| Audio(x.0.clone().map(|ch| (0..ch.len()).map(|s| ch[s % (2 * SR)]).collect()));
    cases("loop", &inst, &voice, &round(&voice), false);
    let s = &*SONG;
    let (a, b) = s.phrases[2];
    let (a, b) = ((a * SR as f64) as usize + 4800, (b * SR as f64) as usize - 4800);
    let held = Audio(s.vocal.0.clone().map(|ch| (0..ch.len()).map(|i| ch[a + i % (b - a)]).collect()));
    cases("song", &s.inst, &s.vocal, &held, true);
}
