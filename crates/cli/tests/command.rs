mod mixing;

use std::path::Path;
use std::process::{Command, Output};

use meek_core::dsp::{Audio, SR};
use mixing::common::{Rng, breath, mix, reverb, shaped_noise, synth_song};
use mixing::{save, strip};
use serde_json::Value;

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
    let shown = help(false)
        .replace(env!("CARGO_PKG_VERSION"), "VERSION")
        .replace("Usage: meek.exe ", "Usage: meek ");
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

fn meek(dir: &Path, args: &[&str]) -> Output {
    let mut meek = Command::new(env!("CARGO_BIN_EXE_meek"));
    meek.current_dir(dir).env("MEEK_HOME", dir.join("home"));
    meek.args(args).output().expect("run meek")
}

fn words(out: &Output) -> String {
    [&out.stderr, &out.stdout].map(|x| String::from_utf8_lossy(x).into_owned()).concat()
}

fn said(out: &Output) -> String {
    assert!(out.status.success(), "{}", words(out));
    words(out)
}

/// A take that is hard to read is still placed, and its faults are told with what was measured.
#[test]
fn a_rough_take_is_checked_and_its_faults_are_told() {
    let dir = tempfile::tempdir().expect("a folder");
    let dir = dir.path();
    let (off, tone, phrases) = synth_song(40.0, 7);
    let dry = mix(&tone, &breath(&tone));
    let full = mix(&off, &reverb(&strip(&dry), 1.4, -12.0, 1, -4.0));
    let wav = ["-c:a", "pcm_f32le"];
    save(&dir.join("full.wav"), &full, &wav);
    save(&dir.join("off.wav"), &off, &wav);
    // Too loud for its file, only on the left, in a room with a fan, and stopped a second into the last line.
    let noisy = mix(&dry, &shaped_noise(&mut Rng::new(5), 40.0, 0.0, 0.004));
    let peak = noisy.0[0].iter().fold(0f32, |top, x| top.max(x.abs()));
    let stop = ((phrases.last().expect("a line").0 + 1.0) * SR as f64) as usize;
    let left: Vec<f32> = noisy.0[0][..stop].iter().map(|x| (1.5 * x / peak).clamp(-1.0, 1.0)).collect();
    save(&dir.join("rough.wav"), &Audio([left, vec![0.0; stop]]), &wav);
    save(&dir.join("mix.wav"), &mix(&off, &dry), &wav);

    let parts = "0:00 Start, 0:20 Rest";
    let measured = ["reference", "song", "--full", "full.wav", "--inst", "off.wav", "--sections", parts];
    said(&meek(dir, &measured));
    let told = said(&meek(dir, &["check", "song", "--vocal", "rough.wav"]));
    for what in ["only on one side", "clipped in", "in the middle of a note at 0:", "Rest"] {
        assert!(told.contains(what), "no '{what}' in: {told}");
    }
    let check = std::fs::read(dir.join("home/songs/song/check.json")).expect("the last check");
    let found = &serde_json::from_slice::<Value>(&check).expect("a check")["found"];
    assert!(found["noise"].is_number() && found["leaks"] == false, "{found}");
    // A whole mix passed as a voice is told apart, and read as one when it is called one.
    let told = said(&meek(dir, &["check", "song", "--vocal", "mix.wav"]));
    assert!(told.contains("the song's music is in mix.wav"), "{told}");
    let told = said(&meek(dir, &["check", "song", "--mix", "mix.wav"]));
    assert!(!told.contains("the song's music is in"), "{told}");
    let list = said(&meek(dir, &["baseline"]));
    assert!(list.contains("song") && list.contains("yours"), "{list}");
}
