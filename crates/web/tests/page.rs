//! What the page gets when it calls the module, against meek's own answers. There is one desk per module, so
//! this is one test.
#![allow(unsafe_code)]

#[path = "../../core/tests/common/mod.rs"]
mod common;

use common::{SONG, mix, reverb, scale};
use meek_core::chain::{Block, Chain, Does};
use meek_core::dsp::{Audio, SR};
use meek_core::features::{profile, track};
use meek_core::mixer::{Checked, Comp, Rig, Settings, impulse};
use meek_core::recipe::Unit;
use meek_core::sections::Section;
use meek_web::{ask, floats, floats_len, input, open, text, text_len};
use serde::Serialize;
use serde_json::{Value, json};

fn call(door: extern "C" fn() -> u32, message: &[u8]) -> Result<(Value, Vec<f32>), String> {
    let at = input(message.len());
    unsafe { std::ptr::copy_nonoverlapping(message.as_ptr(), at, message.len()) };
    let fine = door() == 1;
    let said = unsafe { std::slice::from_raw_parts(text(), text_len()) };
    let curves = unsafe { std::slice::from_raw_parts(floats(), floats_len()) }.to_vec();
    if fine {
        Ok((serde_json::from_slice(said).expect("json"), curves))
    } else {
        Err(String::from_utf8_lossy(said).into_owned())
    }
}

/// What meek says, read back from text like everything the page gets.
fn as_text(x: &impl Serialize) -> Value {
    serde_json::from_slice(&serde_json::to_vec(x).expect("text")).expect("json")
}

fn question(q: &Value) -> Result<(Value, Vec<f32>), String> {
    call(ask, q.to_string().as_bytes())
}

