mod mixing;

use std::path::Path;
use std::process::{Command, Output};

use meek_core::dsp::{Audio, SR};
use meek_core::last::loudness;
use mixing::common::{breath, mix, reverb, scale, synth_song};
use mixing::{load, save, strip};

/// What `meek` prints when it isn't told what to do: to a file or a pipe, or as if to a terminal with colors.
fn help(in_color: bool) -> String {
    let mut meek = Command::new(env!("CARGO_BIN_EXE_meek"));
    // Any value forces colors, "0" too.
    meek.env_remove("NO_COLOR").env_remove("CLICOLOR_FORCE");
    if in_color {
        meek.env("CLICOLOR_FORCE", "1");
    }
    String::from_utf8(meek.output().expect("run meek").stderr).expect("plain text")
}

const LOGO: &str = include_str!("logo.txt");

#[test]
fn meek_shows_its_star_and_name() {
    // So that the star and the name can be copied into logo.txt from what a failure prints.
    let shown = help(false).replace(env!("CARGO_PKG_VERSION"), "VERSION");
    assert!(shown.starts_with(LOGO), "{shown}");
    assert!(LOGO.is_ascii() && LOGO.lines().all(|line| line.len() < 80));
}

#[test]
fn each_half_has_its_color_and_nothing_else_changes() {
    let star = LOGO.split("\n\n").next().unwrap_or_default();
    // The name stands to the right of the star's 40 columns.
    let half = |marks: &str| -> String {
        star.lines()
            .flat_map(|line| line.chars().take(40))
            .filter(|mark| marks.contains(*mark))
            .collect()
    };
    let colored = help(true);
    let mut pieces = colored.split("\u{1b}[");
    let mut plain = pieces.next().unwrap_or_default().to_string();
    let (mut you, mut original) = (String::new(), String::new());
    for (color, text) in pieces.filter_map(|piece| piece.split_once('m')) {
        plain.push_str(text);
        match color {
            "38;5;202" => you.push_str(text),
            "38;5;74" => original.push_str(text),
            _ => {}
        }
    }
    assert_eq!(plain, help(false));
    assert_eq!([you, original].map(|text| text.replace(' ', "")), [half("'.:"), half("\",#")]);
}

/// How loud a sound is all in all, in dB.
fn level(x: &Audio) -> f64 {
    let power: f64 = x.0.iter().flatten().map(|&v| f64::from(v) * f64::from(v)).sum();
    10.0 * (power / (2 * x.len()) as f64).log10()
}

/// From an original, its off-vocal and a take to a song that could be published, with everything a take and its name can be.
#[test]
fn a_vocal_becomes_a_finished_song() {
    let dir = std::env::temp_dir().join(format!("meek-finish-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("a folder");
    let (off, tone, phrases) = synth_song(40.0, 7);
    let dry = mix(&tone, &breath(&tone));
    let full = mix(&off, &reverb(&strip(&dry), 1.4, -12.0, 1, -4.0));
    // One line isn't sung, and all of them are late.
    let gap = [phrases[3].0 - 0.3, phrases[3].1 + 0.3].map(|s| (s * SR as f64) as usize);
    let late = |ms: usize| {
        let side = |side: &Vec<f32>| {
            let mut sung = side.clone();
            sung[gap[0]..gap[1]].fill(0.0);
            [vec![0.0; ms * SR / 1000], sung].concat()
        };
        scale(&Audio(dry.0.each_ref().map(side)), -9.0)
    };
    let wav = ["-c:a", "pcm_f32le"];
    save(&dir.join("full.wav"), &full, &wav);
    save(&dir.join("off.wav"), &off, &wav);
    save(&dir.join("quiet off.wav"), &scale(&off, -6.0), &wav);
    save(&dir.join("take:1.wav"), &late(20), &wav);
    save(&dir.join("take 2.wav"), &late(200), &wav);
    let finish = |args: &[&str]| -> Output {
        let mut meek = Command::new(env!("CARGO_BIN_EXE_meek"));
        meek.current_dir(&dir).env("MEEK_HOME", dir.join("home")).arg("finish");
        meek.args(args).output().expect("run meek")
    };
    let said = |out: &Output| {
        let words = [&out.stderr, &out.stdout].map(|x| String::from_utf8_lossy(x).into_owned()).concat();
        assert!(out.status.success(), "{words}");
        words
    };
    let read = |name: &str| std::fs::read(dir.join(name)).unwrap_or_else(|e| panic!("{name}: {e}"));

    let words = said(&finish(&[
        "song",
        "--full",
        "full.wav",
        "--inst",
        "off.wav",
        "--vocal",
        "take:1.wav",
    ]));
    let missing = format!("you don't: 0:{:02} to", phrases[3].0 as usize);
    assert!(words.contains(&missing), "no '{missing}' in: {words}");
    assert!(!words.contains("moved"), "20 ms late is how it was sung: {words}");
    let song = load(Path::new(&dir.join("song finished.wav")));
    assert!(song.len() >= off.len(), "all of the off-vocal is there");
    let (is, should) = (loudness(&song), loudness(&full));
    assert!((is - should).abs() < 0.3, "{is} LUFS instead of {should}");
    let peak = song.0.iter().flatten().fold(0f32, |top, x| top.max(x.abs()));
    assert!(peak <= 10f32.powf(-1.0 / 20.0) + 1e-4, "a peak of {peak}");

    // The song is known now. Its first finished song is not touched.
    let first = read("song finished.wav");
    let words = said(&finish(&["song", "--vocal", "take 2.wav", "--no-eq"]));
    assert!(words.contains("moved by -200 ms"), "{words}");
    assert!(words.contains("\n  tone\n"), "without an eq the tone stays off: {words}");
    assert!(!read("song finished 2.wav").is_empty());
    let refused = finish(&["song", "--vocal", "take 2.wav", "--out", "song finished.wav"]);
    assert!(
        !refused.status.success() && read("song finished.wav") == first,
        "a song was written over"
    );

    // An off-vocal that is quieter than the one in the song ends up as loud as that one.
    said(&finish(&[
        "again",
        "--full",
        "full.wav",
        "--inst",
        "quiet off.wav",
        "--vocal",
        "take:1.wav",
    ]));
    let again = load(Path::new(&dir.join("again finished.wav")));
    let apart = level(&mix(&song, &Audio(again.0.map(|side| side.iter().map(|x| -x).collect()))));
    assert!(apart < level(&song) - 20.0, "{apart} dB between the two");
    std::fs::remove_dir_all(&dir).expect("cleaned up");
}
