use serde_json::{Value, json};
use std::{fs, path::Path, process::Command};
fn cli() -> Command {
    Command::new(env!("CARGO_BIN_EXE_meek"))
}
fn fixture(dir: &Path, name: &str, filter: &str) {
    assert!(
        Command::new("ffmpeg")
            .current_dir(dir)
            .args(["-v", "error", "-f", "lavfi", "-i", filter, name])
            .status()
            .unwrap()
            .success()
    );
}
fn args(dir: &Path) -> Command {
    let mut cmd = cli();
    cmd.current_dir(dir).env("MEEK_HOME", dir.join("unused")).args([
        "prepare",
        "--details",
        "--vocal",
        "聲 音.wav",
        "--inst",
        "bed.flac",
        "--json",
        "--out",
    ]);
    cmd
}
#[test]
fn repeated_consonants_do_not_hide_a_later_brightness_cue() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(
        d,
        "lead.wav",
        r"aevalsrc=0.06*sin(2*PI*t*if(between(t\,5\,6)\,3200\,if(between(mod(t\,1)\,0.4\,0.55)\,7000\,300))):s=48000:d=8",
    );
    fixture(d, "bed.wav", "aevalsrc=0.06*sin(2*PI*800*t):s=48000:d=8");
    let out = cli()
        .current_dir(d)
        .args(["prepare", "--details", "--vocal", "lead.wav", "--inst", "bed.wav", "--inspect"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let text = String::from_utf8(out.stdout).unwrap();
    assert_eq!(text.matches("possible sibilance (tentative)").count(), 1, "{text}");
    assert!(text.contains("sustained brightness (consistent)"), "{text}");
    assert!(text.contains("vocal checks."), "{text}");
}

#[test]
fn first_dry_consonant_distinguishes_planned_wet_from_an_untreated_example() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "bed.wav", "aevalsrc=0.12*sin(2*PI*800*t):s=48000:d=8");
    // The weak first burst still merits a dry check. The next three qualify for Wet in both exports.
    for (name, first, selected) in [("weak", 0.015, false), ("strong", 0.05, true)] {
        let lead = format!("{name}.wav");
        fixture(
            d,
            &lead,
            &format!(
                r"aevalsrc=if(between(mod(t\,2)\,0.4\,0.56)\,if(lt(t\,2)\,{first}\,0.05)*sin(2*PI*7000*t)\,0.08*sin(2*PI*1000*t)):s=48000:d=8"
            ),
        );
        let out = cli()
            .current_dir(d)
            .args([
                "prepare",
                "--details",
                "--vocal",
                &lead,
                "--inst",
                "bed.wav",
                "--responsive",
                "--out",
                name,
            ])
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        let report: Value = serde_json::from_slice(&fs::read(d.join(name).join("report.json")).unwrap()).unwrap();
        let cues: Vec<_> = report["observations"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["kind"] == "possible_sibilance")
            .collect();
        let wet = report["foundation"]["evidence"]["response"]["deess_spans"].as_array().unwrap();
        assert_eq!(cues.len(), 4);
        assert_eq!(wet.len(), if selected { 4 } else { 3 });
        let seconds = |v: &Value| v.as_u64().unwrap() as f64 / 48000.;
        let (a, z) = (seconds(&cues[0]["start"]), seconds(&cues[0]["end"]));
        let (u, v) = (seconds(&wet[0][0]), seconds(&wet[0][1]));
        assert_eq!(a < v && u < z, selected);
        let text = String::from_utf8(out.stdout).unwrap();
        assert_eq!(text.contains("Exactly three bursts qualified"), !selected);
        if !selected {
            let times: Vec<_> = wet.iter().map(|span| format!("{:.3}", seconds(&span[0]))).collect();
            assert!(text.contains(&times.join(", ")));
        }
        let (summary, dry) = text.split_once("Dry vocal listening checks (before processing):").unwrap();
        assert!(summary.contains(&format!("Check {u:.3}-{v:.3} s first.")), "{summary}");
        assert!(!summary.contains("Compare the consonant with its neighboring vowel."), "{summary}");
        let line = dry.lines().find(|s| s.contains("possible sibilance (tentative)")).unwrap();
        assert!(line.starts_with(&format!("{a:.2}–{z:.2} s")), "{line}");
        assert!(line.contains(cues[0]["cue"].as_str().unwrap()), "{line}");
        let status = if selected {
            "This cue overlaps a planned de-essing interval."
        } else {
            "No de-essing is planned here."
        };
        assert!(line.contains(status), "{line}");
    }
}

#[test]
fn sensitive_fader_trial_is_advice_in_the_selected_reason() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // Exercise a shared headroom trim as well as the relative move.
    fixture(d, "voice.wav", "aevalsrc=0.46*sin(2*PI*300*t):s=48000:d=20");
    // Omitting the first eight seconds leaves a gap of either +0.8 or
    // -0.8 dB. Both round to the same zero trim. Only +0.8 allows a trial.
    for (bed, gap) in [("same.wav", 0.8), ("opposite.wav", -0.8)] {
        fixture(
            d,
            bed,
            &format!(r"aevalsrc=0.46*sin(2*PI*300*t)*10^(if(lt(t\,8)\,2.2\,if(lt(t\,12)\,1.64\,{gap}))/20):s=48000:d=20"),
        );
    }
    let report = |bed: &str, flags: &[&str]| {
        let out = cli()
            .current_dir(d)
            .args(["prepare", "--details", "--vocal", "voice.wav", "--inst", bed])
            .args(flags)
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    };
    let cue = "Balance sensitivity | Without 0-8 s the estimated relative vocal trim changes from +1.64 to +0.00 dB.";
    let flag = "--trial-vocal-db=-0.82";
    let opposite = report("opposite.wav", &["--inspect"]);
    assert!(opposite.contains(cue) && !opposite.contains("--trial-vocal-db"), "{opposite}");
    assert!(!report("same.wav", &["--inspect", "--neutral"]).contains("--trial-vocal-db"));
    let machine = report("same.wav", &["--inspect", "--json"]);
    let inspected: Value = serde_json::from_str(&machine).unwrap();
    let plan = &inspected["plan"];
    let reasons = plan["reasons"].as_array().unwrap();
    let reason = reasons.iter().filter_map(Value::as_str).find(|r| r.contains(flag)).unwrap();
    assert!(reason.starts_with(cue));
    assert!(report("same.wav", &["--inspect"]).contains(reason));
    let vocal = plan["vocal_db"].as_f64().unwrap();
    let backing = plan["instrumental_db"].as_f64().unwrap();
    assert!(backing < 0. && (vocal - backing - 0.14).abs() < 1e-8);
    assert!(report("same.wav", &["--out", "session"]).contains(reason));
    let saved: Value = serde_json::from_slice(&fs::read(d.join("session/report.json")).unwrap()).unwrap();
    assert_eq!(saved["plan"], inspected["plan"]);
}

