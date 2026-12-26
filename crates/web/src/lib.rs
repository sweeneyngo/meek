//! meek's own measurements and recipes, for the page. `crates/cli` measures the vocal once and sends the
//! page a rig; the page asks this what each turn of a knob would change, so it never has rules of its own.
//!
//! To call it: write a message where `input` says, call `open` or `ask`, then read `text` (JSON, or what
//! went wrong if the call returned 0) and `floats`.
#![allow(unsafe_code)]

use std::sync::{Mutex, MutexGuard, PoisonError};

use meek_core::chain::Chain;
use meek_core::mixer::{Rig, Room, Settings, impulse};
use meek_core::recipe::Unit;
use meek_core::stats::db;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

struct Desk {
    input: Vec<u8>,
    rig: Option<Rig>,
    text: Vec<u8>,
    floats: Vec<f32>,
}

static DESK: Mutex<Desk> = Mutex::new(Desk {
    input: Vec::new(),
    rig: None,
    text: Vec::new(),
    floats: Vec::new(),
});

/// A question is about meek's five blocks as `settings`, or about any `chain`, and the answer comes in the same shape. What
/// doesn't fit together is refused in words that say what does, and so is a field that meek doesn't know.
#[derive(Deserialize)]
#[serde(tag = "ask", rename_all = "lowercase", deny_unknown_fields)]
enum Ask {
    Recipe {
        chain: Option<Chain>,
        part: Option<String>,
    },
    Solve(What),
    /// `whole` leaves out what only one part has, which takes the longest.
    Play {
        settings: Option<Settings>,
        chain: Option<Chain>,
        #[serde(default)]
        whole: bool,
    },
    /// Every `seed` has a noise of its own. Without one it is that of meek's own reverb.
    Impulse {
        room: Room,
        #[serde(default)]
        seed: u32,
    },
}

/// What to set, with the others as they are: one `unit` of the five, the block of a chain that has this `id`, or all of a `kind`
/// that a match would set.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct What {
    settings: Option<Settings>,
    unit: Option<Unit>,
    chain: Option<Chain>,
    id: Option<u32>,
    kind: Option<Unit>,
    part: Option<String>,
}

enum About {
    Five(Settings),
    Any(Chain),
}

/// One of the two, and a chain only if meek can play it.
fn about(settings: Option<Settings>, chain: Option<Chain>) -> Result<About, String> {
    match (settings, chain) {
        (Some(settings), None) => Ok(About::Five(settings)),
        (None, Some(chain)) => chain.check().map(|()| About::Any(chain)),
        (Some(_), Some(_)) => Err("ask about `settings` or about a `chain`, not about both".into()),
        (None, None) => Err("say what to ask about: `settings` or a `chain`".into()),
    }
}

type Answer = Result<(Value, Vec<f32>), String>;

