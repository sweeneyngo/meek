use super::{args, cli, fixture};
use serde_json::{Value, json};
use std::{fs, path::Path, process::Command};

fn prepare(dir: &Path) -> Command {
    let mut command = cli();
    command
        .current_dir(dir)
        .env("MEEK_HOME", dir.join("unused"))
        .args(["prepare", "--vocal", "聲 音.wav", "--inst", "bed.flac"]);
    command
}

fn inspect(dir: &Path, flags: &[&str]) -> Value {
    let out = prepare(dir).args(["--inspect", "--json"]).args(flags).output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let body: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(body["ok"], true);
    assert_eq!(body["status"], "planned");
    assert!(body["entry"].is_null() && body["run"].is_null());
    for key in ["foundation", "space"] {
        assert!(body[key]["entry"].is_null());
    }
    assert!(!dir.join("unused").exists());
    assert_eq!(fs::read_dir(dir).unwrap().count(), 2);
    body
}

#[test]
fn inspection_matches_export_decisions_without_writing_a_bundle() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(
        d,
        "聲 音.wav",
        r"aevalsrc=if(between(mod(t\,1)\,0.45\,0.55)\,0.1*sin(2*PI*7000*t)\,(0.05+0.08*gt(mod(t\,2)\,1))*sin(2*PI*350*t)):s=48000:d=6",
    );
    fixture(d, "bed.flac", "aevalsrc=0.09*sin(2*PI*380*t):s=48000:d=6");
    let inputs = ["聲 音.wav", "bed.flac"].map(|name| (name, fs::read(d.join(name)).unwrap()));
    let flags = ["--space", "--responsive", "--bpm", "140"];
    let planned = inspect(d, &flags);
    assert!(!planned["foundation"]["stages"].as_array().unwrap().is_empty());
    assert!(!planned["space"]["returns"].as_array().unwrap().is_empty());

    let readable = prepare(d).args(["--inspect", "--details"]).args(flags).output().unwrap();
    assert!(readable.status.success(), "{readable:?}");
    let text = String::from_utf8(readable.stdout).unwrap();
    assert!(!text.trim().is_empty());
    for absent in ["Open Meek.lua", "Open Foundation.lua", "Open Space.lua", "report.json"] {
        assert!(!text.contains(absent), "{text}");
    }
    assert_eq!(fs::read_dir(d).unwrap().count(), 2);
    for (name, bytes) in inputs {
        assert_eq!(fs::read(d.join(name)).unwrap(), bytes);
    }

    let exported = args(d).arg("session").args(flags).output().unwrap();
    assert!(exported.status.success(), "{exported:?}");
    let saved: Value = serde_json::from_slice(&fs::read(d.join("session/report.json")).unwrap()).unwrap();
    assert!(saved["run"].is_string() && saved["entry"].is_string());
    for key in ["plan", "placement", "observations", "sections", "unsupported"] {
        assert_eq!(planned.get(key).unwrap(), &saved[key], "{key}");
    }
    for (key, field) in [("foundation", "stages"), ("space", "returns")] {
        assert_eq!(planned[key][field], saved[key][field]);
        assert_eq!(planned[key]["evidence"], saved[key]["evidence"]);
    }
}

#[test]
fn inspection_distinguishes_silence_from_bad_media() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "anullsrc=r=48000:cl=mono:d=5");
    fixture(d, "bed.flac", "aevalsrc=0.09*sin(2*PI*380*t):s=48000:d=5");
    let silent = inspect(d, &["--space"]);
    assert_eq!(silent["plan"]["rides"], json!([]));
    assert!(!silent["plan"]["reasons"].as_array().unwrap().is_empty());
    assert_eq!(silent["foundation"]["stages"], json!([]));
    assert_eq!(silent["space"]["returns"], json!([]));

    fs::write(d.join("bed.flac"), b"bad audio").unwrap();
    let out = prepare(d).args(["--inspect", "--json"]).output().unwrap();
    assert!(!out.status.success());
    let error: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(error["ok"], false);
    assert!(!error["error"].as_str().unwrap().is_empty());
    assert!(error["plan"].is_null() && error["run"].is_null() && error["entry"].is_null());
    assert!(!d.join("unused").exists());
    assert_eq!(fs::read_dir(d).unwrap().count(), 2);
}