#[test]
fn tied_omissions_offer_the_same_fader_trial_in_either_order() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "voice.wav", "aevalsrc=0.5*sin(2*PI*300*t):s=48000:d=20");
    // Swap the first and third 4 s cells. Dropping 0–8 s or 4–12 s
    // now leaves the same two zero-trim gaps in the opposite order.
    for sign in [1., -1.] {
        for (gap, expected) in [(-0.8, None), (-0.295, Some(0.94)), (0.25, Some(0.82))] {
            for start in [1.25, 9.25] {
                let bed = format!("bed-{sign}-{gap}-{start}.wav");
                let end = start + 1.5;
                let low = format!(r"between(t\,{start}\,{end})+between(t\,12\,16.75)");
                fixture(
                    d,
                    &bed,
                    &format!(r"aevalsrc=0.5*sin(2*PI*300*t)*10^({sign}*if({low}\,{gap}\,if(lt(t\,16.75)\,1.64\,0.8))/20):s=48000:d=20"),
                );
                let out = cli()
                    .current_dir(d)
                    .args([
                        "prepare",
                        "--details",
                        "--vocal",
                        "voice.wav",
                        "--inst",
                        &bed,
                        "--inspect",
                        "--json",
                    ])
                    .output()
                    .unwrap();
                assert!(out.status.success(), "{out:?}");
                let report: Value = serde_json::from_slice(&out.stdout).unwrap();
                let plan = &report["plan"];
                let backing = plan["instrumental_db"].as_f64().unwrap();
                let relative = plan["vocal_db"].as_f64().unwrap() - backing;
                assert!(backing <= 0. && (relative + 1.5 - sign * 1.64).abs() < 1e-8, "{bed}");
                let reasons = plan["reasons"].as_array().unwrap();
                let cue = reasons
                    .iter()
                    .filter_map(Value::as_str)
                    .find(|r| r.starts_with("Balance sensitivity"))
                    .unwrap();
                assert!(cue.contains("Without 0-8 s") && cue.contains("to +0.00 dB"), "{bed} {cue}");
                match expected {
                    Some(step) => assert!(cue.contains(&format!("--trial-vocal-db={:+.2}", -sign * step)), "{bed} {cue}"),
                    None => assert!(!cue.contains("--trial-vocal-db"), "{bed} {cue}"),
                }
            }
        }
    }
}

#[test]
fn inspection_numbers_the_same_windows_as_the_section_trial() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // Equal frequencies isolate the level difference. Only the second block
    // of the first lift limits the trim: 20 log10(0.07 / 0.06) = 1.34 dB.
    fixture(d, "lead.wav", "aevalsrc=0.06*sin(2*PI*300*t):s=48000:d=44");
    fixture(
        d,
        "bed.wav",
        r"aevalsrc=sin(2*PI*300*t)*(0.055+0.045*between(t\,8\,11.99999)+0.015*between(t\,12\,15.99999)-0.022*between(t\,28\,35.99999)):s=48000:d=44",
    );
    let inspect = |extra: &[&str]| {
        let out = cli()
            .current_dir(d)
            .args(["prepare", "--details", "--vocal", "lead.wav", "--inst", "bed.wav", "--inspect"])
            .args(extra)
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    };
    let text = inspect(&[]);
    assert!(
        text.contains("Section 1 | 8.00-16.00 s") && text.contains("Section 2 | 28.00-36.00 s"),
        "{text}"
    );
    assert!(text.contains("--trial-section=1"));
    assert!(text.contains("at least 1 dB across paired frames, after planned faders and before FX or rides"));
    assert!(
        text.contains("Smallest median gap | 12.00-16.00 s | vocal 1.34 dB below backing"),
        "{text}"
    );
    assert!(text.contains("try +1.34 dB") && text.contains("above backing"), "{text}");
    assert_eq!(text.matches("uses the full gap").count(), 1);
    assert!(text.contains("Listen for overcorrection"));
    let report: Value = serde_json::from_str(&inspect(&["--json"])).unwrap();
    for cue in report["sections"].as_array().unwrap() {
        assert!(cue.get("opposing_start_db").is_none() && cue.get("opposing_end_db").is_none());
    }
    assert_eq!(report["sections"][0]["min_gap_start"], 12 * 48000);
    assert_eq!(report["sections"][0]["min_gap_db"], 1.34);
    let offsets = report["sections"][0]["shifted_auditions_db"].as_array().unwrap();
    assert_eq!(offsets.len(), 3);
    assert_eq!(report["sections"][0]["shifted_auditions_db"], serde_json::json!([1.34, null, 1.34]));
    assert!(!text.contains("3 of 3 shifted block alignments"));
    assert!(!text.contains("may be expressive"));
    assert!(inspect(&["--space"]).contains("--trial-section=1"));
    assert!(!inspect(&["--neutral"]).contains("--trial-section"));
}

