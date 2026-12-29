use super::{args, fixture};
use serde_json::Value;
use std::{fs, path::Path, process::Command};

fn refusal(dir: &Path, cmd: &mut Command, role: &str) -> String {
    let out = cmd.arg("failed").output().unwrap();
    assert!(!out.status.success(), "{out:?}");
    let report: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(report["ok"], false);
    let error = report["error"].as_str().unwrap();
    assert!(error.contains(role), "{error}");
    assert!(!dir.join("failed").exists());
    assert!(
        fs::read_dir(dir)
            .unwrap()
            .all(|f| !f.unwrap().file_name().to_string_lossy().starts_with(".meek-"))
    );
    error.into()
}

#[test]
fn preserve_native_formats_and_reject_duplicate_aliases() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "aevalsrc=0.07*sin(2*PI*300*t):s=44100:d=1");
    fixture(d, "bed.flac", "aevalsrc=0.1*sin(2*PI*450*t)|0.05*sin(2*PI*900*t):s=96000:d=2");
    let out = args(d).arg("音 楽").output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let r: Value = serde_json::from_slice(&out.stdout).unwrap();
    for (role, channels, rate, frames) in [("vocal", 1, 44100, 44100), ("instrumental", 2, 96000, 192000)] {
        let source = &r["plan"][role];
        assert_eq!(source["rate"], rate);
        assert_eq!(source["channels"], channels);
        assert_eq!(source["frames"], frames);
    }
    let voice = d.join("聲 音.wav");
    let bed = d.join("bed.flac");
    assert_eq!(fs::read(&voice).unwrap(), fs::read(d.join("音 楽/vocal.wav")).unwrap());
    assert_eq!(fs::read(&bed).unwrap(), fs::read(d.join("音 楽/instrumental.flac")).unwrap());
    fs::remove_file(&bed).unwrap();
    fs::hard_link(&voice, &bed).unwrap();
    refusal(d, &mut args(d), "identical");
    #[cfg(unix)]
    {
        fs::remove_file(&bed).unwrap();
        std::os::unix::fs::symlink(&voice, &bed).unwrap();
        refusal(d, &mut args(d), "identical");
        fs::remove_file(&bed).unwrap();
        std::os::unix::fs::symlink(d.join("missing"), &bed).unwrap();
        refusal(d, &mut args(d), "instrumental");
    }
}

#[test]
fn declared_flac_duration_cannot_hide_excess_samples() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "aevalsrc=0.1*sin(2*PI*250*t):s=48000:d=1");
    fixture(d, "bed.flac", "aevalsrc=0.1*sin(2*PI*500*t):s=48000:d=2");
    let bed = d.join("bed.flac");
    let mut bytes = fs::read(&bed).unwrap();
    // STREAMINFO ends its packed format field with the 36-bit total sample count.
    assert_eq!(&bytes[..4], b"fLaC");
    assert_eq!(bytes[4] & 0x7f, 0);
    assert_eq!(&bytes[22..26], &96000_u32.to_be_bytes());
    bytes[22..26].copy_from_slice(&48000_u32.to_be_bytes());
    fs::write(&bed, bytes).unwrap();
    refusal(d, &mut args(d), "instrumental");
}

#[test]
fn empty_truncated_and_multichannel_inputs_identify_the_role() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let voice = d.join("聲 音.wav");
    fs::write(&voice, []).unwrap();
    refusal(d, &mut args(d), "vocal");
    fixture(d, "source.wav", "aevalsrc=0.1*sin(2*PI*1000*t):s=48000:d=1");
    let mut bytes = fs::read(d.join("source.wav")).unwrap();
    bytes.truncate(bytes.len() - 960);
    fs::write(&voice, &bytes).unwrap();
    let error = refusal(d, &mut args(d), "vocal");
    assert!(error.contains("truncated WAV"), "{error}");
    fs::copy(d.join("source.wav"), &voice).unwrap();
    fixture(d, "bed.flac", "anullsrc=r=48000:cl=5.1:d=1");
    refusal(d, &mut args(d), "instrumental");
    fs::write(d.join("bed.flac"), b"fLaCinvalid metadata").unwrap();
    refusal(d, &mut args(d), "instrumental");
}

#[cfg(unix)]
#[test]
fn missing_decoder_does_not_publish_a_partial_session() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "aevalsrc=0.1*sin(2*PI*250*t):s=48000:d=1");
    let bin = d.join("tools");
    fs::create_dir(&bin).unwrap();
    let mut cmd = args(d);
    cmd.env("PATH", &bin);
    assert!(refusal(d, &mut cmd, "vocal").contains("ffprobe unavailable"));
    let probe = std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|dir| dir.join("ffprobe"))
        .find(|p| p.is_file())
        .unwrap();
    std::os::unix::fs::symlink(probe.canonicalize().unwrap(), bin.join("ffprobe")).unwrap();
    let error = refusal(d, args(d).env("PATH", &bin), "vocal");
    assert!(error.contains("ffmpeg unavailable"), "{error}");
}
