//! For the tests on real recordings: reading and writing sound, and the chain that makes an "original" out of a dry voice.
#![allow(dead_code)]

#[path = "../../../core/tests/common/mod.rs"]
pub mod common;

use std::path::Path;
use std::process::{Command, Stdio};

use common::{compress, delay, eq, mix, reverb};
use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR};
use meek_core::stats::{db, percentile};

pub fn ffmpeg(args: &[&str], input: Option<Vec<u8>>) -> Vec<u8> {
    use std::io::Write;
    let mut child = Command::new("ffmpeg")
        .args(["-v", "error"])
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("ffmpeg");
    let mut stdin = child.stdin.take().expect("stdin");
    std::thread::spawn(move || stdin.write_all(&input.unwrap_or_default()));
    let out = child.wait_with_output().expect("ffmpeg output");
    assert!(out.status.success(), "ffmpeg {args:?} failed");
    out.stdout
}

pub fn load(path: &Path) -> Audio {
    decode(&path.to_string_lossy(), None)
}

/// A file, or `-` for one that is handed over.
pub fn decode(from: &str, input: Option<Vec<u8>>) -> Audio {
    let raw = ffmpeg(&["-i", from, "-ac", "2", "-ar", "48000", "-f", "f32le", "-"], input);
    let channel = |c: usize| {
        raw.chunks_exact(8)
            .map(|f| f32::from_le_bytes([f[4 * c], f[4 * c + 1], f[4 * c + 2], f[4 * c + 3]]))
            .collect()
    };
    Audio([channel(0), channel(1)])
}

/// `how` is what ffmpeg needs to know about the file: its codec, and its sample rate if that isn't 48 kHz.
pub fn save(path: &Path, x: &Audio, how: &[&str]) {
    let bytes = x.0[0]
        .iter()
        .zip(&x.0[1])
        .flat_map(|(a, b)| [a.to_le_bytes(), b.to_le_bytes()])
        .flatten()
        .collect();
    let path = path.to_string_lossy();
    let from = ["-y", "-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "-"];
    ffmpeg(&[&from, how, &[&*path]].concat(), Some(bytes));
}

/// What a limiter turns the sound down by so that it stays under the ceiling, at the start of every millisecond. The gain is
/// down 1 ms before a peak, after 4 ms on the way, and comes back over 50 ms. If it jumped, meek would hear that in the rests.
pub fn limiter(x: &Audio, ceiling_db: f64) -> Vec<f64> {
    let blk = SR / 1000;
    let n = x.len() / blk + 1;
    let peak: Vec<f64> = (0..n)
        .map(|j| {
            (j * blk..((j + 1) * blk).min(x.len()))
                .map(|s| f64::from(x.0[0][s].abs().max(x.0[1][s].abs())))
                .fold(0.0, f64::max)
        })
        .collect();
    let kr = (-1.0f64 / 50.0).exp();
    let mut g = 1.0;
    let held: Vec<f64> = (0..=n)
        .map(|j| {
            let near = peak[j.saturating_sub(1)..(j + 4).min(n)].iter().copied().fold(1e-9, f64::max);
            let t = (10f64.powf(ceiling_db / 20.0) / near).min(1.0);
            g = if t < g { t } else { kr * g + (1.0 - kr) * t };
            g
        })
        .collect();
    let mean = |last: &[f64]| last.iter().sum::<f64>() / last.len() as f64;
    (0..=n).map(|j| mean(&held[j.saturating_sub(3)..=j])).collect()
}

/// The sound with a gain for the start of every millisecond, in a straight line from one to the next.
pub fn ride(x: &Audio, gains: &[f64]) -> Audio {
    let blk = SR / 1000;
    let gain = |s: usize| {
        let (from, to) = (gains[s / blk], gains[s / blk + 1]);
        from + (to - from) * (s % blk) as f64 / blk as f64
    };
    Audio(
        x.0.clone()
            .map(|ch| ch.iter().enumerate().map(|(s, v)| v * gain(s) as f32).collect()),
    )
}

pub fn limit(x: &Audio, ceiling_db: f64) -> Audio {
    ride(x, &limiter(x, ceiling_db))
}

/// EQ, then a 4:1 compressor.
pub fn strip(v: &Audio) -> Audio {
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
    compress(&eq(v, &bands), level - 12.0, 4.0)
}

/// A reverb at -12 dB with its highs 4 dB down, and beside it maybe a delay: its time in seconds, its first repeat in dB,
/// and what each one after that loses.
pub fn sends(dry: &Audio, decay: f64, echo: Option<[f64; 3]>) -> Audio {
    let wet = reverb(dry, decay, -12.0, 1, -4.0);
    let Some([seconds, level, feedback]) = echo else {
        return wet;
    };
    let delayed = delay(dry, seconds, level, feedback);
    let echoes = Audio(std::array::from_fn(|c| {
        delayed.0[c].iter().zip(&dry.0[c]).map(|(a, b)| a - b).collect()
    }));
    mix(&wet, &echoes)
}

pub fn run(home: &Path, args: &[&str]) -> String {
    let out = Command::new(env!("CARGO_BIN_EXE_meek"))
        .env("MEEK_HOME", home)
        .args(args)
        .output()
        .expect("meek");
    assert!(out.status.success(), "meek {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).into_owned()
}