#[test]
fn section_ramp_warning_keeps_the_original_trial_and_grid_notice() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "lead.wav", "aevalsrc=0.06*sin(2*PI*300*t):s=48000:d=24");
    fixture(
        d,
        "bed.wav",
        r"aevalsrc=0.06*sin(2*PI*300*t)*if(lt(t\,16)\,1\,if(between(t\,17\,23)\,0.5\,1.0715193)):s=48000:d=24",
    );
    let mut cmd = cli();
    cmd.current_dir(d)
        .args(["prepare", "--details", "--vocal", "lead.wav", "--inst", "bed.wav", "--inspect"]);
    let human = cmd.output().unwrap();
    let machine = cmd.arg("--json").output().unwrap();
    assert!(human.status.success() && machine.status.success());
    let text = String::from_utf8(human.stdout).unwrap();
    let report: Value = serde_json::from_slice(&machine.stdout).unwrap();
    let cue = &report["sections"][0];
    assert_eq!(cue["opposing_start_db"], 0.6);
    assert_eq!(cue["opposing_end_db"], 0.6);
    assert!(
        text.contains("Section 1 | 16.00-24.00 s") && text.contains("try -1.50 dB"),
        "{text}"
    );
    assert!(text.contains("Check the first second") && text.contains("Check the last second"));
    assert!(text.contains("+0.60 dB vs typical on paired frames") && text.contains("unchanged mix"));
    assert!(text.contains("Block timing matters") && text.contains("both 600 ms ramps"));
}

#[test]
fn warn_when_shifted_blocks_lose_the_section_at_the_original_midpoint() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "lead.wav", "aevalsrc=0.06*sin(2*PI*300*t):s=48000:d=24");
    fixture(d, "bed.wav", r"aevalsrc=0.06*sin(2*PI*300*t)*if(gte(t\,16)\,2\,1):s=48000:d=24");
    let mut cmd = cli();
    cmd.current_dir(d)
        .args(["prepare", "--details", "--vocal", "lead.wav", "--inst", "bed.wav", "--inspect"]);
    let human = cmd.output().unwrap();
    let machine = cmd.arg("--json").output().unwrap();
    assert!(human.status.success() && machine.status.success());
    let text = String::from_utf8(human.stdout).unwrap();
    let report: Value = serde_json::from_slice(&machine.stdout).unwrap();
    let offsets = report["sections"][0]["shifted_auditions_db"].as_array().unwrap();
    assert!(offsets[2].is_null());
    let support = offsets.iter().filter_map(Value::as_f64).filter(|db| *db > 0.).count();
    assert!(text.contains(&format!("{support} of 3 shifted block alignments")), "{text}");
    assert!(text.contains("Block timing matters") && text.contains("Unapplied"));
}

#[test]
fn vocal_section_cautions_against_flattening_an_intentional_lift() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(
        d,
        "lead.wav",
        r"aevalsrc=0.06*sin(2*PI*300*t)*if(between(t\,16\,27.99999)\,1.41253754\,1):s=48000:d=44",
    );
    fixture(d, "bed.wav", "aevalsrc=0.06*sin(2*PI*350*t):s=48000:d=44");
    let mut cmd = cli();
    cmd.current_dir(d)
        .args(["prepare", "--details", "--vocal", "lead.wav", "--inst", "bed.wav", "--inspect"]);
    let human = cmd.output().unwrap();
    let machine = cmd.arg("--json").output().unwrap();
    assert!(human.status.success() && machine.status.success());
    let text = String::from_utf8(human.stdout).unwrap();
    let report: Value = serde_json::from_slice(&machine.stdout).unwrap();
    let sections = report["sections"].as_array().unwrap();
    assert_eq!(sections.len(), 1);
    assert_eq!(sections[0]["basis"], "vocal");
    let amount = sections[0]["audition_db"].as_f64().unwrap();
    assert!(amount < 0.);
    assert!(text.contains("Section 1 | 16.00-28.00 s"), "{text}");
    assert!(text.contains("above backing") && !text.contains("uses the full gap"));
    assert!(text.contains(&format!("vocal +3.0 dB | try {amount:+.2} dB")), "{text}");
    assert!(text.contains("Unapplied") && text.contains("--trial-section=1"));
    assert!(text.contains("may be expressive") && text.contains("unchanged mix") && text.contains("Keep the original"));
    assert_eq!(report["plan"]["rides"], serde_json::json!([]));
}

