#[path = "../../core/tests/common/mod.rs"]
mod common;

use std::path::{Path, PathBuf};
use std::process::Command;

use common::{compress, delay, eq, mix, reverb, scale};
use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR, T, shift};
use meek_core::features::{Profile, profile, track};
use meek_core::stats::{db, percentile};

const KEYS: [&str; 10] = [
    "level",
    "spread",
    "micro",
    "tail_early",
    "tail_rt60",
    "tail_highs",
    "tail_width",
    "width",
    "sib_peak",
    "presence_p10",
];

fn ffmpeg(args: &[&str], input: Option<Vec<u8>>) -> Vec<u8> {
    use std::io::Write;
    let mut child = Command::new("ffmpeg")
        .args(["-v", "error"])
        .args(args)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .expect("ffmpeg");
    let mut stdin = child.stdin.take().expect("stdin");
    std::thread::spawn(move || stdin.write_all(&input.unwrap_or_default()));
    let out = child.wait_with_output().expect("ffmpeg output");
    assert!(out.status.success(), "ffmpeg {args:?} failed");
    out.stdout
}

fn load(path: &Path) -> Audio {
    let raw = ffmpeg(
        &["-i", &path.to_string_lossy(), "-ac", "2", "-ar", "48000", "-f", "f32le", "-"],
        None,
    );
    let channel = |c: usize| {
        raw.chunks_exact(8)
            .map(|f| f32::from_le_bytes([f[4 * c], f[4 * c + 1], f[4 * c + 2], f[4 * c + 3]]))
            .collect()
    };
    Audio([channel(0), channel(1)])
}

fn save(path: &Path, x: &Audio) {
    let bytes = x.0[0]
        .iter()
        .zip(&x.0[1])
        .flat_map(|(a, b)| [a.to_le_bytes(), b.to_le_bytes()])
        .flatten()
        .collect();
    ffmpeg(
        &[
            "-y",
            "-f",
            "f32le",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-i",
            "-",
            "-c:a",
            "pcm_s24le",
            &path.to_string_lossy(),
        ],
        Some(bytes),
    );
}

fn limit(x: &Audio, ceiling_db: f64) -> Audio {
    let blk = SR / 1000;
    let n = x.len() / blk + 1;
    let peak: Vec<f64> = (0..n)
        .map(|j| {
            (j * blk..((j + 1) * blk).min(x.len()))
                .map(|s| f64::from(x.0[0][s].abs().max(x.0[1][s].abs())))
                .fold(0.0, f64::max)
        })
        .collect();
    let ahead: Vec<f64> = (0..n).map(|j| (0..5).map(|k| peak[(j + k) % n]).fold(0.0, f64::max)).collect();
    let kr = (-1.0f64 / 50.0).exp();
    let mut g = 1.0;
    let gains: Vec<f64> = ahead
        .iter()
        .map(|&p| {
            let t = (10f64.powf(ceiling_db / 20.0) / p.max(1e-9)).min(1.0);
            g = if t < g { t } else { kr * g + (1.0 - kr) * t };
            g
        })
        .collect();
    Audio(
        x.0.clone()
            .map(|ch| ch.iter().enumerate().map(|(s, v)| v * gains[s / blk] as f32).collect()),
    )
}

fn chain(v: &Audio) -> Audio {
    let level = db(percentile(
        &v.0[0].iter().map(|&s| f64::from(s) * f64::from(s)).collect::<Vec<_>>(),
        99.5,
    ));
    let bands = [
        Band {
            kind: Kind::Bell,
            freq: 400.0,
            gain: -3.0,
            bw: 1.0,
        },
        Band {
            kind: Kind::Bell,
            freq: 3150.0,
            gain: 4.0,
            bw: 1.0,
        },
        Band {
            kind: Kind::HighShelf,
            freq: 8000.0,
            gain: 3.0,
            bw: 1.0,
        },
    ];
    let dry = compress(&eq(v, &bands), level - 12.0, 4.0);
    let delayed = delay(&dry, 0.4, -16.0, -6.0);
    let echoes = Audio(std::array::from_fn(|c| {
        delayed.0[c].iter().zip(&dry.0[c]).map(|(a, b)| a - b).collect()
    }));
    mix(&reverb(&dry, 1.6, -12.0, 1, -4.0), &echoes)
}

