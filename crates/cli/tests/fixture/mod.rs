use super::{
    Command, Path, Value, cli, fs,
    shared_prepare::{RATE, VOCAL_RATE, example},
};
use meek_core::dsp::HOP;

// Keep the original sample clocks and channel order until the actual CLI decodes them.
fn wav(dir: &Path, name: &str, rate: usize, channels: usize, samples: impl Iterator<Item = f32>) {
    let raw = format!("{name}.f32");
    fs::write(dir.join(&raw), samples.flat_map(f32::to_le_bytes).collect::<Vec<_>>()).unwrap();
    let output = Command::new("ffmpeg")
        .current_dir(dir)
        .args(["-nostdin", "-n", "-v", "error", "-f", "f32le", "-ar"])
        .arg(rate.to_string())
        .arg("-ac")
        .arg(channels.to_string())
        .args(["-i", &raw, "-c:a", "pcm_f32le", name])
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
}

#[test]
fn shared_passage_survives_two_exports_with_one_local_correction() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let input = example();
    wav(d, "lead.wav", VOCAL_RATE, 1, input.vocal.iter().copied());
    wav(d, "bed.wav", RATE, 2, input.instrumental.iter().flatten().copied());
    let export = |name: &str| {
        let output = cli()
            .current_dir(d)
            .env("MEEK_HOME", d.join("unused"))
            .args(["prepare", "--vocal", "lead.wav", "--inst", "bed.wav", "--out", name, "--json"])
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        let report: Value = serde_json::from_slice(&output.stdout).unwrap();
        let bundle = d.join(name);
        for (source, copy) in [("lead.wav", "vocal.wav"), ("bed.wav", "instrumental.wav")] {
            assert!(
                fs::read(d.join(source)).unwrap() == fs::read(bundle.join(copy)).unwrap(),
                "changed {source}"
            );
        }
        let saved: Value = serde_json::from_slice(&fs::read(bundle.join("plan.json")).unwrap()).unwrap();
        assert_eq!(saved, report["plan"]);
        report
    };
    let a = export("first");
    let b = export("repeat");
    assert_ne!(a["run"], b["run"]);
    for key in ["plan", "observations", "placement", "sections"] {
        assert_eq!(a[key], b[key], "{key}");
    }
    let p = &a["plan"];
    assert_eq!(p["clock"], RATE);
    for (role, rate, channels, frames) in [
        ("vocal", VOCAL_RATE, 1, input.vocal.len()),
        ("instrumental", RATE, 2, input.instrumental.len()),
    ] {
        assert_eq!(p[role]["rate"], rate);
        assert_eq!(p[role]["channels"], channels);
        assert_eq!(p[role]["frames"], frames);
    }

    let rides = p["rides"].as_array().unwrap();
    assert_eq!(rides.len(), 1, "{rides:?}");
    let start = rides[0]["start"].as_u64().unwrap() as usize;
    let end = rides[0]["end"].as_u64().unwrap() as usize;
    // Allow one centered analysis hop at the edges of the resampled jump.
    assert!(start.abs_diff(input.truth.jump.start) <= HOP && end.abs_diff(input.truth.jump.end) <= HOP);
    assert_eq!(rides[0]["gain_db"], -3.);
    for region in &input.truth.untouched {
        assert!(end <= region.start || start >= region.end, "unexpected correction in {region:?}");
    }
    assert!(!d.join("unused").exists());
}