#[test]
fn two_files() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(
        d,
        "聲 音.wav",
        r"aevalsrc=0.08*sin(2*PI*250*t)*gt(t\,0.4)*(1+2*between(t\,1.2\,1.4)):s=44100:d=3",
    );
    fixture(d, "bed.flac", "aevalsrc=0.1*sin(2*PI*500*t)|0.1*sin(2*PI*500*t):s=48000:d=4");
    let run = |name: &str| {
        let out = args(d).arg(name).output().unwrap();
        assert!(out.status.success(), "{out:?}");
        serde_json::from_slice::<Value>(&out.stdout).unwrap()
    };
    let a = run("a");
    let b = run("b 2");
    assert_ne!(a["run"], b["run"]);
    assert_eq!(a["plan"], b["plan"]);
    assert_eq!(a["observations"], b["observations"]);
    assert_eq!(a["observations"][0]["kind"], "short_peak");
    assert_eq!(a["observations"][0]["metric"], "rise_db");
    assert!(a["plan"].get("observations").is_none());
    let p = &a["plan"];
    assert_eq!(p["vocal"]["rate"], 44100);
    assert_eq!(p["instrumental"]["frames"], 192000);
    assert_eq!(p["rides"].as_array().unwrap().len(), 1);
    assert_eq!(p["rides"][0]["gain_db"], -3.);
    assert_eq!(fs::read(d.join("聲 音.wav")).unwrap(), fs::read(d.join("a/vocal.wav")).unwrap());
    assert!(!d.join("unused").exists());
    let compare = || {
        cli()
            .current_dir(d)
            .args(["retained", "--bundle", "a", "--snapshot", "snap.json"])
            .output()
            .unwrap()
    };
    let readable = || {
        cli()
            .current_dir(d)
            .args(["retained", "--bundle", "a", "--snapshot", "snap.json", "--text"])
            .output()
            .unwrap()
    };
    let start = p["rides"][0]["start"].as_u64().unwrap();
    let end = p["rides"][0]["end"].as_u64().unwrap();
    let mut snap = serde_json::json!({"schema":1,"run":a["run"],"vocal":{"db":0,"active":true,"points":[[start,0,0],[start+960,-3,0],[end-960,-3,0],[end,0,0]]}});
    for status in ["kept", "adjusted", "bypassed", "removed", "unknown"] {
        match status {
            "adjusted" => snap["vocal"]["points"][1][1] = Value::from(-2.),
            "bypassed" => snap["vocal"]["active"] = Value::Bool(false),
            "removed" => snap["vocal"]["points"] = serde_json::json!([]),
            "unknown" => snap["vocal"] = Value::Null,
            _ => {}
        }
        fs::write(d.join("snap.json"), snap.to_string()).unwrap();
        let result: Value = serde_json::from_slice(&compare().stdout).unwrap();
        assert_eq!(result["rides"][0]["status"], status);
        assert_eq!(result["instrumental"], "unknown");
        let text = readable();
        assert!(text.status.success());
        let summary = String::from_utf8(text.stdout).unwrap();
        assert!(summary.contains(&format!("1.200-1.410 s: {status} | planned -3.00 dB")));
        assert!(summary.contains("Instrumental fader: unknown"));
    }
    snap["vocal"] = serde_json::json!({"name":"Renamed","db":p["vocal_db"].as_f64().unwrap()+0.009,"active":true,"points":[[start,0,0],[start+960,-2.991,0],[end-960,-3,0],[end,0,0]]});
    snap["instrumental"] = serde_json::json!({"db":-1.0});
    fs::write(d.join("snap.json"), snap.to_string()).unwrap();
    let summary = String::from_utf8(readable().stdout).unwrap();
    assert!(summary.contains("Vocal fader: kept") && summary.contains("Instrumental fader: adjusted"));
    assert!(summary.contains("1.200-1.410 s: kept"));
    assert_eq!(fs::read_to_string(d.join("snap.json")).unwrap(), snap.to_string());
    snap["run"] = b["run"].clone();
    fs::write(d.join("snap.json"), snap.to_string()).unwrap();
    assert!(!compare().status.success());
    assert!(!readable().status.success());
    let one = args(d).arg("race").stdout(std::process::Stdio::null()).spawn().unwrap();
    let two = args(d).arg("race").output().unwrap();
    assert_ne!(one.wait_with_output().unwrap().status.success(), two.status.success());
    assert!(d.join("race/manifest.json").is_file());
    let first = fs::read(d.join("a/manifest.json")).unwrap();
    let err = args(d).arg("a").output().unwrap();
    assert!(!err.status.success());
    assert_eq!(serde_json::from_slice::<Value>(&err.stdout).unwrap()["ok"], false);
    assert_eq!(first, fs::read(d.join("a/manifest.json")).unwrap());
    let neutral = args(d).args(["dry", "--neutral"]).output().unwrap();
    assert!(neutral.status.success());
    let n = serde_json::from_slice::<Value>(&neutral.stdout).unwrap();
    assert_eq!(n["plan"]["vocal_db"], 0.);
    assert_eq!(n["plan"]["rides"], serde_json::json!([]));
    assert_eq!(n["sections"], serde_json::json!([]));
    assert!(a["plan"].get("sections").is_none());
    assert_eq!(n["observations"], serde_json::json!([]));
    fs::write(d.join("bed.flac"), b"bad").unwrap();
    assert!(!args(d).arg("bad").output().unwrap().status.success());
    assert!(!d.join("bad").exists());
    assert!(
        fs::read_dir(d)
            .unwrap()
            .all(|p| !p.unwrap().file_name().to_string_lossy().starts_with(".meek-"))
    );
}
#[test]
fn placement_report() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "aevalsrc=0.08*sin(2*PI*1000*t):s=48000:d=2");
    fixture(d, "bed.flac", "aevalsrc=0.08*sin(2*PI*1020*t):s=48000:d=2");
    let out = args(d).arg("report").output().unwrap();
    assert!(out.status.success());
    let report: Value = serde_json::from_slice(&out.stdout).unwrap();
    let stored: Value = serde_json::from_slice(&fs::read(d.join("report/report.json")).unwrap()).unwrap();
    assert_eq!(report, stored);
    assert_eq!(report["placement"][0]["kind"], "possible_masking");
    assert!(report["plan"].get("placement").is_none());
    let human = cli()
        .current_dir(d)
        .args([
            "prepare",
            "--details",
            "--vocal",
            "聲 音.wav",
            "--inst",
            "bed.flac",
            "--out",
            "text",
        ])
        .output()
        .unwrap();
    assert!(human.status.success());
    let text = String::from_utf8(human.stdout).unwrap();
    assert!(text.contains("Possible masking") && text.contains("spectral overlap"));
    assert_eq!(
        fs::read(d.join("report/plan.json")).unwrap(),
        fs::read(d.join("text/plan.json")).unwrap()
    );
}

#[test]
fn local_cues_with_unity_faders() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", r"aevalsrc=if(lt(t\,2)\,0.04\,0.08)*sin(2*PI*1000*t):s=48000:d=6");
    fixture(d, "bed.flac", r"aevalsrc=0.08*sin(2*PI*if(lt(t\,4)\,1020\,500)*t):s=48000:d=6");
    let out = args(d).arg("passages").output().unwrap();
    assert!(out.status.success());
    let report: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(report["plan"]["vocal_db"], -1.5);
    assert_eq!(report["plan"]["instrumental_db"], 0.);
    let notes = report["placement"].as_array().unwrap();
    assert_eq!(notes.len(), 2);
    assert_eq!(notes[0]["kind"], "low_vocal");
    assert!(!notes[0]["cue"].as_str().unwrap().contains("unity"));
    assert_eq!(notes[1]["kind"], "possible_masking");
    assert_eq!(notes[1]["start"], 96000);
    assert_eq!(notes[1]["end"], 192000);
}

#[test]
fn arguments() {
    for name in ["prepare", "finish", "check", "baseline", "reference", "retained"] {
        assert!(cli().args([name, "--help"]).output().unwrap().status.success())
    }
    for extra in ["--vocal", "--full", "--unknown"] {
        assert!(
            !cli()
                .args(["prepare", "--details", "--vocal", "v", "--inst", "b", "--out", "o", extra, "x"])
                .output()
                .unwrap()
                .status
                .success()
        );
    }
    assert!(!cli().arg("prepare").output().unwrap().status.success())
}

