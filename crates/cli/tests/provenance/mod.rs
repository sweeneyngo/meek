use super::{Command, Path, Value, cli, fixture, fs};

const MARKER: &[u8; 24] = b"aaPr\x10\0\0\0meek-aa-print-v1";

fn append(wav: &mut Vec<u8>, chunks: &[u8]) {
    wav.extend_from_slice(chunks);
    let size = (wav.len() - 8) as u32;
    wav[4..8].copy_from_slice(&size.to_le_bytes());
}

fn prepare(dir: &Path, vocal: &str, bed: &str) -> Command {
    let mut command = cli();
    command
        .current_dir(dir)
        .env("MEEK_HOME", dir.join("unused"))
        .args(["prepare", "--json", "--vocal", vocal, "--inst", bed]);
    command
}

#[test]
fn renamed_print_after_data_is_refused_in_either_role_without_writes() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "mix.wav", "aevalsrc=0.08*sin(2*PI*300*t):s=48000:d=2");
    fixture(d, "clean.wav", "aevalsrc=0.06*sin(2*PI*500*t):s=48000:d=2");
    let clean = fs::read(d.join("clean.wav")).unwrap();
    let mut print = fs::read(d.join("mix.wav")).unwrap();
    // Odd-length unrelated chunk, its pad byte, then the provenance chunk.
    append(&mut print, b"JUNK\x01\0\0\0x\0");
    append(&mut print, MARKER);
    fs::write(d.join("mix.wav"), &print).unwrap();
    fs::rename(d.join("mix.wav"), d.join("take.wav")).unwrap();

    for (vocal, bed) in [("take.wav", "clean.wav"), ("clean.wav", "take.wav")] {
        for flags in [&["--inspect"][..], &["--out", "session"]] {
            let out = prepare(d, vocal, bed).args(flags).output().unwrap();
            assert!(!out.status.success(), "{out:?}");
            let report: Value = serde_json::from_slice(&out.stdout).unwrap();
            assert_eq!(report["ok"], false);
            assert!(report["error"].as_str().unwrap().contains("AA print"), "{report}");
            assert!(!d.join("session").exists());
            assert_eq!(fs::read_dir(d).unwrap().count(), 2);
            assert!(fs::read(d.join("clean.wav")).unwrap() == clean);
            assert!(fs::read(d.join("take.wav")).unwrap() == print);
        }
    }
}

#[test]
fn matching_bytes_inside_samples_or_another_chunk_are_not_provenance() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fixture(d, "lead.wav", "aevalsrc=0.08*sin(2*PI*300*t):s=48000:d=2");
    fixture(d, "bed.wav", "aevalsrc=0.06*sin(2*PI*500*t):s=48000:d=2");
    let mut lead = fs::read(d.join("lead.wav")).unwrap();
    let data = lead.windows(4).position(|w| w == b"data").unwrap() + 8;
    lead[data..data + MARKER.len()].copy_from_slice(MARKER);
    fs::write(d.join("lead.wav"), &lead).unwrap();
    let mut bed = fs::read(d.join("bed.wav")).unwrap();
    append(&mut bed, b"JUNK\x18\0\0\0");
    append(&mut bed, MARKER);
    fs::write(d.join("bed.wav"), &bed).unwrap();
    let out = prepare(d, "lead.wav", "bed.wav").args(["--out", "session"]).output().unwrap();
    assert!(out.status.success(), "{out:?}");
    assert!(fs::read(d.join("session/vocal.wav")).unwrap() == lead);
    assert!(fs::read(d.join("session/instrumental.wav")).unwrap() == bed);
}

