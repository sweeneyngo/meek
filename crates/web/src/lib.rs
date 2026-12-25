//! meek's own measurements and recipes, for the page. `crates/cli` measures the vocal once and sends the
//! page a rig; the page asks this what each turn of a knob would change, so it never has rules of its own.
//!
//! To call it: write a message where `input` says, call `open` or `ask`, then read `text` (JSON, or what
//! went wrong if the call returned 0) and `floats`.
#![allow(unsafe_code)]

use std::sync::{Mutex, MutexGuard, PoisonError};

use meek_core::mixer::{Rig, Room, Settings, impulse};
use meek_core::recipe::Unit;
use meek_core::stats::db;
use serde::Deserialize;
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

#[derive(Deserialize)]
#[serde(tag = "ask", rename_all = "lowercase")]
enum Ask {
    Recipe,
    Solve {
        settings: Settings,
        unit: Unit,
    },
    /// `whole` leaves out what only one part has, which takes the longest.
    Play {
        settings: Settings,
        #[serde(default)]
        whole: bool,
    },
    Impulse {
        room: Room,
    },
}

type Answer = Result<(Value, Vec<f32>), String>;

fn text_of(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn in_db(power: &[f32]) -> impl Iterator<Item = f32> {
    power.iter().map(|&p| db(f64::from(p)) as f32)
}

/// Four curves one after the other: the gain by the millisecond, then by the frame your loudness, what the
/// compressor hears and what it takes off.
fn play(rig: &Rig, settings: &Settings, whole: bool) -> Answer {
    let take = rig.play(settings);
    let yours = if whole { rig.read(&take)? } else { rig.measure(&take)? };
    let tone = json!({ "orig": rig.reference.tone, "yours": yours.tone });
    let about = json!({ "report": rig.compare(&yours), "tone": tone, "frames": take.heard.len() });
    let mut curves = take.gain;
    curves.extend(in_db(&take.track.k));
    curves.extend(take.heard);
    curves.extend(take.reduction);
    Ok((about, curves))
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
        let settings = |s: Settings| serde_json::to_value(s).map(|v| (v, Vec::new())).map_err(text_of);
        match ask {
            Ask::Recipe => settings(rig?.targets()?),
            Ask::Solve { settings: s, unit } => settings(rig?.solve(&s, unit)?),
            Ask::Play { settings, whole } => play(rig?, &settings, whole),
            Ask::Impulse { room } => Ok((Value::Null, impulse(&room).concat())),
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