#[test]
fn cli_only() {
    let help = cli().arg("--help").output().unwrap();
    assert!(help.status.success());
    let text = String::from_utf8(help.stdout).unwrap();
    assert!(text.contains("prepare") && text.contains("retained"));
    for removed in ["serve", "work"] {
        let result = cli().args([removed, "--help"]).output().unwrap();
        assert_eq!(result.status.code(), Some(2));
        assert!(String::from_utf8_lossy(&result.stderr).contains("unrecognized subcommand"));
    }
}

#[test]
fn foundation_is_separate_and_evidence_gated() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(
        d,
        "聲 音.wav",
        r"aevalsrc=if(between(mod(t\,1)\,0.45\,0.55)\,0.1*sin(2*PI*7000*t)\,(0.05+0.08*gt(mod(t\,2)\,1))*sin(2*PI*350*t)):s=48000:d=6",
    );
    fixture(d, "bed.flac", "aevalsrc=0.09*sin(2*PI*380*t):s=48000:d=6");
    let preview = args(d).args(["fx", "--foundation"]).output().unwrap();
    assert!(preview.status.success(), "{preview:?}");
    let report: Value = serde_json::from_slice(&preview.stdout).unwrap();
    let f = &report["foundation"];
    assert_eq!(f["status"], "audition_only");
    assert_eq!(f["stages"][0]["effect"], "ReaEQ");
    assert_eq!(f["stages"][0]["eq_band"], serde_json::json!({"index":1,"type":8,"enabled":true}));
    assert!(f["stages"][1].get("eq_band").is_none());
    assert_eq!(f["stages"][1]["role"], "leveling");
    assert_eq!(f["stages"][2]["role"], "de_essing");
    assert_eq!(f["stages"][2]["controls"][1]["value"], 1.35);
    assert_eq!(f["stages"][2]["controls"][5]["value"], 5000.);
    assert!(d.join("fx/Open Foundation.lua").exists());
    let baseline = args(d).args(["base", "--light"]).output().unwrap();
    assert!(baseline.status.success());
    assert_eq!(
        fs::read(d.join("base/plan.json")).unwrap(),
        fs::read(d.join("fx/plan.json")).unwrap()
    );
    assert!(!d.join("base/Open Foundation.lua").exists());
    assert!(
        !args(d)
            .args(["invalid", "--foundation", "--neutral"])
            .output()
            .unwrap()
            .status
            .success()
    );
    assert!(!d.join("fx/Open Space.lua").exists());
    let timed = args(d)
        .args(["timed", "--space", "--fixed-space", "--bpm", "140"])
        .output()
        .unwrap();
    assert!(timed.status.success());
    let timed: Value = serde_json::from_slice(&timed.stdout).unwrap();
    assert_eq!(timed["foundation"], *f);
    assert_eq!(timed["plan"], report["plan"]);
    assert_eq!(timed["space"]["mode"], "post_fader");
    assert_eq!(timed["space"]["wet_only"], true);
    let returns = &timed["space"]["returns"];
    assert_eq!(returns[0]["effect"], "ReaVerbate");
    assert_eq!(returns[0]["send_db"], -18.);
    assert_eq!(returns[1]["effect"], "ReaDelay");
    assert_eq!(returns[1]["send_db"], -24.);
    assert_eq!(returns[1]["controls"][0]["value"], 214.3);
    assert!(d.join("timed/Open Space.lua").exists());
    let auto = args(d).args(["auto", "--space"]).output().unwrap();
    let auto: Value = serde_json::from_slice(&auto.stdout).unwrap();
    assert_eq!(auto["space"]["policy"], "adaptive");
    assert_eq!(auto["space"]["returns"].as_array().unwrap().len(), 1);
    assert_eq!(auto["space"]["evidence"]["reason"], "few_phrase_starts");
    assert_eq!(auto["foundation"], *f);
    let variant = args(d).args(["responsive", "--space", "--responsive"]).output().unwrap();
    assert!(variant.status.success());
    let variant: Value = serde_json::from_slice(&variant.stdout).unwrap();
    assert_eq!(variant["space"], auto["space"]);
    assert_eq!(variant["plan"], auto["plan"]);
    let extra = &variant["foundation"]["evidence"]["response"];
    assert!((1.2..=1.35).contains(&extra["deess_ratio"].as_f64().unwrap()));
    assert_eq!(
        variant["foundation"]["stages"].as_array().unwrap().last().unwrap()["controls"][1]["value"],
        extra["deess_ratio"]
    );
    assert!(f["evidence"].get("response").is_none());
    assert!(f["stages"][2].get("wet_points").is_none());
    let deess = variant["foundation"]["stages"].as_array().unwrap().last().unwrap();
    assert_eq!(deess["role"], "de_essing");
    let spans = extra["deess_spans"].as_array().unwrap();
    assert!(spans.len() >= 3);
    let points = deess["wet_points"].as_array().unwrap();
    assert_eq!(points.len(), 1 + 4 * spans.len());
    assert_eq!(points[0], serde_json::json!([0, 0.0]));
    for (span, group) in spans.iter().zip(points[1..].chunks_exact(4)) {
        let (a, z) = (span[0].as_u64().unwrap(), span[1].as_u64().unwrap());
        assert_eq!(
            serde_json::json!(group),
            serde_json::json!([[a, 0.0], [a + 240, 0.25], [z - 240, 0.25], [z, 0.0]])
        );
        assert!(a + 480 < z);
    }
    assert!(
        !args(d)
            .args(["neutral-fx", "--responsive", "--neutral"])
            .output()
            .unwrap()
            .status
            .success()
    );
    let short = args(d).args(["short", "--space", "--fixed-space"]).output().unwrap();
    let short: Value = serde_json::from_slice(&short.stdout).unwrap();
    assert_eq!(short["space"]["returns"][1]["controls"][0]["value"], 120.);
    for flags in [
        vec!["--light", "--bpm", "140"],
        vec!["--fixed-space"],
        vec!["--space", "--neutral"],
        vec!["--space", "--bpm", "0"],
        vec!["--space", "--bpm", "241"],
    ] {
        assert!(!args(d).arg("bad").args(flags).output().unwrap().status.success());
        assert!(!d.join("bad").exists());
    }
    let silent = tempfile::tempdir().unwrap();
    let d = silent.path();
    fixture(d, "聲 音.wav", "anullsrc=r=48000:cl=mono:d=5");
    fixture(d, "bed.flac", "aevalsrc=0.09*sin(2*PI*380*t):s=48000:d=5");
    let skip = args(d).args(["skip", "--space"]).output().unwrap();
    assert!(skip.status.success());
    let r: Value = serde_json::from_slice(&skip.stdout).unwrap();
    assert_eq!(r["foundation"]["status"], "insufficient_evidence");
    assert!(!d.join("skip/Open Foundation.lua").exists());
    assert!(r["space"]["entry"].is_null());
    assert!(!d.join("skip/Open Space.lua").exists());
}

