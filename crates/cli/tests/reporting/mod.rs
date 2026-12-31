use super::{args, cli, fixture};
use serde_json::{Value, json};
use std::{fs, path::Path};

fn report(dir: &Path, destination: &str, flags: &[&str], ok: bool) -> Value {
    let out = args(dir).arg(destination).args(flags).output().unwrap();
    assert_eq!(out.status.success(), ok, "{out:?}");
    // Parse the entire redirected stream, including the runtime failure path.
    let body: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(body["ok"], ok);
    if ok {
        let bundle = dir.join(destination);
        let stored: Value = serde_json::from_slice(&fs::read(bundle.join("report.json")).unwrap()).unwrap();
        assert_eq!(body, stored);
        assert_eq!(body["entry"], "Open Meek.lua");
        assert!(bundle.join("Open Meek.lua").is_file());
        assert!(!bundle.join("Meek.rpp").exists());
        assert_eq!(body["unsupported"], json!(["FX", "mastering"]));
        assert!(body.get("error").is_none());
    } else {
        assert!(!body["error"].as_str().unwrap().trim().is_empty());
        for key in ["entry", "run", "plan"] {
            assert!(body.get(key).is_none());
        }
    }
    body
}

fn readable(dir: &Path) -> String {
    let out = cli()
        .current_dir(dir)
        .env("MEEK_HOME", dir.join("unused"))
        .args([
            "prepare",
            "--details",
            "--vocal",
            "聲 音.wav",
            "--inst",
            "bed.flac",
            "--light",
            "--out",
            "readable",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("No FX or mastering"));
    assert!(text.contains("In a new blank REAPER project run") && text.contains("Open Meek.lua"));
    assert!(!text.contains("Meek.rpp"));
    text
}

#[test]
fn post_mix_review_uses_the_number_shown_inside_the_written_bundle() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "aevalsrc=0.04*sin(2*PI*300*t):s=48000:d=2");
    fixture(d, "bed.flac", "aevalsrc=0.1*sin(2*PI*400*t):s=48000:d=2");
    let prepare = |flags: &[&str]| {
        let out = cli()
            .current_dir(d)
            .args(["prepare", "--details", "--vocal", "聲 音.wav", "--inst", "bed.flac"])
            .args(flags)
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    };
    for text in [prepare(&["--inspect"]), prepare(&["--neutral", "--out", "neutral"])] {
        assert!(!text.contains("Snapshot.lua") && !text.contains("meek retained"));
    }
    let name = "mix & edits";
    let text = prepare(&["--out", name]);
    let initial = prepare(&["--capture-import", "--out", "capture & edits"]);
    assert!(initial.contains("attempts an initial snapshot after saving"));
    assert!(!initial.contains("also capture the untouched import"));
    assert!(!text.contains("attempts an initial snapshot"));
    let bundle = d.join(name);
    assert!(bundle.join("Snapshot.lua").is_file());
    assert!(text.contains("save your edited copy, stop playback and run Snapshot.lua"));
    assert!(text.contains("inside the output folder") && text.contains("Replace N"));
    let command = text.lines().find(|line| line.starts_with("meek retained")).unwrap();
    assert_eq!(command, "meek retained --bundle . --snapshot snapshot-N.json --text");

    let report: Value = serde_json::from_slice(&fs::read(bundle.join("report.json")).unwrap()).unwrap();
    let snapshot = json!({"schema":1,"run":report["run"],"vocal":{"db":-1,"static_fader":true},
        "instrumental":{"db":-2,"static_fader":true}});
    fs::write(bundle.join("snapshot-17.json"), snapshot.to_string()).unwrap();
    let example = command.replace('N', "17");
    let review = cli()
        .current_dir(&bundle)
        .args(example.split_whitespace().skip(1))
        .output()
        .unwrap();
    assert!(review.status.success(), "{review:?}");
    let summary = String::from_utf8(review.stdout).unwrap();
    assert!(summary.contains("AA edit review | plan vs snapshot") && summary.contains("snapshot +1.00 dB"));
}