#[test]
fn verify_render_accepts_marked_prints() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    for (name, level) in [("lead.wav", 0.125_f32), ("bed.wav", 0.25), ("mix.wav", 0.375)] {
        // REAPER emits IEEE float (format 3), whereas FFmpeg may use WAVE_FORMAT_EXTENSIBLE.
        let mut bytes = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
        bytes.extend(18_u32.to_le_bytes());
        bytes.extend([3, 0, 2, 0]);
        bytes.extend(48_000_u32.to_le_bytes());
        bytes.extend(384_000_u32.to_le_bytes());
        bytes.extend([8, 0, 32, 0, 0, 0]);
        bytes.extend(b"fact\x04\0\0\0");
        bytes.extend(256_u32.to_le_bytes());
        bytes.extend(b"data");
        bytes.extend((256_u32 * 8).to_le_bytes());
        bytes.extend([level, -level].repeat(256).into_iter().flat_map(f32::to_le_bytes));
        append(&mut bytes, MARKER);
        fs::write(d.join(name), bytes).unwrap();
    }
    let out = cli()
        .current_dir(d)
        .args(["verify-render", "--mix", "mix.wav", "--vocal", "lead.wav", "--backing", "bed.wav"])
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    assert_eq!(serde_json::from_slice::<Value>(&out.stdout).unwrap()["passed"], true);
}

// Snapshot attribution must work without a decoder. These payloads are only
// fingerprinted. The two_files test separately exercises real input media.
fn snapshot_bundle(d: &Path, bytes: &[u8]) {
    use serde_json::json;
    use sha2::{Digest, Sha256};

    let store = |name: &str, data: &[u8]| {
        fs::write(d.join(name), data).unwrap();
        format!("{:x}", Sha256::digest(data))
    };
    let plan = store("plan.json", bytes);
    let manifest = json!({
        "schema":1,"run":"here","plan_sha256":plan,
        "vocal":{"file":"vocal.wav","sha256":store("vocal.wav",b"voice")},
        "instrumental":{"file":"instrumental.wav","sha256":store("instrumental.wav",b"bed")}
    });
    fs::write(d.join("manifest.json"), manifest.to_string()).unwrap();
}

fn read_snapshot(d: &Path, s: &Value, flags: &[&str]) -> String {
    fs::write(d.join("snap.json"), s.to_string()).unwrap();
    let out = cli()
        .current_dir(d)
        .args(["retained", "--bundle", ".", "--snapshot", "snap.json"])
        .args(flags)
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(!text.contains("private-marker"));
    text
}

#[test]
fn retained_post_fx_volume_does_not_infer_a_curve_from_a_non_static_fader() {
    use serde_json::json;
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let plan = include_bytes!("../../../core/tests/plans/adjusted.json");
    snapshot_bundle(d, plan);
    let p: Value = serde_json::from_slice(plan).unwrap();
    let base = json!({"schema":1,"run":"here","variant":"Meek","native":[],
        "vocal":{"db":p["vocal_db"],"static_fader":true,"post_fx_volume":false},
        "instrumental":{"db":p["instrumental_db"],"static_fader":true,"post_fx_volume":false}});
    let read = |s: &Value| serde_json::from_str::<Value>(&read_snapshot(d, s, &[])).unwrap();
    let clean = read(&base);
    assert_eq!(clean["fader_balance"]["delta_db"], 0.);
    for role in ["vocal", "instrumental"] {
        let key = format!("{role}_post_fx");
        assert_eq!(clean["edit_context"][&key], "matched");
        let mut s = base.clone();
        s[role]["static_fader"] = json!(false);
        // Mute, solo or playback can prevent a static reading on their own.
        let muted = read(&s);
        assert_eq!(muted["edit_context"], clean["edit_context"]);
        assert_eq!(muted[role], "unknown");
        s[role]["post_fx_volume"] = json!(true);
        let observed = read(&s);
        let mut expected = clean["edit_context"].clone();
        expected[&key] = json!("changed");
        assert_eq!(observed["edit_context"], expected);
        assert_eq!(observed[role], "unknown");
        assert!(observed["fader_balance"].is_null());
        let text = read_snapshot(d, &s, &["--text"]);
        let labels = if role == "vocal" {
            "vocal changed | backing matched"
        } else {
            "vocal matched | backing changed"
        };
        assert!(text.contains(&format!("Post-FX Volume envelope | {labels}")));
        assert!(!text.contains("section"));

        s[role]["post_fx_volume"] = Value::Null;
        let unreadable = read(&s);
        assert_eq!(unreadable["edit_context"][&key], "unknown");
        assert!(unreadable["fader_balance"].is_null());

        // Contradictory, malformed or unreadable observations cannot confirm a fader.
        s[role]["static_fader"] = json!(true);
        for flag in [json!(true), json!(null), json!("private-marker"), json!(0)] {
            s[role]["post_fx_volume"] = flag;
            let result = read(&s);
            assert_eq!(result["edit_context"][&key], "unknown");
            assert_eq!(result[role], "unknown");
            assert!(result["fader_balance"].is_null());
        }
    }
}