fn text_of(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn in_db(power: &[f32]) -> impl Iterator<Item = f32> {
    power.iter().map(|&p| db(f64::from(p)) as f32)
}

/// The curves one after the other: the gain by the millisecond, then by the frame your loudness, and for each compressor what
/// it hears and what it takes off. A chain can have any number of those, so `comps` says whose they are, by id. `rests` are the
/// blocks that change nothing the way they are set, whether they are on or off.
fn play(rig: &Rig, about: About, whole: bool) -> Answer {
    let (chain, is_any) = match about {
        About::Five(settings) => (Chain::from(&settings), false),
        About::Any(chain) => (chain, true),
    };
    let take = rig.play(&chain);
    let yours = if whole { rig.read(&take)? } else { rig.measure(&take)? };
    let tone = json!({ "orig": rig.reference.tone, "yours": yours.tone });
    let mut answer = json!({ "report": rig.compare(&yours), "tone": tone, "frames": take.track.k.len() });
    if is_any {
        answer["comps"] = take.meters.iter().map(|m| m.id).collect();
        answer["rests"] = chain.blocks().filter(|b| b.does.rests()).map(|b| b.id).collect();
    }
    let mut curves = take.gain;
    curves.extend(in_db(&take.track.k));
    for meter in take.meters {
        curves.extend(meter.heard);
        curves.extend(meter.reduction);
    }
    Ok((answer, curves))
}

fn recipe(rig: &Rig, chain: Option<Chain>, part: Option<&str>) -> Answer {
    match (chain, part) {
        (Some(chain), part) => {
            chain.check()?;
            said(rig.matched(&chain, part)?)
        }
        (None, None) => said(rig.targets()?),
        (None, Some(_)) => Err("only a `chain` can be matched in one `part`".into()),
    }
}

/// Settings come back as a whole, and of a chain only what was set.
fn solve(rig: &Rig, what: What) -> Answer {
    let part = what.part.as_deref();
    match (about(what.settings, what.chain)?, what.unit, what.id, what.kind) {
        (About::Five(settings), Some(unit), None, None) if part.is_none() => {
            let five = Chain::from(&settings);
            let block = rig.solve(&five, unit.id(), None)?;
            said(Settings::from(five.with(block)))
        }
        (About::Any(chain), None, Some(id), None) => said(rig.solve(&chain, id, part)?),
        (About::Any(chain), None, None, Some(kind)) => said(rig.solve_open(&chain, kind, part)?),
        (About::Five(_), ..) => Err("with `settings`, say which `unit` to set, and nothing else".into()),
        (About::Any(_), ..) => Err("with a `chain`, say what to set: one block by its `id`, or a `kind`, and not both".into()),
    }
}

fn said(x: impl Serialize) -> Answer {
    serde_json::to_value(x).map(|v| (v, Vec::new())).map_err(text_of)
}

impl Desk {
    fn open(&mut self) -> Answer {
        let rig = Rig::from_bytes(&self.input)?;
        let answer = (json!({ "frames": rig.frames() }), in_db(&rig.original).collect());
        self.rig = Some(rig);
        Ok(answer)
    }

    fn ask(&mut self) -> Answer {
        let ask: Ask = serde_json::from_slice(&self.input).map_err(text_of)?;
        let rig = self.rig.as_ref().ok_or("open a rig first");
        match ask {
            Ask::Recipe { chain, part } => recipe(rig?, chain, part.as_deref()),
            Ask::Solve(what) => solve(rig?, what),
            Ask::Play { settings, chain, whole } => play(rig?, about(settings, chain)?, whole),
            Ask::Impulse { room, seed } => Ok((Value::Null, impulse(&room, seed).concat())),
        }
    }

    fn reply(&mut self, answer: Answer) -> u32 {
        self.input = Vec::new();
        let fine = answer.is_ok();
        let (text, floats) = answer.map_or_else(|e| (e, Vec::new()), |(v, f)| (v.to_string(), f));
        self.text = text.into_bytes();
        self.floats = floats;
        u32::from(fine)
    }
}

fn desk() -> MutexGuard<'static, Desk> {
    DESK.lock().unwrap_or_else(PoisonError::into_inner)
}

#[unsafe(no_mangle)]
pub extern "C" fn input(len: usize) -> *mut u8 {
    let mut desk = desk();
    desk.input = vec![0; len];
    desk.input.as_mut_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn open() -> u32 {
    let mut desk = desk();
    let answer = desk.open();
    desk.reply(answer)
}

#[unsafe(no_mangle)]
pub extern "C" fn ask() -> u32 {
    let mut desk = desk();
    let answer = desk.ask();
    desk.reply(answer)
}

#[unsafe(no_mangle)]
pub extern "C" fn text() -> *const u8 {
    desk().text.as_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn text_len() -> usize {
    desk().text.len()
}

#[unsafe(no_mangle)]
pub extern "C" fn floats() -> *const f32 {
    desk().floats.as_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn floats_len() -> usize {
    desk().floats.len()
}
