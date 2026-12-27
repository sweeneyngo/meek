mod mixing;

use std::path::Path;
use std::process::{Command, Output};

use meek_core::chain::Chain;
use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR};
use meek_core::last::loudness;
use meek_core::mixer::Rig;
use mixing::common::{Rng, breath, eq, mix, reverb, scale, shaped_noise, synth_song, synth_song_moved};
use mixing::{load, save, strip};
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
    let (_, higher, _) = synth_song_moved(40.0, 7, 3.0);
    let higher = mix(&higher, &breath(&higher));
    let late = |voice: &Audio, ms: usize| {
        let side = |side: &Vec<f32>| {
            let mut sung = side.clone();
            sung[gap[0]..gap[1]].fill(0.0);
            [vec![0.0; ms * SR / 1000], sung].concat()
        };
        scale(&Audio(voice.0.each_ref().map(side)), -9.0)
    };
    let wav = ["-c:a", "pcm_f32le"];
    save(&dir.join("full.wav"), &full, &wav);
    save(&dir.join("off.wav"), &off, &wav);
    save(&dir.join("quiet off.wav"), &scale(&off, -6.0), &wav);
    save(&dir.join("take:1.wav"), &late(&dry, 20), &wav);
    save(&dir.join("take 2.wav"), &late(&higher, 200), &wav);
    let finish = |args: &[&str]| meek(&dir, &[&["finish"], args].concat());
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
    assert!(!words.contains("half tones"), "this one is in the right key: {words}");
    assert!(!words.contains("moved"), "20 ms late is how it was sung: {words}");
    assert!(!words.contains("older meek"), "it was measured just now: {words}");
    let song = load(Path::new(&dir.join("song finished.wav")));
    assert!(song.len() >= off.len(), "all of the off-vocal is there");
    let (is, should) = (loudness(&song), loudness(&full));
    assert!((is - should).abs() < 0.3, "{is} LUFS instead of {should}");
    let peak = song.0.iter().flatten().fold(0f32, |top, x| top.max(x.abs()));
    assert!(peak <= 10f32.powf(-1.0 / 20.0) + 1e-4, "a peak of {peak}");

    // The song is known now. Its first finished song is not touched.
    let first = read("song finished.wav");
    // Notes that are older than the original's voice are of another one, which an older meek has measured this in place of.
    let notes = std::fs::File::create(dir.join("home/songs/song/notes.bin")).expect("other notes");
    notes.set_modified(std::time::UNIX_EPOCH).expect("from before");
    let words = said(&finish(&["song", "--vocal", "take 2.wav", "--no-eq"]));
    assert!(
        words.contains("moved by -200 ms") && words.contains("have to be 3 half tones higher, or 9 lower"),
        "{words}"
    );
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
    let between = |a: &Audio, b: &Audio| level(&mix(a, &Audio(b.0.each_ref().map(|side| side.iter().map(|x| -x).collect()))));
    let apart = between(&song, &again);
    assert!(apart < level(&song) - 20.0, "{apart} dB between the two");

    // An older meek knows only one number for that. This one writes it down too, and it still counts once the original is gone.
    let kept = dir.join("home/songs/again/reference.json");
    let mut older: Value = serde_json::from_slice(&std::fs::read(&kept).expect("a song")).expect("a song");
    let meta = older["meta"].as_object_mut().expect("what is known of the song");
    // What was read before meek looked where the music moves doesn't count, or such a song would never move.
    let music = meta["music"].as_object_mut().expect("the level of its music");
    assert!(music.remove("moves").is_some() && music.insert("sung".into(), 0.0.into()).is_some());
    // Nor did it listen between the words. Whoever finishes such a song is told how to hear its reverb better.
    assert!(older["profile"].as_object_mut().and_then(|p| p.remove("whole")).is_some());
    std::fs::write(&kept, older.to_string()).expect("an older song");
    std::fs::remove_file(dir.join("full.wav")).expect("no original");
    let words = said(&finish(&["again", "--vocal", "take:1.wav"]));
    let how = "measure it again to hear its reverb better: meek reference 'again' --full '";
    assert!(words.contains(how), "no '{how}' in: {words}");
    let older = load(Path::new(&dir.join("again finished 2.wav")));
    let apart = between(&again, &older);
    assert!(apart < level(&song) - 20.0, "{apart} dB from what it was");
    std::fs::remove_dir_all(&dir).expect("cleaned up");
}

