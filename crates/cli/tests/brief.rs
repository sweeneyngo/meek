//! The short report leads with places to check. `--details` and JSON keep the rest.
use serde_json::Value;
use std::{path::Path, process::Command};

fn sound(dir: &Path, name: &str, filter: &str) {
    let made = Command::new("ffmpeg")
        .current_dir(dir)
        .args(["-v", "error", "-filter_complex", filter, "-c:a", "pcm_f32le", name])
        .status();
    assert!(made.unwrap().success());
}

fn prepare(dir: &Path, args: &[&str]) -> String {
    let out = Command::new(env!("CARGO_BIN_EXE_meek"))
        .current_dir(dir)
        .env("MEEK_HOME", dir.join("home"))
        .args(["prepare", "--vocal", "lead take.wav", "--inst", "bed.wav"])
        .args(args)
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    String::from_utf8(out.stdout).unwrap()
}

fn songs(dir: &Path) {
    // Three passages. The middle one is far too quiet to lift.
    sound(
        dir,
        "lead take.wav",
        r"aevalsrc='0.1*if(between(t,30,60),0.03,1)*pow(0.5+0.5*sin(2*PI*3.1*t),2)*lt(mod(t,4),3.4)*(sin(2*PI*300*t)+0.6*sin(2*PI*900*t)+0.4*sin(2*PI*2100*t))':s=48000:d=90",
    );
    sound(dir, "bed.wav", "anoisesrc=r=48000:d=90:a=0.03:seed=7");
}

#[test]
fn the_short_report_names_the_buried_passage_and_points_to_the_rest() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    songs(d);
    let text = prepare(d, &["--inspect"]);
    let lines: Vec<_> = text.lines().collect();
    assert_eq!(lines[0], "AA mix plan for lead take");
    assert_eq!(lines[2], "Worth checking");
    assert!(lines[3].starts_with("  1. 0:30-1:00   Words may be hard to hear."), "{text}");
    assert!(text.contains("What AA did") && text.contains("AA is unsure about"));
    assert!(text.contains("Nothing was written.") && text.contains("--details"));
    assert!(lines.len() < 35 && lines.iter().all(|l| l.chars().count() <= 78), "{text}");
    assert!(!text.contains("null"));
    assert!(
        text.contains("against records (predicted)") && text.contains("  Not checked   Timing, tuning"),
        "{text}"
    );

    let full = prepare(d, &["--inspect", "--details"]);
    assert!(full.starts_with("Planned only.") && full.contains("Insert 1 |"));
    // The way it prints cannot change what it plans.
    let report = prepare(d, &["--inspect", "--json"]);
    assert_eq!(report, prepare(d, &["--inspect", "--json", "--details"]));
    let report: Value = serde_json::from_str(&report).unwrap();
    let first = &report["checks"][0];
    assert_eq!((&first["kind"], &first["start"]), (&"hard_to_hear".into(), &(30 * 48000).into()));

    let made = prepare(d, &["--out", "cover"]);
    let entry = made.lines().skip_while(|l| !l.starts_with("Open it")).nth(1).unwrap();
    assert!(d.join(entry.trim()).is_file(), "{made}");
}

#[test]
fn neutral_and_light_reports_claim_only_what_happened() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    songs(d);
    let neutral = prepare(d, &["--inspect", "--neutral"]);
    assert!(
        neutral.contains("Both tracks stay as you exported them") && !neutral.contains("unsure"),
        "{neutral}"
    );
    let light = prepare(d, &["--inspect", "--light"]);
    assert!(
        light.contains("  Level ") && !light.contains("  Tone ") && !light.contains("  Space ") && !light.contains("Not checked"),
        "{light}"
    );
}
