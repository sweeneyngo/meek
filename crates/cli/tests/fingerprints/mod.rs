use super::{args, cli, fixture};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

fn fingerprint(path: &Path) -> String {
    format!("{:x}", Sha256::digest(fs::read(path).unwrap()))
}

fn prepare(dir: &Path, name: &str, options: &[&str]) -> Value {
    let out = args(dir).arg(name).args(options).output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let report: Value = serde_json::from_slice(&out.stdout).unwrap();
    let bundle = dir.join(name);
    let manifest: Value = serde_json::from_slice(&fs::read(bundle.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["schema"], 1);
    assert_eq!(manifest["version"], env!("CARGO_PKG_VERSION"));
    assert!(manifest["run"].is_string());
    assert_eq!(manifest["run"], report["run"]);
    assert_eq!(manifest["plan_sha256"], fingerprint(&bundle.join("plan.json")));
    let settings = manifest["settings_sha256"].as_str().unwrap();
    assert_eq!(settings.len(), 64);
    assert!(settings.bytes().all(|c| c.is_ascii_hexdigit()));
    for (role, source) in [("vocal", "聲 音.wav"), ("instrumental", "bed.flac")] {
        let media = bundle.join(manifest[role]["file"].as_str().unwrap());
        assert_eq!(manifest[role]["sha256"], fingerprint(&dir.join(source)));
        assert_eq!(manifest[role]["sha256"], fingerprint(&media));
    }
    manifest
}

#[test]
fn distinct_runs_identify_media_independently_of_gain_plan() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "aevalsrc=0.08*sin(2*PI*250*t):s=48000:d=2");
    fixture(d, "bed.flac", "aevalsrc=0.1*sin(2*PI*500*t):s=48000:d=2");
    let first = prepare(d, "first", &[]);
    let repeat = prepare(d, "repeat", &[]);
    assert_ne!(first["run"], repeat["run"]);
    for key in ["plan_sha256", "settings_sha256", "vocal", "instrumental"] {
        assert_eq!(first[key], repeat[key]);
    }
    let neutral = prepare(d, "neutral", &["--neutral"]);
    assert_eq!(first["vocal"], neutral["vocal"]);
    assert_eq!(first["instrumental"], neutral["instrumental"]);
    assert_ne!(first["plan_sha256"], neutral["plan_sha256"]);

    // Same duration and channel layout. Change one signal without renaming the input.
    fixture(d, "replacement.wav", "aevalsrc=0.08*sin(2*PI*750*t):s=48000:d=2");
    fs::copy(d.join("replacement.wav"), d.join("聲 音.wav")).unwrap();
    let changed = prepare(d, "changed", &["--neutral"]);
    assert_ne!(neutral["vocal"]["sha256"], changed["vocal"]["sha256"]);
    assert_eq!(neutral["instrumental"], changed["instrumental"]);
    assert_eq!(first["vocal"]["sha256"], fingerprint(&d.join("first/vocal.wav")));

    fixture(d, "replacement.flac", "aevalsrc=0.1*sin(2*PI*700*t):s=48000:d=2");
    fs::copy(d.join("replacement.flac"), d.join("bed.flac")).unwrap();
    let backing = prepare(d, "changed backing", &["--neutral"]);
    assert_ne!(changed["instrumental"]["sha256"], backing["instrumental"]["sha256"]);
    assert_eq!(changed["vocal"], backing["vocal"]);
    assert_eq!(changed["instrumental"]["sha256"], fingerprint(&d.join("changed/instrumental.flac")));
    assert!(!d.join("unused").exists());
}

#[test]
fn settings_capture_requested_effects_and_tempo_even_when_the_gain_plan_is_identical() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "aevalsrc=0.08*sin(2*PI*250*t):s=48000:d=2");
    fixture(d, "bed.flac", "aevalsrc=0.1*sin(2*PI*500*t):s=48000:d=2");
    let foundation = prepare(d, "foundation", &["--foundation"]);
    let space = prepare(d, "space", &["--space"]);
    let slow = prepare(d, "slow", &["--space", "--bpm", "100"]);
    let fast = prepare(d, "fast", &["--space", "--bpm", "140"]);
    let repeat = prepare(d, "repeat", &["--bpm", "140", "--space"]);
    for run in [&foundation, &space, &slow, &repeat] {
        assert_eq!(run["plan_sha256"], fast["plan_sha256"]);
    }
    assert_ne!(foundation["settings_sha256"], space["settings_sha256"]);
    assert_ne!(slow["settings_sha256"], fast["settings_sha256"]);
    assert_eq!(fast["settings_sha256"], repeat["settings_sha256"]);
}