#[test]
fn retained_edit_context_is_independent_of_fader_position() {
    use serde_json::json;
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let plan = include_bytes!("../../../core/tests/plans/adjusted.json");
    snapshot_bundle(d, plan);
    let p: Value = serde_json::from_slice(plan).unwrap();
    let [ride] = p["rides"].as_array().unwrap().as_slice() else {
        panic!("expected one ride")
    };
    let start = ride["start"].as_u64().unwrap();
    let end = ride["end"].as_u64().unwrap();
    let gain = &ride["gain_db"];
    let base = json!({"schema":1,"run":"here","variant":"Meek","native":[],
        "vocal":{"db":p["vocal_db"].as_f64().unwrap()+0.5,"static_fader":true,"active":true,"fx_count":0,"fx":[],
            "points":[[0,0,0],[start,0,0],[start+960,gain,0],[end-960,gain,0],[end,0,0]]},
        "instrumental":{"db":p["instrumental_db"],"static_fader":true,"active":true,"points":[],"fx_count":0,"fx":[]}});
    let read = |s: &Value, flags: &[&str]| read_snapshot(d, s, flags);
    let unknown = json!({"status":"unknown","changes":null});
    let check = |s: &Value, vocal: &str, bed: &str, chain: &str, backing: &str| {
        let result: Value = serde_json::from_str(&read(s, &[])).unwrap();
        assert_eq!(result["fader_balance"]["delta_db"], 0.5);
        assert_eq!(result["fx"], "unplanned");
        assert_eq!(
            result["edit_context"],
            json!({"vocal_pre_fx":vocal,"instrumental_pre_fx":bed,
            "vocal_post_fx":"unknown","instrumental_post_fx":"unknown",
            "vocal_return_fx":chain,"instrumental_fx":backing,
            "vocal_media":unknown,"instrumental_media":unknown})
        );
        result
    };
    let legacy = check(&base, "matched", "matched", "matched", "matched");
    assert!(legacy["capture"].is_null());
    let mut tagged = base.clone();
    let id = "7fc47d04-0eb8-43e0-934c-06d9bd52cb90";
    tagged["capture"] = json!({"id":id.to_uppercase(),"unix_s":1700000000,"note":"private-marker"});
    for _ in 0..2 {
        let out = check(&tagged, "matched", "matched", "matched", "matched");
        assert_eq!(out["capture"], json!({"id":id,"unix_s":1700000000}));
    }
    assert_eq!(read(&tagged, &["--text"]), read(&base, &["--text"]));
    for bad in [
        json!({"id":"private-marker","unix_s":1700000000}),
        json!({"id":"00000000-0000-0000-0000-000000000000","unix_s":1700000000}),
        json!({"id":id,"unix_s":0}),
        json!({"id":id}),
    ] {
        tagged["capture"] = bad;
        assert_eq!(check(&tagged, "matched", "matched", "matched", "matched"), legacy);
    }
    for role in ["vocal", "instrumental"] {
        for flag in [json!(false), json!(null), json!(1)] {
            let mut s = base.clone();
            s[role]["static_fader"] = flag;
            let result: Value = serde_json::from_str(&read(&s, &[])).unwrap();
            assert_eq!(result[role], "unknown");
            assert!(result["fader_balance"].is_null());
        }
    }
    for point in [json!([0, 0, 6]), json!([0, 0, 0, 0]), json!([end, 0, 0])] {
        let mut s = base.clone();
        s["vocal"]["points"][0] = point;
        assert_eq!(
            check(&s, "unknown", "matched", "matched", "matched")["rides"][0]["status"],
            "unknown"
        );
    }
    // Use decimal readings as emitted by Snapshot.lua. The plan is +2.14 dB
    // at the fader and -3 dB on the plateau. Exactly 0.01 dB is an edit.
    for (fader, plateau, delta, status, envelope) in [
        (2.149, -2.991, 0.009, "kept", "matched"),
        (2.131, -3.009, -0.009, "kept", "matched"),
        (2.15, -2.99, 0.010, "adjusted", "changed"),
        (2.13, -3.01, -0.010, "adjusted", "changed"),
    ] {
        let mut s = base.clone();
        s["vocal"]["db"] = json!(fader);
        s["vocal"]["points"][2][1] = json!(plateau);
        let result: Value = serde_json::from_str(&read(&s, &[])).unwrap();
        assert_eq!(result["fader_balance"]["delta_db"], delta);
        assert_eq!(result["vocal"], status, "fader {fader}");
        assert_eq!(result["rides"][0]["status"], status, "plateau {plateau}");
        assert_eq!(result["edit_context"]["vocal_pre_fx"], envelope, "plateau {plateau}");
    }
    let mut s = base.clone();
    s["vocal"]["points"].as_array_mut().unwrap().push(json!([end + 4800, -2, 0]));
    assert_eq!(check(&s, "changed", "matched", "matched", "matched")["rides"][0]["status"], "kept");
    s["vocal"]["name"] = json!("private-marker");
    let text = read(&s, &["--text"]);
    assert!(text.lines().any(|line| line.starts_with("Other edits |")));
    assert!(text.contains("+0.50 dB"));
    let mut s = base.clone();
    s["vocal"]["points"].as_array_mut().unwrap().pop();
    check(&s, "changed", "matched", "matched", "matched");
    let mut s = base.clone();
    s["vocal"]["active"] = json!(false);
    assert_eq!(
        check(&s, "changed", "matched", "matched", "matched")["rides"][0]["status"],
        "bypassed"
    );
    s["vocal"]["points"] = json!([[0, 0, 0]]);
    assert_eq!(
        check(&s, "changed", "matched", "matched", "matched")["rides"][0]["status"],
        "removed"
    );
    let mut s = base.clone();
    s["vocal"]["points"][0][1] = json!(1);
    s["instrumental"]["points"] = json!([[0, -2, 0]]);
    check(&s, "changed", "changed", "matched", "matched");
    let mut s = base.clone();
    s["native"] = json!([{"track":"Vocal","slot":0,"effect":null,"matched":false,"enabled":true,"offline":false,
        "controls":{},"send_db":null,"routed":true}]);
    for (i, role) in ["vocal", "instrumental"].iter().copied().enumerate() {
        s[role]["fx_count"] = json!(1);
        s[role]["fx"] = json!([{"id":format!("{{01234567-89AB-CDEF-0123-456789ABCDE{i}}}"),"enabled":true}]);
    }
    let extra = check(&s, "matched", "matched", "changed", "changed");
    assert!(!extra.to_string().contains("01234567"));
    let mut s = base.clone();
    for role in ["vocal", "instrumental"] {
        s[role].as_object_mut().unwrap().remove("fx_count");
    }
    check(&s, "matched", "matched", "unknown", "unknown");
    let mut s = base.clone();
    s["vocal"]["points"][0][1] = json!("private-marker");
    s["instrumental"]["active"] = Value::Null;
    s["native"] = Value::Null;
    s["instrumental"]["fx_count"] = json!("private-marker");
    check(&s, "unknown", "unknown", "unknown", "unknown");
    s["import_stopped"] = json!({"reason":"missing_fx","muted_and_bypassed":true});
    let stopped: Value = serde_json::from_str(&read(&s, &[])).unwrap();
    assert_eq!(stopped.get("edit_context"), Some(&Value::Null));

    let media = json!({"item_gain":1,"take_gain":1,"track_pan":0,"take_pan":0,"item_muted":false,
        "pan_automation":false,"take_envelopes":0,"take_fx":0});
    let matched = json!({"status":"matched","changes":{}});
    let changed = |changes: Value| json!({"status":"changed","changes":changes});
    let check_media = |s: &Value, vocal: &Value, bed: &Value| {
        let result: Value = serde_json::from_str(&read(s, &[])).unwrap();
        assert_eq!(result["fader_balance"]["delta_db"], 0.5);
        assert_eq!(&result["edit_context"]["vocal_media"], vocal);
        assert_eq!(&result["edit_context"]["instrumental_media"], bed);
    };
    let mut s = base.clone();
    s["vocal"]["media"] = media.clone();
    s["instrumental"]["media"] = media.clone();
    s["vocal"]["media"]["item_gain"] = json!(1.0000005);
    check_media(&s, &matched, &matched);
    s["vocal"]["media"]["take_gain"] = json!(10_f64.powf(-0.5 / 20.));
    let text = read(&s, &["--text"]);
    assert!(text.contains("Vocal media") && text.contains("take gain -0.50 dB"), "{text}");
    for gain in [0.0, -1.0, 1.000002] {
        s["vocal"]["media"]["take_gain"] = json!(gain);
        check_media(&s, &changed(json!({"take_gain":gain})), &matched);
    }
    s["vocal"]["media"] = media.clone();
    let edits = json!({"item_gain":0.5,"track_pan":-0.25,"take_pan":0.5,"item_muted":true,
        "pan_automation":true,"take_envelopes":2,"take_fx":1});
    s["instrumental"]["media"]
        .as_object_mut()
        .unwrap()
        .extend(edits.as_object().unwrap().clone());
    let bed_edits = changed(edits);
    check_media(&s, &matched, &bed_edits);
    for bad in [Value::Null, json!({})] {
        s["vocal"]["media"] = bad;
        check_media(&s, &unknown, &bed_edits);
    }
    for (key, bad) in [
        ("track_pan", json!(1.5)),
        ("item_muted", json!(0)),
        ("take_envelopes", json!(-1)),
        ("take_fx", json!(0.5)),
        ("take_gain", json!("private-marker")),
    ] {
        s["vocal"]["media"] = media.clone();
        s["vocal"]["media"][key] = bad;
        check_media(&s, &unknown, &bed_edits);
    }
}

