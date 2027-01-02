use serde_json::Value;
use std::{fs, path::Path, process::Command};

fn sound(dir: &Path, name: &str, filter: &str) {
    let made = Command::new("ffmpeg")
        .current_dir(dir)
        .args(["-v", "error", "-filter_complex", filter, "-c:a", "pcm_f32le", name])
        .output()
        .unwrap();
    assert!(
        made.status.success(),
        "{name}: {} {}",
        made.status,
        String::from_utf8_lossy(&made.stderr)
    );
}

fn meek(dir: &Path, args: &[&str]) -> (bool, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_meek"))
        .current_dir(dir)
        .env("MEEK_HOME", dir.join("home"))
        .args(args)
        .output()
        .unwrap();
    // A failure with --json is still one JSON object on stdout.
    let text = if out.stdout.is_empty() { out.stderr } else { out.stdout };
    (out.status.success(), String::from_utf8(text).unwrap())
}

fn json(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

const BED: &str = "anoisesrc=r=48000:d=12:a=0.1:seed=7,lowpass=2000";

fn voice(level: f64) -> String {
    format!(
        r"aevalsrc='{level}*(0.6+0.4*sin(2*PI*0.7*t))*(sin(2*PI*400*t)+0.4*sin(2*PI*1800*t)+0.1*sin(2*PI*9000*t))*lt(mod(t,3),2.6)':s=48000:d=12"
    )
}

/// Reads a mix, and gives one measure of it.
fn diagnosed(dir: &Path, more: &[&str], measure: &str) -> Value {
    let (ok, text) = meek(dir, &[&["diagnose", "--inst", "bed.wav", "--json"], more].concat());
    assert!(ok, "{text}");
    let report = json(&text);
    let found = report["checks"].as_array().unwrap().iter().find(|c| c["measure"] == measure);
    found.unwrap_or_else(|| panic!("no {measure} in {report}")).clone()
}

#[test]
fn added_records_move_the_range_and_can_be_forgotten() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    sound(d, "bed.wav", BED);
    let with = |level: f64| format!("{BED}[a];{}[b];[a][b]amix=normalize=0,volume=3dB", voice(level));
    sound(d, "mine.wav", &with(0.02));
    let level = |more: &[&str]| diagnosed(d, &[&["--mix", "mine.wav"], more].concat(), "level_db");
    let before = level(&[]);
    let mut shown = String::new();
    // Quiet voices, a little different so each counts as its own record.
    for (n, level) in [0.02, 0.021, 0.022].into_iter().enumerate() {
        let name = format!("song{n}.wav");
        sound(d, &name, &with(level));
        let (ok, text) = meek(d, &["records", "add", "--mix", &name, "--inst", "bed.wav"]);
        assert!(ok, "{text}");
        assert!(!text.contains("range moved") || n == 2, "{text}");
        shown = text;
    }
    assert!(shown.contains("range moved"), "{shown}");
    let (ok, text) = meek(d, &["records", "add", "--mix", "song0.wav", "--inst", "bed.wav"]);
    assert!(!ok && text.contains("already number 1"), "{text}");

    let after = level(&[]);
    let edge = |c: &Value| c["range"][0].as_f64().unwrap();
    assert!(
        after["value"] == before["value"] && edge(&after) < edge(&before) - 0.5,
        "{before} {after}"
    );
    assert_eq!(level(&["--no-records"]), before);

    let kept = fs::read_to_string(d.join("home/records.json")).unwrap();
    assert!(!kept.contains(&d.display().to_string().replace('\\', "\\\\")) && !kept.contains("bed.wav"));
    assert!(meek(d, &["records", "forget", "1"]).0);
    assert_eq!(level(&[]), before);
    // Numbers from another way of measuring are refused, and so is a broken file.
    for text in ["{", r#"{"schema":1,"records":[]}"#] {
        fs::write(d.join("home/records.json"), text).unwrap();
        let (ok, text) = meek(d, &["diagnose", "--mix", "mine.wav", "--inst", "bed.wav"]);
        assert!(!ok && text.contains("--no-records"), "{text}");
    }
    assert_eq!(level(&["--no-records"]), before);
}

#[test]
fn a_mix_is_compared_even_when_it_covers_only_a_part() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    sound(d, "bed.wav", BED);
    sound(d, "other.wav", "anoisesrc=r=48000:d=12:a=0.1:seed=8,lowpass=2000");
    sound(
        d,
        "loud.wav",
        &format!(
            "{BED}[a];{}[b];[a][b]amix=normalize=0,atrim=start=4,asetpts=PTS-STARTPTS",
            voice(0.06)
        ),
    );
    let (ok, text) = meek(d, &["diagnose", "--mix", "loud.wav", "--inst", "bed.wav", "--json"]);
    assert!(ok, "{text}");
    let report = json(&text);
    let level = report["checks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["measure"] == "level_db")
        .unwrap();
    assert!(level["is"] == "high" && level["passages"][0]["start"] == 0., "{text}");
    let (_, text) = meek(d, &["diagnose", "--mix", "loud.wav", "--inst", "bed.wav"]);
    // A claim comes with its number, its place, what it is held against and how far to trust it.
    let claim = text.split("further forward than usual").nth(1).expect("the claim");
    for what in [
        "Measured",
        "Where     0:00-",
        "nine in ten of 133 excerpts",
        "Trust     high: standard loudness",
        "Lower the voice",
    ] {
        assert!(claim.contains(what), "no '{what}' in {text}");
    }
    assert!(
        !text.contains("wrong with") && text.contains("Unusual doesn't mean wrong"),
        "{text}"
    );
    for (mix, inst, why) in [("loud.wav", "other.wav", "not the music"), ("bed.wav", "bed.wav", "same recording")] {
        let (ok, text) = meek(d, &["diagnose", "--mix", mix, "--inst", inst]);
        assert!(!ok && text.contains(why), "{text}");
    }
}

#[test]
fn places_are_times_in_the_mix_even_when_it_starts_before_the_instrumental() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    sound(d, "bed.wav", BED);
    sound(
        d,
        "late.wav",
        &format!("{BED}[a];{}[b];[a][b]amix=normalize=0,adelay=2000:all=1", voice(0.12)),
    );
    let level = diagnosed(d, &["--mix", "late.wav"], "level_db");
    let start = level["passages"][0]["start"].as_f64().unwrap();
    assert!((start - 2.).abs() < 0.01, "{level}");
}

#[test]
fn concurrent_imports_keep_both_records() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    sound(d, "bed.wav", BED);
    sound(d, "a.wav", &voice(0.02));
    sound(d, "b.wav", &voice(0.04));
    let children = ["a.wav", "b.wav"].map(|file| {
        Command::new(env!("CARGO_BIN_EXE_meek"))
            .current_dir(d)
            .env("MEEK_HOME", d.join("home"))
            .args(["records", "add", "--vocal", file, "--inst", "bed.wav"])
            .spawn()
            .unwrap()
    });
    for mut child in children {
        assert!(child.wait().unwrap().success());
    }
    let (ok, list) = meek(d, &["records", "list", "--json"]);
    assert!(ok);
    let result = json(&list);
    let mut names: Vec<_> = result["records"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["name"].as_str().unwrap())
        .collect();
    names.sort();
    assert_eq!(names, ["a", "b"]);
}
