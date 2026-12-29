use super::{Path, Value, cli, fs};
use std::process::Output;

type Frame = [f32; 2];

// Stereo IEEE float WAV. Keep exact amplitudes and offsets independent of any encoder.
fn wav(samples: &[Frame]) -> Vec<u8> {
    let frames = samples.len() as u32;
    let bytes = frames * 8;
    let mut data = Vec::with_capacity(58 + bytes as usize);
    data.extend(b"RIFF");
    data.extend((50 + bytes).to_le_bytes());
    data.extend(b"WAVEfmt ");
    data.extend(18u32.to_le_bytes());
    data.extend(3u16.to_le_bytes());
    data.extend(2u16.to_le_bytes());
    data.extend(48000u32.to_le_bytes());
    data.extend(384000u32.to_le_bytes());
    data.extend(8u16.to_le_bytes());
    data.extend(32u16.to_le_bytes());
    data.extend(0u16.to_le_bytes());
    data.extend(b"fact");
    data.extend(4u32.to_le_bytes());
    data.extend(frames.to_le_bytes());
    data.extend(b"data");
    data.extend(bytes.to_le_bytes());
    data.extend(samples.iter().flatten().flat_map(|s| s.to_le_bytes()));
    data
}

fn verify(dir: &Path) -> Output {
    cli()
        .current_dir(dir)
        .args([
            "verify-render",
            "--mix",
            "mix.wav",
            "--vocal",
            "private lead.wav",
            "--backing",
            "bed.wav",
        ])
        .output()
        .unwrap()
}

fn check(dir: &Path, mix: &[Frame], expected: bool) {
    fs::write(dir.join("mix.wav"), wav(mix)).unwrap();
    let out = verify(dir);
    assert_eq!(out.status.success(), expected, "{out:?}");
    let report: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(report["passed"], expected, "{report}");
    assert!(!report.to_string().contains("private lead"));
}

#[test]
fn catches_gain_timing_channel_and_tail_errors() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let mut lead = vec![[0.; 2]; 96000];
    lead[123] = [0.25, -0.125];
    lead[95999] = [0., 0.001];
    let mut bed = vec![[0.; 2]; lead.len()];
    bed[123] = [0.125, 0.25];
    bed[800] = [-0.25, 0.125];
    fs::write(d.join("private lead.wav"), wav(&lead)).unwrap();
    fs::write(d.join("bed.wav"), wav(&bed)).unwrap();

    let mut mix = bed.clone();
    mix[123] = [0.375, 0.125];
    mix[95999] = lead[95999];
    check(d, &mix, true);
    for first in [[0.625, 0.], [0.125, 0.375]] {
        let mut faulty = mix.clone();
        faulty[123] = first;
        check(d, &faulty, false);
    }
    let mut late = mix.clone();
    late.swap(123, 124);
    check(d, &late, false);
    mix[95999][1] += 0.000005;
    check(d, &mix, true);
    mix[95999][1] += 0.00001;
    check(d, &mix, false);
}

#[test]
fn exact_sum_still_requires_signal_and_headroom() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let bed = [[0.5, -0.25]; 256];
    fs::write(d.join("bed.wav"), wav(&bed)).unwrap();
    fs::write(d.join("private lead.wav"), wav(&[[0.; 2]; 256])).unwrap();
    check(d, &bed, false);
    fs::write(d.join("private lead.wav"), wav(&bed)).unwrap();
    check(d, &[[1., -0.5]; 256], false);
}

#[test]
fn rejects_invalid_or_incompatible_prints() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let lead = [[0.125, 0.25]; 256];
    let path = d.join("private lead.wav");
    fs::write(&path, wav(&lead)).unwrap();
    fs::write(d.join("bed.wav"), wav(&lead)).unwrap();
    check(d, &[[0.25, 0.5]; 256], true);

    let mut pcm = wav(&lead);
    pcm[20] = 1;
    let mut wrong_rate = wav(&lead);
    wrong_rate[24..28].copy_from_slice(&44100u32.to_le_bytes());
    wrong_rate[28..32].copy_from_slice(&352800u32.to_le_bytes());
    let mut truncated = wav(&lead);
    truncated.pop();
    let mut invalid = lead;
    invalid[255][0] = f32::NAN;
    for bad in [pcm, wrong_rate, truncated, wav(&lead[..255]), wav(&invalid)] {
        fs::write(&path, bad).unwrap();
        assert!(!verify(d).status.success());
    }
}