#[test]
fn inspection_and_output_are_mutually_exclusive() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    for flags in [
        &[][..],
        &["--inspect", "--out", "session"],
        &["--inspect", "--space", "--neutral"],
        &["--inspect", "--light", "--bpm", "140"],
        &["--inspect", "--light", "--space"],
        &["--inspect", "--space", "--bpm", "0"],
    ] {
        let out = prepare(d).args(flags).output().unwrap();
        assert_eq!(out.status.code(), Some(2), "{flags:?} {out:?}");
    }
    assert_eq!(fs::read_dir(d).unwrap().count(), 0);
}

#[test]
fn echo_check_distinguishes_nearby_activity_from_matching_frames() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // Nine bursts, shifted by 1 ms. At 117 BPM the 256.4 ms tap is shorter
    // than all eight gaps (five 260 ms, one 270 ms, two 320 ms).
    fixture(
        d,
        "聲 音.wav",
        r"aevalsrc=0.04*sin(2*PI*1000*t)*gte(n\,48)*lt(mod(n-48\,33600)\,if(lt(n\,168000)\,21120\,if(lt(n\,201600)\,20640\,18240))):s=48000:d=6.3",
    );
    fixture(d, "bed.flac", "aevalsrc=0.04*sin(2*PI*800*t):s=48000:d=6.3");
    let text = |bpm: &str| {
        let out = prepare(d)
            .args(["--inspect", "--details", "--space", "--responsive", "--bpm", bpm])
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    };
    let edge = text("117");
    assert!(
        edge.contains("both 80 ms windows (entry and one tap earlier) at 6 of 8 phrase starts"),
        "{edge}"
    );
    assert!(
        edge.contains("Shared active 10 ms frames at 5 of 8 starts. Consecutive matches at 0."),
        "{edge}"
    );
    assert!(
        edge.contains("Echo omitted. The 75% cutoff counts activity anywhere in both windows."),
        "{edge}"
    );
    assert!(!edge.contains("Estimated echo overlap"));
    assert!(edge.contains("One fewer overlap would allow Echo"), "{edge}");
    let nearby = text("118");
    assert!(nearby.contains("at 5 of 8 phrase starts") && nearby.contains("Timing estimate") && !nearby.contains("Echo omitted"));
    assert!(nearby.contains("One more overlap would omit Echo"), "{nearby}");
    for report in [&edge, &nearby] {
        assert!(report.contains("10 ms grid") && report.contains("mask the first word"), "{report}");
    }
    for (bpm, count) in [("90", 8), ("140", 0)] {
        let stable = text(bpm);
        assert!(stable.contains(&format!("at {count} of 8 phrase starts")), "{stable}");
        assert!(!stable.contains("Timing estimate"), "{stable}");
        assert!(!stable.contains("10 ms grid"), "{stable}");
        assert_eq!(stable.contains("Echo omitted"), count == 8);
    }
}

#[test]
fn return_checks_are_adaptive_and_match_the_export() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(
        d,
        "聲 音.wav",
        r"aevalsrc=0.04*sin(2*PI*1000*t)*between(mod(t\,1)\,0.1\,if(lt(t\,1)\,0.89\,0.55)):s=48000:d=8",
    );
    fixture(d, "bed.flac", "aevalsrc=0.04*sin(2*PI*800*t):s=48000:d=8");
    let flags = ["--space", "--bpm", "120"];
    let report = inspect(d, &flags);
    let e = &report["space"]["evidence"];
    let text_for = |opts: &[&str]| {
        let out = prepare(d).args(["--inspect", "--details"]).args(opts).output().unwrap();
        assert!(out.status.success());
        String::from_utf8(out.stdout).unwrap()
    };
    let text = text_for(&flags);
    for (field, label) in [("room_gap", "Vocal Room | Play"), ("echo_entry", "Vocal Echo | Play")] {
        let cue = &e[field];
        assert!(cue.is_object(), "{report}");
        let time = |k: &str| cue[k].as_f64().unwrap() / 48000.;
        let range = format!("{:.3}-{:.3} s", time("start"), time("end"));
        assert!(text.lines().any(|line| line.contains(label) && line.contains(&range)), "{text}");
        assert!(time("source_start") < time("start") && time("end") <= 8.);
    }
    let fixed = text_for(&["--space", "--fixed-space"]);
    assert!(!fixed.contains("Vocal Room | Play") && !fixed.contains("Vocal Echo | Play"));
    let crowded = text_for(&["--space", "--bpm", "40"]);
    assert!(crowded.contains("Echo omitted") && !crowded.contains("Vocal Echo | Play"));
    let out = args(d).arg("session").args(flags).output().unwrap();
    assert!(out.status.success());
    let saved: Value = serde_json::from_slice(&fs::read(d.join("session/report.json")).unwrap()).unwrap();
    assert_eq!(saved["space"]["evidence"], *e);
}
