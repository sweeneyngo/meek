//! What the page gets when it calls the module, against meek's own answers. There is one desk per module, so
//! this is one test.
#![allow(unsafe_code)]

#[path = "../../core/tests/common/mod.rs"]
mod common;

use common::{SONG, scale};
use meek_core::chain::{Block, Chain, Does};
use meek_core::features::track;
use meek_core::mixer::{Checked, Comp, Rig, Settings, impulse};
use meek_core::recipe::Unit;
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
    let rig = Rig::new(
        &quiet,
        track(&quiet, true),
        SONG.it.clone(),
        theirs,
        SONG.reference.clone(),
        checked,
    );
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
        (json!({ "ask": "solve", "chain": chain }), "by its `id`, or a `kind`"),
        (json!({ "ask": "solve", "chain": chain, "id": 7, "kind": "comp" }), "not both"),
        (json!({ "ask": "sing" }), "sing"),
    ];
    for (asked, said) in refused {
        let why = question(&asked).expect_err(said);
        assert!(why.contains(said), "{asked}: {why}");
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
}