#[test]
fn capture_import_requires_a_written_non_neutral_bundle() {
    let tmp = tempfile::tempdir().unwrap();
    for flags in [&["--inspect"][..], &["--neutral", "--out", "neutral"][..]] {
        let out = cli()
            .current_dir(tmp.path())
            .args([
                "prepare",
                "--details",
                "--vocal",
                "voice.wav",
                "--inst",
                "bed.wav",
                "--capture-import",
            ])
            .args(flags)
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(2));
        assert!(String::from_utf8_lossy(&out.stderr).contains("--capture-import"));
    }
    assert!(!tmp.path().join("neutral").exists());
}

#[test]
fn neutral_and_warning_only_exports_are_valid_even_at_unity() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", r"aevalsrc=if(lt(t\,2)\,0.04\,0.08)*sin(2*PI*1000*t):s=48000:d=6");
    fixture(d, "bed.flac", r"aevalsrc=0.08*sin(2*PI*if(lt(t\,4)\,1020\,500)*t):s=48000:d=6");

    let clean = report(d, "clean", &["--neutral"], true);
    assert_eq!(clean["plan"]["neutral"], true);
    assert_eq!(clean["placement"], json!([]));
    assert_eq!(clean["observations"], json!([]));
    assert!(clean["plan"]["reasons"][0].as_str().unwrap().contains("Neutral requested"));

    let warning = report(d, "warnings", &["--light"], true);
    assert_eq!(warning["plan"]["neutral"], false);
    for (body, vocal) in [(&clean, 0.), (&warning, -1.5)] {
        assert_eq!(body["plan"]["vocal_db"], vocal);
        assert_eq!(body["plan"]["instrumental_db"], 0.);
        assert_eq!(body["plan"]["rides"], json!([]));
    }
    let notes = warning["placement"].as_array().unwrap();
    assert_eq!(notes.len(), 2);
    for (i, kind) in ["low_vocal", "possible_masking"].iter().enumerate() {
        assert_eq!(notes[i]["kind"], *kind);
        assert_eq!(notes[i]["start"], i * 96000);
        assert_eq!(notes[i]["end"], (i + 1) * 96000);
        assert!(!notes[i]["cue"].as_str().unwrap().is_empty());
    }
    let text = readable(d);
    assert!(text.contains("0 pre-FX rides"));
    assert!(text.contains("Low vocal") && text.contains("Possible masking"));
    for reason in warning["plan"]["reasons"].as_array().unwrap() {
        assert!(text.contains(reason.as_str().unwrap()));
    }
    assert!(text.contains("No relative trim") && text.contains("No confident isolated jump"));
}

#[test]
fn ride_times_and_faders_agree_across_reports() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(
        d,
        "聲 音.wav",
        r"aevalsrc=0.08*sin(2*PI*250*t)*gt(t\,0.4)*(1+2*between(t\,1.2\,1.4)):s=48000:d=3",
    );
    fixture(d, "bed.flac", "aevalsrc=0.1*sin(2*PI*500*t)|0.08*sin(2*PI*700*t):s=48000:d=4");
    let body = report(d, "jump", &["--light"], true);
    let p = &body["plan"];
    assert_eq!(p["clock"], 48000);
    assert_eq!(p["rides"], json!([{"start":57600,"end":67680,"gain_db":-3.0}]));
    assert!(p["vocal_db"].as_f64().unwrap() > -0.5);
    let text = readable(d);
    assert!(text.contains(&format!(
        "Vocal {} dB | Instrumental {} dB | 1 pre-FX ride",
        p["vocal_db"], p["instrumental_db"]
    )));
    assert!(text.contains("1.200-1.410 s: -3"));
}

#[test]
fn failed_export_has_one_error_object_and_no_new_bundle() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fs::write(d.join("occupied"), b"existing").unwrap();
    let occupied = report(d, "occupied", &[], false);
    assert!(occupied["error"].as_str().unwrap().contains("output folder"));
    assert_eq!(fs::read(d.join("occupied")).unwrap(), b"existing");
    // Fail after staging the vocal. No success report or temporary bundle may survive.
    fixture(d, "聲 音.wav", "aevalsrc=0.1*sin(2*PI*250*t):s=48000:d=1");
    fs::write(d.join("bed.flac"), b"invalid audio").unwrap();
    let broken = report(d, "broken", &[], false);
    assert!(broken["error"].as_str().unwrap().contains("instrumental"));
    assert!(!d.join("broken").exists());
    assert!(
        fs::read_dir(d)
            .unwrap()
            .all(|f| !f.unwrap().file_name().to_string_lossy().starts_with(".meek-"))
    );
}