/// A person gives meek a rough take, and files that aren't what they are given as.
#[test]
fn a_rough_take_is_told_and_a_wrong_file_is_refused() {
    let dir = std::env::temp_dir().join(format!("meek-wrong-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("a folder");
    let (mut off, tone, phrases) = synth_song(40.0, 7);
    // Nothing plays in the first second, so what a take leaves there can be heard.
    off.0.iter_mut().for_each(|side| side[..SR].fill(0.0));
    let dry = mix(&tone, &breath(&tone));
    let full = mix(&off, &reverb(&strip(&dry), 1.4, -12.0, 1, -4.0));
    let wav = ["-c:a", "pcm_f32le"];
    save(&dir.join("full.wav"), &full, &wav);
    save(&dir.join("off.wav"), &off, &wav);
    save(&dir.join("take.wav"), &dry, &wav);
    save(&dir.join("mix.wav"), &mix(&off, &dry), &wav);
    let (other_off, other_voice, _) = synth_song(40.0, 8);
    save(&dir.join("another song.wav"), &other_off, &wav);
    save(&dir.join("another voice.wav"), &other_voice, &wav);
    // Too loud for its file, only on the left, in a room with a fan, humming softly in the rests, and stopped a second into the last line.
    let mut noisy = mix(&dry, &shaped_noise(&mut Rng::new(5), 40.0, 0.0, 0.004));
    let at = |s: f64| (s * SR as f64) as usize;
    for two in phrases.windows(2) {
        let own = at(two[0].1 + 0.2)..at(two[1].0 - 0.25);
        let line = at(two[0].0 + 0.3);
        for (side, dry) in noisy.0.iter_mut().zip(&dry.0) {
            side[own.clone()]
                .iter_mut()
                .zip(&dry[line..])
                .for_each(|(x, sung)| *x += 0.25 * sung);
        }
    }
    let peak = noisy.0[0].iter().fold(0f32, |top, x| top.max(x.abs()));
    let last = phrases.last().expect("a line").0;
    let stop = ((last + 1.0) * SR as f64) as usize;
    let left: Vec<f32> = noisy.0[0][..stop].iter().map(|x| (1.5 * x / peak).clamp(-1.0, 1.0)).collect();
    save(&dir.join("rough.wav"), &Audio([left, vec![0.0; stop]]), &wav);

    let finish = |args: &[&str]| meek(&dir, &[&["finish"], args].concat());
    let refused = |args: &[&str], why: &str| {
        let out = finish(args);
        assert!(!out.status.success() && words(&out).contains(why), "no '{why}' in: {}", words(&out));
    };
    let new = |full, off, vocal| ["song", "--full", full, "--inst", off, "--vocal", vocal];
    refused(&new("off.wav", "full.wav", "take.wav"), "the voice is in the off-vocal");
    refused(&new("full.wav", "another song.wav", "take.wav"), "not the music of this original");
    refused(&["song", "--vocal", "take.wav"], "doesn't know 'song'");

    let told = said(&finish(&new("full.wav", "off.wav", "rough.wav")));
    for what in [
        "only on one side",
        "clipped in",
        "it is off in the longer rests",
        "in the middle of a note at 0:",
    ] {
        assert!(told.contains(what), "no '{what}' in: {told}");
    }
    // A check takes it in the same way, and both keep what only its file tells.
    let kept = || {
        let file = |name: &str| std::fs::read(dir.join("home/songs/song").join(name)).expect("a file of the song");
        let check: Value = serde_json::from_slice(&file("check.json")).expect("a check");
        (check["found"].clone(), file("vocal.wav"), check["profile"]["tail_early"].clone())
    };
    let finished = kept();
    let told = said(&meek(&dir, &["check", "song", "--vocal", "rough.wav"]));
    for what in ["only on one side", "clipped in", "in the middle of a note at 0:"] {
        assert!(told.contains(what), "no '{what}' in the check: {told}");
    }
    let (found, vocal, reverb) = kept();
    assert!(
        found == finished.0 && vocal == finished.1,
        "{found} after a check, {} after a finish",
        finished.0
    );
    let told = ["looked", "clipped", "aside", "cut_off", "nowhere"].map(|key| &found[key]);
    assert!(
        told[0] == true && told[1][0].is_number() && told[2] == "oneside" && told[3].is_number() && told[4] == false,
        "{found}"
    );
    // The fan is noise, and neither that nor the humming is a reverb.
    assert!(
        found["noise"].is_number() && found["leaks"] == false && reverb.as_f64().is_some_and(|x| x < -40.0),
        "{found}, a reverb of {reverb} dB"
    );
    // What a match is worked out from is the same take, without them too.
    let pack = std::fs::read(dir.join("home/songs/song/rig.bin")).expect("a pack");
    let rig = Rig::from_bytes(&pack).expect("a rig");
    let bare = rig.measure(&rig.play(&Chain::usual())).expect("a voice").space.tail_early;
    assert!(
        reverb.as_f64().is_some_and(|x| (x - bare).abs() < 0.5),
        "{bare} dB in a match, {reverb} in the check"
    );
    let song = load(&dir.join("song finished.wav"));
    let rest = song
        .0
        .iter()
        .flat_map(|side| &side[SR / 4..SR * 3 / 4])
        .fold(0f32, |top, x| top.max(x.abs()));
    assert!(rest < 1e-4, "the fan is still there before the first line: {rest}");
    refused(&["song", "--vocal", "mix.wav"], "in the finished song twice");
    // Nobody can tell a wrong take from one that is sung very freely. Whoever insists has it where it was rendered.
    refused(&["song", "--vocal", "another voice.wav"], "--anyway leaves it where it is");
    let insisted = said(&finish(&["song", "--vocal", "another voice.wav", "--anyway"]));
    assert!(!insisted.contains("moved") && !insisted.contains("you sing about"), "{insisted}");

    // The same files again, from another folder too, leave the song as it was set up, and other ones never take its place.
    let parts = "0:00 Start, 0:20 Rest";
    let set_up = ["reference", "song", "--full", "full.wav", "--inst", "off.wav", "--sections", parts];
    said(&meek(&dir, &set_up));
    std::fs::create_dir(dir.join("copies")).expect("a folder");
    for file in ["full.wav", "off.wav"] {
        std::fs::copy(dir.join(file), dir.join("copies").join(file)).expect("a copy");
    }
    said(&finish(&new("copies/full.wav", "copies/off.wav", "take.wav")));
    let kept = || std::fs::read_to_string(dir.join("home/songs/song/reference.json")).expect("the song");
    // What it leaves of a tone it doesn't call as close as can be a moment later.
    let shelf = Band {
        kind: Kind::HighShelf,
        freq: 4000.0,
        gain: -10.0,
        bw: 1.0,
    };
    save(&dir.join("dull.wav"), &eq(&dry, &[shelf]), &wav);
    let told = said(&finish(&["song", "--vocal", "dull.wav"]));
    assert!(
        told.contains("under the original from 4 kHz") && told.contains("can tell, but for your tone"),
        "{told}"
    );
    let before = kept();
    assert!(before.contains("Rest"), "the named parts are gone");
    assert!(!before.contains("copies"), "it left files that are still there");
    refused(&new("take.wav", "another song.wav", "take.wav"), "from other files");
    assert!(kept() == before);
    std::fs::rename(dir.join("another song.wav"), dir.join("off.wav")).expect("another off-vocal with the old name");
    refused(&["song", "--vocal", "take.wav"], "is not the one that 'song' was measured with");
    std::fs::remove_dir_all(&dir).expect("cleaned up");
}