#[test]
fn the_page_gets_meeks_own_answers() {
    assert_eq!(question(&json!({ "ask": "recipe" })).err().as_deref(), Some("open a rig first"));
    assert_eq!(call(open, b"RIFF, not a rig").err().as_deref(), Some("not a meek rig"));

    let quiet = scale(&SONG.vocal, -6.0);
    let checked = Checked {
        bleed: -120.0,
        bleed_bands: vec![-120.0; 24],
        lag_ms: 0.0,
        corr: 1.0,
    };
    let theirs = track(&SONG.vocal, true).k;
    let mut original = SONG.reference.clone();
    let part = |start: f64, end: f64, name: &str| Section(start, end, name.into(), 0.0);
    let sections = vec![
        part(0.0, 15.0, "Verse"),
        part(15.0, 30.0, "Chorus"),
        part(30.0, 39.0, "Verse"),
        part(39.0, 40.0, "End"),
    ];
    original.sections = sections.clone();
    let rig = Rig::new(&quiet, track(&quiet, true), SONG.it.clone(), theirs, original, checked.clone());
    let bytes = rig.to_bytes().expect("rig");
    let (about, original) = call(open, &bytes).expect("open");
    let rig = Rig::from_bytes(&bytes).expect("rig");
    assert_eq!((&about["frames"], original.len()), (&json!(rig.frames()), rig.frames()));

    let recipe = question(&json!({ "ask": "recipe" })).expect("recipe").0;
    assert_eq!(recipe, as_text(&rig.targets().expect("targets")));
    assert!((recipe["level"].as_f64().expect("level") - 6.0).abs() < 0.3, "{recipe}");

    let bare = Settings::default();
    let (played, curves) = question(&json!({ "ask": "play", "settings": bare })).expect("play");
    assert!(
        played["report"] == as_text(&rig.report(&bare).expect("report")),
        "the page's report must be meek's"
    );
    let frames = played["frames"].as_u64().expect("frames") as usize;
    let (gain, rest) = curves.split_at(curves.len() - 3 * frames);
    let take = rig.play(&bare);
    let meter = &take.meters[0];
    assert_eq!(gain.len(), take.gain.len());
    assert_eq!(
        rest[frames..],
        [&meter.heard[..], &meter.reduction].concat(),
        "yours, then what the compressor hears, then what it takes off"
    );
    assert!(
        gain.iter().all(|&g| (g - 1.0).abs() < 1e-6),
        "nothing is on, so nothing is turned down"
    );

    let loudest = rest[frames..2 * frames].iter().copied().fold(f32::MIN, f32::max);
    let squeezed = Settings {
        comp: Some(Comp {
            threshold: (f64::from(loudest) - 12.0).round(),
            ratio: 4.0,
        }),
        ..Settings::default()
    };
    let curves = question(&json!({ "ask": "play", "settings": squeezed })).expect("play").1;
    let taken = rig.play(&squeezed).meters.remove(0).reduction;
    assert!(taken.iter().any(|&g| g < -3.0), "the compressor hardly worked");
    assert_eq!(curves[curves.len() - frames..], taken, "what the compressor takes off");

    let solved = question(&json!({ "ask": "solve", "settings": bare, "unit": "level" }))
        .expect("solve")
        .0;
    let five = Chain::from(&bare);
    let level = rig.solve(&five, Unit::Level.id(), None).expect("solve");
    assert_eq!(solved, as_text(&Settings::from(five.with(level))));

    // Any other chain goes the same ways, and says whose curves are whose.
    let block = |id: u32, comp: Option<Comp>| Block {
        id,
        on: true,
        lock: false,
        own: Vec::new(),
        does: comp.map_or_else(|| Does::Eq { bands: Vec::new() }, Does::Comp),
    };
    let mut chain = Chain::from(&squeezed);
    chain.steps.extend([block(6, None), block(7, squeezed.comp.clone())]);
    let (about, curves) = question(&json!({ "ask": "play", "chain": chain })).expect("play");
    let take = rig.play(&chain);
    assert_eq!(about["comps"], json!([2, 7]));
    assert_eq!(about["rests"], json!([1, 6, 3, 4, 5]), "all but the two compressors");
    let last = &take.meters[1];
    assert_eq!(curves[curves.len() - 2 * frames..], [&last.heard[..], &last.reduction].concat());
    let solved = question(&json!({ "ask": "solve", "chain": chain, "id": 7 })).expect("solve").0;
    assert_eq!(solved, as_text(&rig.solve(&chain, 7, None).expect("solve")));
    let solved = question(&json!({ "ask": "solve", "chain": chain, "kind": "comp" }))
        .expect("solve")
        .0;
    assert_eq!(solved, as_text(&rig.solve_open(&chain, Unit::Comp, None).expect("solve")));
    let matched = question(&json!({ "ask": "recipe", "chain": chain })).expect("recipe").0;
    assert_eq!(matched, as_text(&rig.matched(&chain, None).expect("matched")));

    // With values for a part come the ways that each block is set, and when. The curves stay the song's, whichever part is read.
    assert!(about.get("plays").is_none() && about.get("lost").is_none());
    let mut parted = as_text(&chain);
    let own = |part: &str, set: Value| json!({ "part": part, "set": set });
    let usual = as_text(&chain.sends[0].does)["set"].clone();
    parted["sends"][0]["own"] = json!([
        own("Verse", json!({ "send": -9.0, "decay": 0.9 })),
        own("Bridge", json!({ "send": -3.0 }))
    ]);
    parted["sends"][0]["own"][0]["auto"] = json!(["send"]);
    parted["steps"][1]["own"] = json!([own("Chorus", json!({ "ratio": 1.0 }))]);
    let whole = question(&json!({ "ask": "play", "chain": parted })).expect("play");
    let any: Chain = serde_json::from_value(parted.clone()).expect("a chain");
    assert_eq!(as_text(&any), parted, "a chain comes back as it was sent");
    let rows = whole.0["plays"].as_array().expect("plays");
    let row = |n: usize, key: &str| rows[n][key].clone();
    let short = |n: usize| json!([row(n, "id"), row(n, "kind"), row(n, "part"), row(n, "works")]);
    let all: Vec<Value> = (0..rows.len()).map(short).collect();
    let expected = json!([
        [1, "eq", null, false],
        [6, "eq", null, false],
        [3, "verb", null, false],
        [3, "verb", "Verse", true],
        [4, "echo", null, false],
    ]);
    assert_eq!(json!(all), expected);
    assert_eq!(row(2, "set"), usual);
    assert_eq!(
        (&row(3, "set")["decay"], &row(3, "set")["high_cut"]),
        (&json!(0.9), &usual["high_cut"])
    );
    let times = |n: usize| -> Vec<[f64; 2]> { serde_json::from_value(row(n, "at")).expect("times") };
    let near = |a: &[[f64; 2]], b: &[[f64; 2]]| {
        a.len() == b.len() && a.as_flattened().iter().zip(b.as_flattened()).all(|(a, b)| (a - b).abs() < 2.0)
    };
    assert!(near(&times(3), &[[0.0, 15.0], [30.0, 39.0]]), "{:?}", times(3));
    assert!(
        times(2)[0][0] == times(3)[0][1] && near(&times(0), &[[0.0, 40.0]]),
        "{:?} {:?}",
        times(2),
        times(0)
    );
    assert_eq!((&whole.0["rests"], &whole.0["lost"]), (&json!([1, 6, 4, 5]), &json!(["Bridge"])));
    let verse = question(&json!({ "ask": "play", "chain": parted, "part": "Verse" })).expect("play");
    let there = rig.within("Verse").expect("a verse");
    assert_eq!(
        verse.0["report"],
        as_text(&there.compare(&any, &there.read(&rig.play(&any)).expect("read")).expect("report"))
    );
    assert_ne!(verse.0["report"], whole.0["report"]);
    assert_eq!(verse.1, whole.1);

    // A match of all the song may give parts their own values if it is asked to, and one of a part sets only that part. An echo that
    // is on in the verse alone is read by the verse.
    let mut parted = any.clone();
    parted.sends[1].own = serde_json::from_value(json!([own("Verse", json!({ "level": -9.0 }))])).expect("own");
    let said = question(&json!({ "ask": "play", "chain": parted, "whole": true })).expect("play").0;
    assert_eq!(said["report"]["delay"], as_text(&rig.report(&parted).expect("report").delay));
    assert_ne!(said["report"]["delay"], whole.0["report"]["delay"]);
    let by_part = rig.matched_by_part(&parted).expect("matched");
    let in_verse = rig.matched(&parted, Some("Verse")).expect("matched");
    // The verse's send came from such a match, so every match sets it anew.
    assert!(by_part == rig.matched(&parted, None).expect("matched") && in_verse != by_part);
    let blocks = |all: Vec<Block>| as_text(&all);
    for (asked, answer) in [
        (json!({ "ask": "recipe", "parts": true }), as_text(&by_part)),
        (json!({ "ask": "recipe", "part": "Verse" }), as_text(&in_verse)),
        (
            json!({ "ask": "solve", "kind": "verb", "parts": true }),
            blocks(rig.solve_open_by_part(&parted, Unit::Room).expect("solve")),
        ),
        (
            json!({ "ask": "solve", "kind": "comp", "part": "Verse" }),
            blocks(rig.solve_open(&parted, Unit::Comp, Some("Verse")).expect("solve")),
        ),
        (
            json!({ "ask": "solve", "id": 3, "parts": true }),
            as_text(&rig.solve_by_part(&parted, 3).expect("solve")),
        ),
        (
            json!({ "ask": "solve", "id": 5, "part": "Verse" }),
            as_text(&rig.solve(&parted, 5, Some("Verse")).expect("solve")),
        ),
    ] {
        let mut asked = asked;
        asked["chain"] = as_text(&parted);
        assert_eq!(question(&asked).expect("an answer").0, answer, "{}", asked["ask"]);
    }

    let mut twice = chain.clone();
    twice.steps.push(block(7, None));

    // What doesn't fit together is refused, and meek says what would.
    let refused = [
        (json!({ "ask": "play", "chain": twice }), "two blocks have the same id"),
        (json!({ "ask": "play" }), "`settings` or a `chain`"),
        (json!({ "ask": "play", "settings": bare, "chain": chain }), "not about both"),
        (json!({ "ask": "recipe", "part": "Verse" }), "only a `chain`"),
        (json!({ "ask": "solve", "settings": bare }), "which `unit`"),
        (
            json!({ "ask": "solve", "settings": bare, "unit": "eq", "part": "Verse" }),
            "nothing else",
        ),
        (json!({ "ask": "recipe", "parts": true }), "only a `chain`"),
        (
            json!({ "ask": "recipe", "chain": chain, "part": "Verse", "parts": true }),
            "not for both",
        ),
        (
            json!({ "ask": "solve", "chain": chain, "id": 3, "part": "Verse", "parts": true }),
            "not for both",
        ),
        (
            json!({ "ask": "solve", "settings": bare, "unit": "eq", "parts": true }),
            "nothing else",
        ),
        (json!({ "ask": "solve", "chain": chain }), "by its `id`, or a `kind`"),
        (json!({ "ask": "solve", "chain": chain, "id": 7, "kind": "comp" }), "not both"),
        (json!({ "ask": "sing" }), "sing"),
        (json!({ "ask": "play", "settings": bare, "part": "Verse" }), "only a `chain`"),
        (
            json!({ "ask": "play", "chain": chain, "part": "Verse 3" }),
            "no part called Verse 3. It has Verse, Chorus, End",
        ),
        (json!({ "ask": "play", "chain": chain, "part": "End" }), "you sing no line in End"),
    ];
    for (asked, said) in refused {
        let why = question(&asked).expect_err(said);
        assert!(why.contains(said), "{asked}: {why}");
    }
    // So is what doesn't fit in a part, with the block and the part.
    let wrong = [
        (
            "/sends/0",
            json!([own("Verse", json!({ "sned": -9.0 }))]),
            "block 3 in Verse: unknown field `sned`",
        ),
        ("/sends/0", json!([own("Verse", json!({})), own("Verse", json!({}))]), "there twice"),
        ("/fader", json!([own("Verse", json!({ "moves": [] }))]), "the whole song's"),
        ("/sends/1", json!([{ "part": "Verse", "auto": ["level"] }]), "`auto` names level"),
    ];
    for (at, own, said) in wrong {
        let mut chain = as_text(&chain);
        chain.pointer_mut(at).expect("a place for it")["own"] = own;
        let why = question(&json!({ "ask": "play", "chain": chain })).expect_err(said);
        assert!(why.contains(said), "{said}: {why}");
    }
    // One wrong letter, and a knob would count as one at rest.
    let wrong = [
        ("/steps/0/set", "bnads"),
        ("/steps/1/set", "treshold"),
        ("/sends/0/set", "sned"),
        ("/sends/1/set", "levle"),
        ("/fader/set", "moevs"),
        ("/fader", "lokc"),
    ];
    for (at, name) in wrong {
        let mut chain = as_text(&chain);
        chain.pointer_mut(at).expect("a place for it")[name] = json!(1);
        let why = question(&json!({ "ask": "play", "chain": chain })).expect_err(name);
        assert!(why.contains(name), "{name}: {why}");
    }
    let band = json!([{ "kind": "bell", "freq": 500.0, "gain": 3.0, "bw": 1.0, "wdith": 2.0 }]);
    for (at, value, name) in [("eq", band, "wdith"), ("dealy", json!(null), "dealy")] {
        let mut five = as_text(&bare);
        five[at] = value;
        let why = question(&json!({ "ask": "play", "settings": five })).expect_err(name);
        assert!(why.contains(name), "{name}: {why}");
    }

    let room = json!({ "decay": 1.0, "send": -10.0, "high_cut": 6000.0, "low_cut": 200.0, "width": 1.0 });
    let noise = |seed: Option<u32>| {
        let asked = json!({ "ask": "impulse", "room": room, "seed": seed.unwrap_or(0) });
        let asked = if seed.is_some() {
            asked
        } else {
            json!({ "ask": "impulse", "room": room })
        };
        question(&asked).expect("impulse").1
    };
    let sides = noise(None);
    assert_eq!(sides, impulse(&serde_json::from_value(room.clone()).expect("room"), 0).concat());
    // Two reverbs have nothing in common, or they would add up as one.
    let shared = |a: &[f32], b: &[f32]| a.iter().zip(b).map(|(a, b)| f64::from(a * b)).sum::<f64>();
    let alike = |a: &[f32], b: &[f32]| shared(a, b) / (shared(a, a) * shared(b, b)).sqrt();
    let others: Vec<Vec<f32>> = [6, 7, 8, 4_000_000_000].map(|seed| noise(Some(seed))).into();
    for (n, other) in others.iter().enumerate() {
        let others = others[..n].iter().chain([&sides]);
        let most = others.map(|x| alike(x, other).abs()).fold(0.0, f64::max);
        assert!(most < 0.1, "{most}");
    }

    assert_eq!(question(&json!({ "ask": "recipe" })).expect("still open").0, recipe);

    // The same song with a reverb that only the chorus has. Whoever asks for `parts` gets it there alone, and no one else does.
    let only = |chorus: bool| {
        let here = |(s, x): (usize, &f32)| if (15 * SR..30 * SR).contains(&s) == chorus { *x } else { 0.0 };
        Audio(SONG.vocal.0.each_ref().map(|side| side.iter().enumerate().map(here).collect()))
    };
    let stem = track(&mix(&only(false), &reverb(&only(true), 2.0, -7.0, 1, 0.0)), true);
    let mut original = profile(&stem, &SONG.it, -120.0, None, None).expect("the original");
    original.sections = sections;
    let rig = Rig::new(&quiet, track(&quiet, true), SONG.it.clone(), stem.k, original, checked);
    call(open, &rig.to_bytes().expect("rig")).expect("open");
    let matched = |chain: &Value, parts: bool| {
        let asked = json!({ "ask": "recipe", "chain": chain, "parts": parts });
        question(&asked).expect("a match").0
    };
    let usual = as_text(&Chain::usual());
    let (given, plain) = (matched(&usual, true), matched(&usual, false));
    let own = |chain: &Value| chain["sends"][0].get("own").cloned();
    assert!(own(&given).is_some() && own(&plain).is_none(), "{given}\n{plain}");
    assert_eq!(matched(&given, false), given);
}