#[test]
fn moved_bundle_rejects_incomplete_mismatched_and_future_records() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "aevalsrc=0.08*sin(2*PI*250*t):s=48000:d=2");
    fixture(d, "bed.flac", "aevalsrc=0.1*sin(2*PI*500*t):s=48000:d=2");
    let mut manifest = prepare(d, "take", &[]);
    let destination = tempfile::tempdir().unwrap();
    let moved = destination.path().join("moved take");
    fs::rename(d.join("take"), &moved).unwrap();
    let manifest_path = moved.join("manifest.json");
    let plan_path = moved.join("plan.json");
    let snapshot_path = moved.join("snap.json");
    let mut plan: Value = serde_json::from_slice(&fs::read(&plan_path).unwrap()).unwrap();
    let mut snap = json!({"schema":1,"run":manifest["run"],"vocal":{"db":plan["vocal_db"]}});
    fs::write(&snapshot_path, snap.to_string()).unwrap();
    let compare = |expected: bool| {
        let out = cli()
            .current_dir(destination.path())
            .env("MEEK_HOME", d.join("unused"))
            .args(["retained", "--bundle", "moved take", "--snapshot", "moved take/snap.json"])
            .output()
            .unwrap();
        assert_eq!(out.status.success(), expected, "{out:?}");
        if expected {
            let result: Value = serde_json::from_slice(&out.stdout).unwrap();
            assert_eq!(result["vocal"], "kept");
        }
    };
    compare(true);
    let vocal = moved.join("vocal.wav");
    let backing = moved.join("instrumental.flac");
    let outside = destination.path().join("vocal.wav");
    fs::rename(&vocal, &outside).unwrap();
    compare(false);
    fs::rename(&backing, &vocal).unwrap();
    fs::copy(&outside, &backing).unwrap();
    compare(false);
    fs::remove_file(&backing).unwrap();
    fs::rename(&vocal, &backing).unwrap();
    fs::copy(&outside, &vocal).unwrap();
    compare(true);
    fs::copy(&vocal, &backing).unwrap();
    compare(false);
    fs::copy(d.join("bed.flac"), &backing).unwrap();
    compare(true);

    // The outside file has exactly the expected digest. Its location must still be rejected.
    for name in ["../vocal.wav", outside.to_str().unwrap()] {
        manifest["vocal"]["file"] = json!(name);
        fs::write(&manifest_path, manifest.to_string()).unwrap();
        compare(false);
    }
    manifest["vocal"]["file"] = json!("vocal.wav");
    fs::write(&manifest_path, manifest.to_string()).unwrap();
    compare(true);
    snap["schema"] = json!(999);
    fs::write(&snapshot_path, snap.to_string()).unwrap();
    compare(false);
    snap["schema"] = json!(1);
    fs::write(&snapshot_path, snap.to_string()).unwrap();

    fs::write(&manifest_path, b"{").unwrap();
    compare(false);
    manifest["schema"] = json!(999);
    fs::write(&manifest_path, manifest.to_string()).unwrap();
    compare(false);
    manifest["schema"] = json!(1);
    fs::write(&manifest_path, manifest.to_string()).unwrap();
    compare(true);

    // A parseable plan with a stale fingerprint must fail even if only whitespace changed.
    let mut bytes = fs::read(&plan_path).unwrap();
    bytes.push(b' ');
    fs::write(&plan_path, bytes).unwrap();
    compare(false);
    plan["schema"] = json!(999);
    fs::write(&plan_path, plan.to_string()).unwrap();
    manifest["plan_sha256"] = json!(fingerprint(&plan_path));
    fs::write(&manifest_path, manifest.to_string()).unwrap();
    compare(false);
    assert!(!d.join("unused").exists());
}
