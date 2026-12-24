mod mixing;

use std::path::{Path, PathBuf};

use meek_core::dsp::{SR, T, shift};
use meek_core::features::{Profile, profile, track};
use mixing::common::{mix, scale};
use mixing::{ffmpeg, limit, load, run, save, sends, strip};

const KEYS: [&str; 10] = [
    "level",
    "spread",
    "micro",
    "tail_early",
    "tail_rt60",
    "tail_highs",
    "tail_width",
    "width",
    "sib_peak",
    "presence_p10",
];

fn errors(prof: &Profile, truth: &Profile) -> String {
    KEYS.iter()
        .map(|k| format!("{k} {:+.2}", prof.get(k) - truth.get(k)))
        .collect::<Vec<_>>()
        .join(", ")
}

#[test]
#[ignore = "needs real audio: MEEK_OFFVOCAL and MEEK_VOCAL (MEEK_ORACLE_DIR for output, default /tmp/meek-oracle)"]
fn real_audio_oracle() {
    let var = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("set {k}"));
    let work = PathBuf::from(std::env::var("MEEK_ORACLE_DIR").unwrap_or_else(|_| "/tmp/meek-oracle".into()));
    std::fs::create_dir_all(&work).expect("work dir");
    let home = work.join("home");
    let inst = load(Path::new(&var("MEEK_OFFVOCAL")));
    let dry = shift(&load(Path::new(&var("MEEK_VOCAL"))), 0, inst.len()).expect("vocal");
    let it = track(&inst, false);
    let wet = sends(&strip(&dry), 1.6, Some([0.4, -16.0, -6.0]));
    let level = profile(&track(&wet, true), &it, -120.0, None, None).expect("profile").level;
    let (wet, dry) = (scale(&wet, -4.0 - level), scale(&dry, -4.0 - level));
    let truth = profile(&track(&wet, true), &it, -120.0, None, None).expect("truth");
    let ride_at = truth.phrases[5];
    let mut ridden = wet.clone();
    for ch in &mut ridden.0 {
        let (a, b) = ((ride_at[0] * SR as f64) as usize, (ride_at[1] * SR as f64) as usize);
        ch[a..b].iter_mut().for_each(|v| *v *= 10f32.powf(4.0 / 20.0));
    }
    let loud_inst = scale(&inst, 20.0 * 1.6f64.log10());
    let files = [
        ("off", inst.clone()),
        ("full", mix(&inst, &wet)),
        ("wet", wet.clone()),
        ("dry", dry),
        ("wet_plus3", scale(&wet, 3.0)),
        ("wet_ride", ridden),
        ("off_m", limit(&loud_inst, -1.0)),
        ("full_m", limit(&mix(&loud_inst, &wet), -1.0)),
    ];
    let path = |k: &str| work.join(format!("{k}.wav")).to_string_lossy().into_owned();
    for (k, x) in &files {
        save(Path::new(&path(k)), x, &["-c:a", "pcm_s24le"]);
    }
    let mp3 = work.join("full_m.mp3").to_string_lossy().into_owned();
    ffmpeg(&["-y", "-i", &path("full_m"), "-ar", "44100", "-b:a", "320k", &mp3], None);
    println!(
        "truth: {}, delay {:.2} s, echo {:.1} dB, feedback {:.1} dB",
        KEYS.iter()
            .map(|k| format!("{k} {:.2}", truth.get(k)))
            .collect::<Vec<_>>()
            .join(", "),
        truth.space.delay,
        truth.space.delay_level,
        truth.space.delay_feedback
    );
    for (song, full, off, pre_limiter) in [
        ("ideal", path("full"), path("off"), &inst),
        ("mastered", mp3.clone(), path("off_m"), &loud_inst),
        ("mastered_wav", path("full_m"), path("off_m"), &loud_inst),
    ] {
        println!("{}", run(&home, &["reference", song, "--full", &full, "--inst", &off]).trim());
        let stored: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(home.join("songs").join(song).join("reference.json")).expect("ref"))
                .expect("json");
        let prof: Profile = serde_json::from_value(stored["profile"].clone()).expect("profile");
        let same = profile(
            &track(&wet, true),
            &track(pre_limiter, false),
            -120.0,
            None,
            Some(prof.spans.clone()),
        )
        .expect("same");
        println!("  error vs truth on the same phrases: {}", errors(&prof, &same));
        let tone: Vec<f64> = (0..24)
            .filter(|&b| T.centers[b] >= 300.0)
            .map(|b| (prof.tone[b] - same.tone[b]).powi(2))
            .collect();
        println!(
            "  tone error rms dB (>= 300 Hz): {:.2}",
            (tone.iter().sum::<f64>() / tone.len() as f64).sqrt()
        );
        println!(
            "  delay {:.2} s, echo {:.1} dB, feedback {:.1} dB",
            prof.space.delay, prof.space.delay_level, prof.space.delay_feedback
        );
    }
    for name in ["wet", "wet_plus3", "wet_ride", "dry"] {
        println!(
            "\n===== check ideal --vocal {name}\n{}",
            run(&home, &["check", "ideal", "--vocal", &path(name)])
        );
    }
    println!(
        "\n===== check mastered --vocal dry\n{}",
        run(&home, &["check", "mastered", "--vocal", &path("dry")])
    );
    println!("\nride phrase: {:.1}-{:.1} s +4 dB", ride_at[0], ride_at[1]);
}