mod fingerprints;
mod media;
mod prints;
mod provenance;
mod reporting;

mod inspection;

mod portable;

#[path = "fixture/mod.rs"]
mod generated;
#[path = "../../core/tests/common/prepare.rs"]
mod shared_prepare;

#[test]
fn recurring_whistle_has_three_audition_times_and_no_processing_action() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let pitch = r"if(lt(t\,1)\,211\,if(lt(t\,2)\,339\,if(lt(t\,3)\,267\,445)))";
    let mut terms = (1..=12).map(|n| format!("sin(2*PI*{n}*{pitch}*t)/{n}")).collect::<Vec<_>>();
    terms.push("0.15*sin(2*PI*1170*t)".into());
    fixture(d, "voice.wav", &format!("aevalsrc=0.08*({}):s=48000:d=4", terms.join("+")));
    fixture(d, "instrumental.wav", "aevalsrc=0.075*sin(2*PI*811*t):s=48000:d=4");
    let mut cmd = cli();
    cmd.current_dir(d).args([
        "prepare",
        "--details",
        "--inspect",
        "--vocal",
        "voice.wav",
        "--inst",
        "instrumental.wav",
        "--light",
    ]);
    let out = cmd.output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(
        text.contains("stationary peak (tentative)") && text.contains(" Hz. Listen for a whistle"),
        "{text}"
    );
    assert_eq!(text.matches("Hz pitch)").count(), 3);
    let report: Value = serde_json::from_slice(&cmd.arg("--json").output().unwrap().stdout).unwrap();
    let peak = report["observations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["kind"] == "stationary_peak")
        .unwrap();
    assert!((peak["value"].as_f64().unwrap() - 1170.).abs() < 1.);
    assert_eq!(peak["metric"], "frequency_hz");
    assert_eq!(peak["support"].as_array().unwrap().len(), 3);
    assert!(!report["plan"].to_string().contains("stationary_peak"));
    assert!(report["foundation"].is_null());
}

fn short_note_body() -> String {
    // Pitch changes every 160 ms, too quickly for three stable notes.
    let pitch = r"if(lt(mod(t\,0.48)\,0.16)\,187.5\,if(lt(mod(t\,0.48)\,0.32)\,312.5\,425))";
    (1..=3)
        .map(|n| format!("sin(2*PI*{n}*{pitch}*t)/{n}"))
        .collect::<Vec<_>>()
        .join("+")
}

#[test]
fn local_tone_uses_absolute_reading_times_and_leaves_the_plan_alone() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // The voice lasts 15 seconds. Only the window from 3 to 9 seconds contains the line.
    let lead = format!(
        r"aevalsrc=0.08*({}+0.18*sin(2*PI*2343.75*t)*gte(t\,3)*lt(t\,9)):s=48000:d=15",
        short_note_body()
    );
    fixture(d, "voice.wav", &lead);
    fixture(d, "bed.wav", "aevalsrc=0.09*sin(2*PI*800*t):s=48000:d=15");
    let mut cmd = cli();
    cmd.current_dir(d).args([
        "prepare",
        "--details",
        "--inspect",
        "--vocal",
        "voice.wav",
        "--inst",
        "bed.wav",
        "--light",
    ]);
    let plain = cmd.output().unwrap();
    let json = cmd.arg("--json").output().unwrap();
    assert!(plain.status.success() && json.status.success(), "{plain:?} {json:?}");
    let text = String::from_utf8(plain.stdout).unwrap();
    let report: Value = serde_json::from_slice(&json.stdout).unwrap();
    let cues: Vec<_> = report["observations"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|o| o["metric"] == "frequency_hz")
        .collect();
    assert_eq!(cues.len(), 1);
    let cue = cues[0];
    assert_eq!(cue["kind"], "local_tone");
    assert_eq!(cue["confidence"], "tentative");
    let hz = cue["value"].as_f64().unwrap();
    assert!((hz - 2343.75).abs() < 1.);
    let points = &cue["tone_evidence"];
    assert!(points["readings"].as_u64().unwrap() >= 25);
    let seconds = |key: &str| points[key].as_f64().unwrap() / 48000.;
    let (first, last, listen) = (seconds("first_frame"), seconds("last_frame"), seconds("audition_frame"));
    assert!((3.0..5.0).contains(&first) && (7.0..9.0).contains(&last) && (first..=last).contains(&listen));
    let start = cue["start"].as_f64().unwrap() / 48000.;
    let end = cue["end"].as_f64().unwrap() / 48000.;
    assert!((start..end).contains(&listen));
    assert!(
        text.contains(&format!("{start:.2}–{end:.2} s · local tone (tentative) · {hz:.1} Hz")),
        "{text}"
    );
    assert!(text.contains(&format!("Listen near {listen:.2} s.")));
    assert!(text.contains(&format!("first at {first:.2} s and last at {last:.2} s")));
    assert!(!report["plan"].to_string().contains("local_tone"));
    assert!(report["plan"]["rides"].as_array().unwrap().is_empty());
    assert!(text.contains("no EQ"));
    assert!(report["foundation"].is_null());
}