#[test]
fn retained_checks_item_placement_per_role_without_exposing_sources() {
    use serde_json::json;
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // Different native clocks and durations: 132300/44100 and 192000/48000.
    snapshot_bundle(d, include_bytes!("../../../core/tests/plans/neutral.json"));
    let report = |s: &Value| serde_json::from_str::<Value>(&read_snapshot(d, s, &[])).unwrap();
    let track = json!({"db":0,"static_fader":true,"media":{"item_gain":1,"take_gain":1,"track_pan":0,
        "take_pan":0,"item_muted":false,"pan_automation":false,"take_envelopes":0,"take_fx":0}});
    let mut s = json!({"schema":1,"run":"here","vocal":track,"instrumental":track});
    let all = |status: &str| json!({"position":status,"length":status,"offset":status,"playrate":status,"source_path":status});
    let old = report(&s);
    assert_eq!(old["item_placement"]["vocal"], all("unknown"));
    assert_eq!(old["edit_context"]["vocal_media"]["status"], "matched");
    let original = |length: f64| json!({"position_s":0,"length_s":length,"offset_s":0,"playrate":1,"source_path_matches":true});
    s["vocal"]["placement"] = original(3. + 0.49 / 44100.);
    s["instrumental"]["placement"] = original(4.);
    let same = report(&s);
    for role in ["vocal", "instrumental"] {
        assert_eq!(same["item_placement"][role], all("matched"));
    }
    s["vocal"]["placement"] = json!({"position_s":-0.125,"length_s":3.0 - 1.0 / 44100.0,
        "offset_s":1.0 / 44100.0,"playrate":1.01,"source_path_matches":false,"file":"private-marker"});
    let changed = report(&s);
    assert_eq!(changed["item_placement"]["vocal"], all("changed"));
    assert_eq!(changed["item_placement"]["instrumental"], all("matched"));
    assert_eq!(changed["edit_context"], old["edit_context"]);
    assert_eq!(changed["fader_balance"], old["fader_balance"]);
    let text = read_snapshot(d, &s, &["--text"]);
    assert!(
        text.contains("Vocal item | position changed") && text.contains("source path changed"),
        "{text}"
    );

    s["vocal"]["placement"] = Value::Null; // Missing item, split, or multiple takes.
    s["instrumental"]["placement"] = json!({"position_s":0,"length_s":-1,"offset_s":0.25,
        "playrate":0,"source_path_matches":"private-marker"});
    let partial = report(&s);
    assert_eq!(partial["item_placement"]["vocal"], all("unknown"));
    assert_eq!(
        partial["item_placement"]["instrumental"],
        json!({
            "position":"matched","length":"unknown","offset":"changed","playrate":"unknown","source_path":"unknown"
        })
    );
}

