use serde_json::Value;
use std::{fs, path::Path, process::Command};

fn sound(dir: &Path, name: &str, filter: &str) {
    let made = Command::new("ffmpeg")
        .current_dir(dir)
        .args(["-v", "error", "-filter_complex", filter, "-c:a", "pcm_f32le", name])
        .status();
    assert!(made.unwrap().success());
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

#[test]
fn added_records_move_prepare_and_can_be_forgotten() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    sound(d, "bed.wav", BED);
    sound(d, "dry.wav", &voice(0.03));
    let prepare = |more: &[&str]| {
        let base = ["prepare", "--vocal", "dry.wav", "--inst", "bed.wav", "--inspect", "--json"];
        json(&meek(d, &[&base, more].concat()).1)
    };
    let before = prepare(&[]);
    assert!(before.get("records").is_none());
    let mut shown = String::new();
    // Quiet voices, a little different so each counts as its own record.
    for (n, level) in [0.02, 0.021, 0.022].into_iter().enumerate() {
        let name = format!("song{n}.wav");
        sound(d, &name, &format!("{BED}[a];{}[b];[a][b]amix=normalize=0,volume=3dB", voice(level)));
        let (ok, text) = meek(d, &["records", "add", "--mix", &name, "--inst", "bed.wav"]);
        assert!(ok, "{text}");
        assert!(!text.contains("target moved") || n == 2, "{text}");
        shown = text;
    }
    assert!(shown.contains("target moved"), "{shown}");
    let (ok, text) = meek(d, &["records", "add", "--mix", "song0.wav", "--inst", "bed.wav"]);
    assert!(!ok && text.contains("already number 1"), "{text}");

    let after = prepare(&[]);
    assert_eq!(after["records"]["records"], 3);
    let moved = after["records"]["targets"]["level_db"].as_f64().unwrap() + 1.5;
    let gap = |r: &Value| r["plan"]["vocal_db"].as_f64().unwrap() - r["plan"]["instrumental_db"].as_f64().unwrap();
    assert!(moved < -0.5 && (gap(&after) - gap(&before) - moved).abs() < 0.02, "{moved} {after}");
    assert_eq!(prepare(&["--no-records"]), before);

    let kept = fs::read_to_string(d.join("home/records.json")).unwrap();
    assert!(!kept.contains(&d.display().to_string().replace('\\', "\\\\")) && !kept.contains("bed.wav"));
    assert!(meek(d, &["records", "forget", "1"]).0);
    assert_eq!(prepare(&[]), before);
    fs::write(d.join("home/records.json"), "{").unwrap();
    let broken = prepare(&[]);
    assert!(
        broken["ok"] == false && broken["error"].as_str().unwrap().contains("--no-records"),
        "{broken}"
    );
    assert_eq!(prepare(&["--no-records"]), before);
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
    let (ok, text) = meek(d, &["records", "compare", "--mix", "loud.wav", "--inst", "bed.wav", "--json"]);
    assert!(ok, "{text}");
    let level = &json(&text)["checks"][0];
    assert!(level["measure"] == "level_db" && level["is"] == "high", "{text}");
    let (_, text) = meek(d, &["records", "compare", "--mix", "loud.wav", "--inst", "bed.wav"]);
    assert!(text.contains("HIGH") && text.contains("Lower the voice."), "{text}");
    for (mix, inst, why) in [("loud.wav", "other.wav", "not the music"), ("bed.wav", "bed.wav", "same recording")] {
        let (ok, text) = meek(d, &["records", "compare", "--mix", mix, "--inst", inst]);
        assert!(!ok && text.contains(why), "{text}");
    }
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