#[test]
fn persistent_tone_survives_the_text_limit_without_claiming_three_stable_notes() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // Earlier high-band events fill the usual cue list.
    let body = short_note_body();
    let early = r"if(between(mod(t\,0.4)\,0.14\,0.24)\,sin(2*PI*7000*t)\,sin(2*PI*800*t))";
    let lead = format!(r"aevalsrc=0.08*if(lt(t\,1.92)\,{early}\,{body}+0.18*sin(2*PI*2343.75*t)):s=48000:d=8");
    fixture(d, "voice.wav", &lead);
    fixture(d, "bed.wav", "aevalsrc=0.09*sin(2*PI*800*t):s=48000:d=8");
    let mut cmd = cli();
    cmd.current_dir(d).args([
        "prepare",
        "--details",
        "--inspect",
        "--vocal",
        "voice.wav",
        "--inst",
        "bed.wav",
        "--light",
    ]);
    let plain = cmd.output().unwrap();
    let json = cmd.arg("--json").output().unwrap();
    assert!(plain.status.success() && json.status.success(), "{plain:?} {json:?}");
    let text = String::from_utf8(plain.stdout).unwrap();
    let report: Value = serde_json::from_slice(&json.stdout).unwrap();
    let observations = report["observations"].as_array().unwrap();
    let index = observations.iter().position(|o| o["kind"] == "persistent_tone").unwrap();
    assert!(index >= 3);
    let cue = &observations[index];
    let hz = cue["value"].as_f64().unwrap();
    assert!((hz - 2343.75).abs() < 1.);
    assert_eq!(cue["confidence"], "tentative");
    assert_eq!(cue["metric"], "frequency_hz");
    assert!(cue.get("support").is_none());
    let points = &cue["tone_evidence"];
    let seconds = |key: &str| points[key].as_f64().unwrap() / 48000.;
    assert!(points["readings"].as_u64().unwrap() >= 5);
    assert!(text.contains(&format!(
        "Listen near {:.2} s. {} matching readings",
        seconds("audition_frame"),
        points["readings"]
    )));
    assert!(text.contains(&format!(
        "first at {:.2} s and last at {:.2} s",
        seconds("first_frame"),
        seconds("last_frame")
    )));
    assert!(text.contains(&format!("Widest spacing {:.2} s", seconds("largest_spacing_frames"))));
    assert!(text.contains("do not establish when the tone starts or stops"));
    assert!(
        observations
            .iter()
            .all(|o| o["kind"] == "persistent_tone" || o.get("tone_evidence").is_none())
    );
    assert!(text.contains(&format!("persistent tone (tentative) · {hz:.1} Hz")), "{text}");
    assert!(!text.contains("Compare notes at"));
    assert!(!report["plan"].to_string().contains("persistent_tone"));
    assert!(report["foundation"].is_null());
}

#[test]
fn low_mid_comparison_names_two_passages_without_changing_the_plan() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "voice.wav", "aevalsrc=0.08*sin(2*PI*350*t):s=48000:d=6");
    fixture(d, "backing.wav", r"aevalsrc=0.08*sin(2*PI*if(lt(t\,4)\,380\,1000)*t):s=48000:d=6");
    let mut cmd = cli();
    cmd.current_dir(d)
        .args(["prepare", "--details", "--inspect", "--vocal", "voice.wav", "--inst", "backing.wav"]);
    let run = |cmd: &mut Command| {
        let out = cmd.output().unwrap();
        assert!(out.status.success(), "{out:?}");
        serde_json::from_slice::<Value>(&out.stdout).unwrap()
    };
    let text = String::from_utf8(cmd.arg("--responsive").output().unwrap().stdout).unwrap();
    let trial = run(cmd.arg("--json"));
    let evidence = &trial["foundation"]["evidence"];
    assert_eq!(evidence["eq_gain_db"], -1.5);
    let cue = &evidence["eq_audition"];
    for key in ["overlap", "control"] {
        let seconds = |i: usize| cue[key][i].as_f64().unwrap() / 48000.;
        assert!(text.contains(&format!("{:.2}-{:.2} s", seconds(0), seconds(1))), "{text}");
    }
    assert!(text.contains("fader") && text.contains("Band 2") && text.contains("bypass"));
    assert!(text.contains("BW-Band 2 1.0 octave") && !text.contains("1.0 octaves"), "{text}");
    let width = &trial["foundation"]["stages"][0]["controls"][2];
    assert_eq!(width["value"], 1.);
    assert_eq!(width["unit"], "octaves");
    let balance = run(cli().current_dir(d).args([
        "prepare",
        "--details",
        "--inspect",
        "--vocal",
        "voice.wav",
        "--inst",
        "backing.wav",
        "--light",
        "--json",
    ]));
    assert_eq!(balance["plan"], trial["plan"]);
    assert!(balance["foundation"].is_null());
}

#[test]
fn retained_fader_difference_requires_two_static_readings() {
    use serde_json::json;
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "aevalsrc=0.04*sin(2*PI*300*t):s=48000:d=2");
    fixture(d, "bed.flac", "aevalsrc=0.12*sin(2*PI*300*t):s=48000:d=2");
    let out = args(d).arg("session").output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let report: Value = serde_json::from_slice(&out.stdout).unwrap();
    let p = &report["plan"];
    let vocal = p["vocal_db"].as_f64().unwrap();
    let bed = p["instrumental_db"].as_f64().unwrap();
    let near = |x: &Value, y: f64| (x.as_f64().unwrap() - y).abs() < 0.0051;
    assert!((vocal - bed - 8.04).abs() < 1e-9, "{vocal} {bed}");
    let read = |bundle: &str, s: &Value, flags: &[&str]| {
        fs::write(d.join("snap.json"), s.to_string()).unwrap();
        let out = cli()
            .current_dir(d)
            .args(["retained", "--bundle", bundle, "--snapshot", "snap.json"])
            .args(flags)
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    };
    let balance = |s: &Value| {
        let result: Value = serde_json::from_str(&read("session", s, &[])).unwrap();
        result.get("fader_balance").unwrap().clone()
    };
    let base = json!({"schema":1,"run":report["run"],
        "vocal":{"db":vocal-4.,"static_fader":true,"active":true,"points":[]},
        "instrumental":{"db":bed-4.,"static_fader":true}});
    for (v, b, delta) in [(0., 0., 0.), (0.5, 0., 0.5), (0., 1., -1.)] {
        let mut s = base.clone();
        s["vocal"]["db"] = json!(vocal - 4. + v);
        s["instrumental"]["db"] = json!(bed - 4. + b);
        let b = balance(&s);
        assert!(
            near(&b["planned_db"], 8.04) && near(&b["measured_db"], 8.04 + delta) && near(&b["delta_db"], delta),
            "{b}"
        );
        if v == 0.5 {
            assert!(
                read("session", &s, &["--text"])
                    .lines()
                    .any(|line| line.contains("Fader difference") && line.contains("+0.50 dB"))
            );
        }
    }
    for role in ["vocal", "instrumental"] {
        let mut s = base.clone();
        s.as_object_mut().unwrap().remove(role);
        assert!(balance(&s).is_null());
        for bad in [
            json!({"db":0}),
            json!({"db":0,"static_fader":false}),
            json!({"db":0,"static_fader":1}),
            json!({"static_fader":true}),
            json!({"db":-150.1,"static_fader":true}),
            json!({"db":24.1,"static_fader":true}),
        ] {
            s[role] = bad;
            assert!(balance(&s).is_null(), "{s}");
        }
    }
    let out = args(d).args(["neutral", "--neutral"]).output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let neutral: Value = serde_json::from_slice(&out.stdout).unwrap();
    let mut s = base.clone();
    s["run"] = neutral["run"].clone();
    let result: Value = serde_json::from_str(&read("neutral", &s, &[])).unwrap();
    assert_eq!(result.get("fader_balance"), Some(&Value::Null));
}