#[test]
fn stopped_import_belongs_to_one_run() {
    use serde_json::json;
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    snapshot_bundle(d, include_bytes!("../../../core/tests/plans/neutral.json"));
    let check = |run: &str, muted: bool| {
        let snap = json!({"schema":1,"run":run,"vocal":{"db":0.,"static_fader":true},"instrumental":{"db":0.,"static_fader":true},
            "import_stopped":{"reason":"unsupported_control","muted_and_bypassed":muted}});
        fs::write(d.join("snap.json"), snap.to_string()).unwrap();
        cli()
            .current_dir(d)
            .args(["retained", "--bundle", ".", "--snapshot", "snap.json"])
            .output()
            .unwrap()
    };
    let foreign = check("other", true);
    assert!(!foreign.status.success() && foreign.stdout.is_empty());
    for muted in [true, false] {
        let out = check("here", muted);
        assert!(out.status.success(), "{out:?}");
        let result: Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(result["status"], "import_stopped");
        assert_eq!(result.get("fader_balance"), Some(&Value::Null));
        assert_eq!(result.get("item_placement"), Some(&Value::Null));
        assert_eq!(result["muted_and_bypassed"], muted);
        assert_eq!(result["vocal"], "unknown");
        assert_eq!(result["fx"], "unavailable");
    }
}

