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
#[test]
fn stopped_import_belongs_to_one_run() {
    use serde_json::json;
    use sha2::{Digest, Sha256};

    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let store = |name: &str, data: &[u8]| {
        fs::write(d.join(name), data).unwrap();
        format!("{:x}", Sha256::digest(data))
    };
    let plan = store("plan.json", include_bytes!("../../../core/tests/plans/neutral.json"));
    let manifest = json!({
        "schema":1,"run":"here","plan_sha256":plan,
        "vocal":{"file":"vocal.wav","sha256":store("vocal.wav",b"voice")},
        "instrumental":{"file":"instrumental.wav","sha256":store("instrumental.wav",b"bed")}
    });
    fs::write(d.join("manifest.json"), manifest.to_string()).unwrap();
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
        assert_eq!(result["muted_and_bypassed"], muted);
        assert_eq!(result["vocal"], "unknown");
        assert_eq!(result["fx"], "unavailable");
    }
}