#[test]
fn tone_adds_one_final_editable_shelf_and_nothing_else() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "lead.wav", "aevalsrc=0.08*sin(2*PI*400*t)+0.004*sin(2*PI*3200*t):s=48000:d=8");
    fixture(d, "bed.wav", "aevalsrc=0.1*sin(2*PI*700*t):s=48000:d=8");
    let run = |name: &str, flags: &[&str]| -> Value {
        let out = cli()
            .current_dir(d)
            .args([
                "prepare",
                "--details",
                "--vocal",
                "lead.wav",
                "--inst",
                "bed.wav",
                "--json",
                "--out",
                name,
            ])
            .args(flags)
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        serde_json::from_slice(&out.stdout).unwrap()
    };
    let plain = run("plain", &["--foundation"]);
    let toned = run("toned", &["--tone"]);
    assert_eq!(plain["plan"], toned["plan"]);
    assert!(plain["foundation"].get("tone").is_none());
    let mut stages = toned["foundation"]["stages"].as_array().unwrap().clone();
    let shelf = stages.pop().unwrap();
    assert_eq!(Some(&stages), plain["foundation"]["stages"].as_array());
    assert_eq!(
        (&shelf["role"], &shelf["effect"], &shelf["eq_band"]["type"]),
        (&json!("tone"), &json!("ReaEQ"), &json!(1))
    );
    assert_eq!(shelf["controls"][4]["value"], toned["foundation"]["tone"]["bell_gain_db"]);
    let script = fs::read_to_string(d.join("toned/Open Foundation.lua")).unwrap();
    assert!(script.contains("{4,'Gain-Band 2',6}"));
}

#[test]
fn plain_prepare_applies_everything_and_light_keeps_only_the_balance() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "aevalsrc=0.06*sin(2*PI*350*t)*(1+gt(mod(t\\,2)\\,1)):s=48000:d=12");
    fixture(d, "bed.flac", "aevalsrc=0.09*sin(2*PI*380*t):s=48000:d=12");
    let run = |name: &str, flags: &[&str]| {
        let out = args(d).arg(name).args(flags).output().unwrap();
        assert!(out.status.success(), "{out:?}");
        serde_json::from_slice::<Value>(&out.stdout).unwrap()
    };
    let plain = run("plain", &["--bpm", "120"]);
    let named = run("named", &["--space", "--responsive", "--tone", "--bpm", "120"]);
    let light = run("light", &["--light"]);
    for key in ["plan", "foundation", "space", "start"] {
        assert_eq!(plain[key], named[key], "{key}");
    }
    assert!(!plain["foundation"]["stages"].as_array().unwrap().is_empty());
    assert!(plain["foundation"].get("tone").is_some() && plain["space"]["bpm"] == 120);
    let start = plain["start"].as_str().unwrap();
    assert!(start != "Open Meek.lua" && d.join("plain").join(start).is_file());
    // The simple version stays available, with the same faders.
    assert!(d.join("plain/Open Meek.lua").is_file());
    assert_eq!(light["plan"], plain["plan"]);
    assert_eq!(light["start"], "Open Meek.lua");
    assert!(light.get("foundation").is_none() && light.get("space").is_none());
    assert!(!d.join("light/Open Space.lua").exists() && !d.join("light/Open Foundation.lua").exists());
    // One named switch still means only that switch.
    assert!(run("eq", &["--responsive"]).get("space").is_none());
    let mixed = args(d).args(["mixed", "--foundation", "--bpm", "120"]).output().unwrap();
    assert!(!mixed.status.success() && !d.join("mixed").exists());
    let error: Value = serde_json::from_slice(&mixed.stdout).unwrap();
    assert!(error["error"].as_str().unwrap().contains("--bpm needs --space"));
}

#[test]
fn identical_samples_in_different_containers_are_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "聲 音.wav", "sine=f=350:d=3:r=48000");
    assert!(
        Command::new("ffmpeg")
            .current_dir(d)
            .args(["-v", "error", "-i", "聲 音.wav", "bed.flac"])
            .status()
            .unwrap()
            .success()
    );
    let out = args(d).args(["session", "--light"]).output().unwrap();
    assert!(!out.status.success());
    let body: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(body["error"], "vocal and instrumental are identical");
    assert!(!d.join("session").exists());
}

#[test]
fn neutral_and_light_are_mutually_exclusive() {
    for flags in [["--neutral", "--light"], ["--light", "--neutral"]] {
        let output = cli()
            .args(["prepare", "--inspect", "--vocal", "v.wav", "--inst", "i.wav"])
            .args(flags)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(2));
        let message = String::from_utf8(output.stderr).unwrap();
        assert!(message.contains("--neutral") && message.contains("--light"));
    }
}
