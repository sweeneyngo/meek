use super::{args, fixture};
use serde_json::Value;
use std::{collections::BTreeSet, fs};

#[test]
fn relocated_importers_share_the_plan_and_only_local_media() {
    let src = tempfile::tempdir().unwrap();
    let d = src.path();
    fixture(
        d,
        "聲 音.wav",
        r"aevalsrc=0.06*sin(2*PI*350*t)*gt(t\,0.4)*(1+2*between(t\,1.2\,1.4)):s=44100:d=6",
    );
    fixture(d, "bed.flac", "aevalsrc=0.1*sin(2*PI*380*t)|0.08*sin(2*PI*400*t):s=48000:d=7");
    let destination = tempfile::tempdir().unwrap();
    for (name, options) in [
        ("neutral", &["--neutral"][..]),
        ("balance", &["--light"][..]),
        ("foundation", &["--foundation"][..]),
        ("space", &["--space", "--fixed-space"][..]),
        ("capture", &["--space", "--fixed-space", "--capture-import"][..]),
    ] {
        let out = args(d).arg(name).args(options).output().unwrap();
        assert!(out.status.success(), "{out:?}");
        let report: Value = serde_json::from_slice(&out.stdout).unwrap();
        let moved = destination.path().join(format!("移動 {name}"));
        fs::rename(d.join(name), &moved).unwrap();

        let mut expected = BTreeSet::from([
            "vocal.wav",
            "instrumental.flac",
            "plan.json",
            "manifest.json",
            "report.json",
            "Open Meek.lua",
            "Snapshot.lua",
        ]);
        for (key, script, enabled) in [
            (
                "foundation",
                "Open Foundation.lua",
                matches!(name, "foundation" | "space" | "capture"),
            ),
            ("space", "Open Space.lua", matches!(name, "space" | "capture")),
        ] {
            assert_eq!(report[key]["entry"].as_str(), enabled.then_some(script));
            if enabled {
                expected.insert(script);
            }
        }
        let actual: BTreeSet<_> = fs::read_dir(&moved)
            .unwrap()
            .map(|entry| {
                let entry = entry.unwrap();
                assert!(entry.file_type().unwrap().is_file());
                entry.file_name().into_string().unwrap()
            })
            .collect();
        assert_eq!(actual, expected.iter().map(|s| s.to_string()).collect());
        let read = |file: &str| fs::read_to_string(moved.join(file)).unwrap();
        let json = |file: &str| serde_json::from_str::<Value>(&read(file)).unwrap();
        let manifest = json("manifest.json");
        let plan = json("plan.json");
        assert_eq!(report, json("report.json"));
        assert_eq!(report["plan"], plan);
        assert_eq!(report["entry"], "Open Meek.lua");
        assert_eq!(manifest["run"], report["run"]);
        for (role, file, original) in [
            ("vocal", "vocal.wav", "聲 音.wav"),
            ("instrumental", "instrumental.flac", "bed.flac"),
        ] {
            assert_eq!(manifest[role]["file"], file);
            assert_eq!(fs::read(moved.join(file)).unwrap(), fs::read(d.join(original)).unwrap());
        }
        let run = format!("local run='{}'\n", report["run"].as_str().unwrap());
        let points = if name == "neutral" {
            assert!(plan["rides"].as_array().unwrap().is_empty());
            String::new()
        } else {
            let rides = plan["rides"].as_array().unwrap();
            assert_eq!(rides.len(), 1);
            let start = rides[0]["start"].as_u64().unwrap();
            let end = rides[0]["end"].as_u64().unwrap();
            assert_eq!(rides[0]["gain_db"], -3.);
            format!("{{{start},0}},{{{},-3}},{{{},-3}},{{{end},0}}", start + 960, end - 960)
        };
        let header = format!(
            "{run}local names={{'vocal.wav','instrumental.flac'}}\nlocal gains={{{},{}}}\nlocal lengths={{264600/44100,336000/48000}}\nlocal points={{{points}}}\n",
            plan["vocal_db"].as_f64().unwrap(),
            plan["instrumental_db"].as_f64().unwrap()
        );
        for file in expected.iter().filter(|f| f.ends_with(".lua") || f.ends_with(".json")) {
            let body = read(file);
            for private in ["聲 音.wav", "bed.flac", d.file_name().unwrap().to_str().unwrap()] {
                assert!(!body.contains(private), "Source reference leaked into {file}");
            }
            if file.starts_with("Open ") {
                assert!(body.starts_with(&header), "Wrong importer configuration in {file}");
                let (_, tail) = body.split_once(include_str!("../../src/open.lua")).unwrap();
                if name == "capture" {
                    assert!(tail.trim_start().starts_with("if ok then"));
                    assert!(tail.contains("pcall(function()") && tail.contains("assert(capture())"));
                    assert!(tail.contains(include_str!("../../src/snapshot.lua")));
                    assert!(tail.contains(include_str!("../../src/snapshot-write.lua")));
                    assert_eq!(tail.matches("Wrote snapshot-").count(), 1);
                    assert!(!tail.contains("TrackFX_SetEnabled") && !tail.contains("SetMediaTrackInfo_Value"));
                } else {
                    assert!(tail.is_empty());
                }
            }
        }
        assert!(read("Snapshot.lua").starts_with(&format!("{run}local names={{'vocal.wav','instrumental.flac'}}\n")));
        if name == "capture" {
            let normal = fs::read_to_string(destination.path().join("移動 space/Snapshot.lua")).unwrap();
            assert_eq!(
                normal.lines().skip(1).collect::<Vec<_>>(),
                read("Snapshot.lua").lines().skip(1).collect::<Vec<_>>()
            );
        }
    }
}