#[test]
fn retained_reads_phrase_levels_on_the_vocal_clip() {
    use serde_json::json;
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let mut plan: Value = serde_json::from_slice(include_bytes!("../../../core/tests/plans/adjusted.json")).unwrap();
    plan["phrase_levels"] = json!([{"start":0,"end":24000,"gain_db":-1.2},{"start":48000,"end":72000,"gain_db":0.8}]);
    let mut actions = plan["actions"].as_array().unwrap().clone();
    let at = actions.iter().position(|a| a["stage"] == "fader").unwrap();
    actions.insert(
        at,
        json!({"id":"vocal.phrase_levels","stage":"clip_gain","unit":"dB","bypass":false,
            "confidence":"provisional","reason":"uneven_phrases"}),
    );
    plan["actions"] = json!(actions);
    snapshot_bundle(d, plan.to_string().as_bytes());
    let media = json!({"item_gain":1,"take_gain":1,"track_pan":0,"take_pan":0,"item_muted":false,
        "pan_automation":false,"take_envelopes":1,"take_fx":0});
    let points = json!([[0, -1.2, 0], [28800, -1.2, 0], [43200, 0.8, 0]]);
    let track = json!({"db":0,"static_fader":true,"media":media,"clip":{"active":true,"points":points}});
    let base = json!({"schema":1,"run":"here","vocal":track,"instrumental":{"db":0,"static_fader":true}});
    let check = |s: &Value, levels: &str, media: &str| {
        let result: Value = serde_json::from_str(&read_snapshot(d, s, &[])).unwrap();
        let context = &result["edit_context"];
        assert_eq!(context["phrase_levels"], levels);
        assert_eq!(context["vocal_media"]["status"], media, "{context}");
        if media == "changed" {
            assert_eq!(context["vocal_media"]["changes"], json!({"phrase_levels":levels}));
        }
        let text = read_snapshot(d, s, &["--text"]);
        assert!(text.contains(&format!("Phrase levels on the vocal clip | {levels}")), "{text}");
    };
    check(&base, "kept", "matched");
    let mut s = base.clone();
    s["vocal"]["clip"]["points"][1][1] = json!(-2);
    check(&s, "adjusted", "changed");
    let mut s = base.clone();
    s["vocal"]["clip"]["active"] = json!(false);
    check(&s, "bypassed", "changed");
    s["vocal"]["clip"] = json!({"active":false,"points":[]});
    s["vocal"]["media"]["take_envelopes"] = json!(0);
    check(&s, "removed", "changed");
    s["vocal"]["clip"] = Value::Null;
    check(&s, "unknown", "unknown");
}