fn run(home: &Path, args: &[&str]) -> String {
    let out = Command::new(env!("CARGO_BIN_EXE_meek"))
        .env("MEEK_HOME", home)
        .args(args)
        .output()
        .expect("meek");
    assert!(out.status.success(), "meek {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).into_owned()
}

fn errors(prof: &Profile, truth: &Profile) -> String {
    KEYS.iter()
        .map(|k| format!("{k} {:+.2}", prof.get(k) - truth.get(k)))
        .collect::<Vec<_>>()
        .join(", ")
}

#[test]
#[ignore = "needs real audio: MEEK_OFFVOCAL and MEEK_VOCAL (MEEK_ORACLE_DIR for output, default /tmp/meek-oracle)"]
fn real_audio_oracle() {
    let var = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("set {k}"));
    let work = PathBuf::from(std::env::var("MEEK_ORACLE_DIR").unwrap_or_else(|_| "/tmp/meek-oracle".into()));
    std::fs::create_dir_all(&work).expect("work dir");
    let home = work.join("home");
    let inst = load(Path::new(&var("MEEK_OFFVOCAL")));
    let dry = shift(&load(Path::new(&var("MEEK_VOCAL"))), 0, inst.len()).expect("vocal");
    let it = track(&inst, false);
    let wet = chain(&dry);
    let level = profile(&track(&wet, true), &it, -120.0, None, None).expect("profile").level;
    let (wet, dry) = (scale(&wet, -4.0 - level), scale(&dry, -4.0 - level));
    let truth = profile(&track(&wet, true), &it, -120.0, None, None).expect("truth");
    let ride_at = truth.phrases[5];
    let mut ridden = wet.clone();
    for ch in &mut ridden.0 {
        let (a, b) = ((ride_at[0] * SR as f64) as usize, (ride_at[1] * SR as f64) as usize);
        ch[a..b].iter_mut().for_each(|v| *v *= 10f32.powf(4.0 / 20.0));
    }
    let loud_inst = scale(&inst, 20.0 * 1.6f64.log10());
    let files = [
        ("off", inst.clone()),
        ("full", mix(&inst, &wet)),
        ("wet", wet.clone()),
        ("dry", dry),
        ("wet_plus3", scale(&wet, 3.0)),
        ("wet_ride", ridden),
        ("off_m", limit(&loud_inst, -1.0)),
        ("full_m", limit(&mix(&loud_inst, &wet), -1.0)),
    ];
    let path = |k: &str| work.join(format!("{k}.wav")).to_string_lossy().into_owned();
    for (k, x) in &files {
        save(Path::new(&path(k)), x);
    }
    let mp3 = work.join("full_m.mp3").to_string_lossy().into_owned();
    ffmpeg(&["-y", "-i", &path("full_m"), "-ar", "44100", "-b:a", "320k", &mp3], None);
    println!(
        "truth: {}, delay {:.2} s, echo {:.1} dB, feedback {:.1} dB",
        KEYS.iter()
            .map(|k| format!("{k} {:.2}", truth.get(k)))
            .collect::<Vec<_>>()
            .join(", "),
        truth.space.delay,
        truth.space.delay_level,
        truth.space.delay_feedback
    );
    for (song, full, off, pre_limiter) in [
        ("ideal", path("full"), path("off"), &inst),
        ("mastered", mp3.clone(), path("off_m"), &loud_inst),
        ("mastered_wav", path("full_m"), path("off_m"), &loud_inst),
    ] {
        println!("{}", run(&home, &["reference", song, "--full", &full, "--inst", &off]).trim());
        let stored: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(home.join("songs").join(song).join("reference.json")).expect("ref"))
                .expect("json");
        let prof: Profile = serde_json::from_value(stored["profile"].clone()).expect("profile");
        let same = profile(
            &track(&wet, true),
            &track(pre_limiter, false),
            -120.0,
            None,
            Some(prof.spans.clone()),
        )
        .expect("same");
        println!("  error vs truth on the same phrases: {}", errors(&prof, &same));
        let tone: Vec<f64> = (0..24)
            .filter(|&b| T.centers[b] >= 300.0)
            .map(|b| (prof.tone[b] - same.tone[b]).powi(2))
            .collect();
        println!(
            "  tone error rms dB (>= 300 Hz): {:.2}",
            (tone.iter().sum::<f64>() / tone.len() as f64).sqrt()
        );
        println!(
            "  delay {:.2} s, echo {:.1} dB, feedback {:.1} dB",
            prof.space.delay, prof.space.delay_level, prof.space.delay_feedback
        );
    }
    for name in ["wet", "wet_plus3", "wet_ride", "dry"] {
        println!(
            "\n===== check ideal --vocal {name}\n{}",
            run(&home, &["check", "ideal", "--vocal", &path(name)])
        );
    }
    println!(
        "\n===== check mastered --vocal dry\n{}",
        run(&home, &["check", "mastered", "--vocal", &path("dry")])
    );
    println!("\nride phrase: {:.1}-{:.1} s +4 dB", ride_at[0], ride_at[1]);
}
