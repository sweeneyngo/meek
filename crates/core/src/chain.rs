//! A vocal chain: any number of blocks in the order the sound takes, what runs beside the voice after them, and the fader.

use std::borrow::Cow;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::compare::{Band, Kind};
use crate::dsp::NB;
use crate::mixer::{Comp, Repeats, Room, SILENT, Settings};
use crate::recipe::{UNITS, Unit};
use crate::tone::does;

/// `moves` are volume automation: start and end in seconds, and dB. Where two overlap, the later one counts.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Fader {
    pub level: f64,
    pub moves: Vec<[f64; 3]>,
}

/// What a block is, and how it is set.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "set", rename_all = "lowercase", deny_unknown_fields)]
pub enum Does {
    Eq {
        #[serde(default)]
        bands: Vec<Band>,
    },
    Comp(Comp),
    Verb(Room),
    Echo(Repeats),
    Fader(Fader),
}

/// What a block has of its own in one part of the song, by the part's name. `set` has only the knobs that differ: all the
/// others follow the song. An EQ has only one knob, its `bands`, so in a part it is a whole EQ of its own.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Own {
    pub part: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on: Option<bool>,
    #[serde(default)]
    pub set: Map<String, Value>,
    /// The knobs in `set` that a match gave without being asked, and may take back. All the others are the person's.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub auto: Vec<String>,
}

/// One block. `on` and `lock` are up to whoever builds the chain, and meek never changes them. A match sets no block that is
/// off or locked, and one that it has no use for goes to where it rests.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Block {
    pub id: u32,
    pub on: bool,
    #[serde(default)]
    pub lock: bool,
    #[serde(flatten)]
    pub does: Does,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub own: Vec<Own>,
}

/// `steps` are EQs and compressors, one after the other. `sends` are reverbs and delays: each hears the voice after the fader,
/// and none of them hears another.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Chain {
    pub steps: Vec<Block>,
    pub sends: Vec<Block>,
    pub fader: Block,
}

impl Does {
    pub fn unit(&self) -> Unit {
        match self {
            Does::Eq { .. } => Unit::Eq,
            Does::Comp(_) => Unit::Comp,
            Does::Verb(_) => Unit::Room,
            Does::Echo(_) => Unit::Delay,
            Does::Fader(_) => Unit::Level,
        }
    }

    /// Whether it changes nothing that anyone could hear. The page goes by the same limits, in `ui/src/kinds`.
    pub fn rests(&self) -> bool {
        match self {
            // Every kind of band by its name, so that a new one doesn't build before somebody says when it is flat.
            Does::Eq { bands } => bands.iter().all(|b| match b.kind {
                Kind::Bell | Kind::LowShelf | Kind::HighShelf => b.gain.abs() < 0.05,
                Kind::LowCut | Kind::HighCut => false,
            }),
            Does::Comp(c) => c.threshold >= -0.1 || c.ratio <= 1.02,
            Does::Verb(room) => room.send <= SILENT + 0.2,
            Does::Echo(d) => d.level <= SILENT + 0.2,
            Does::Fader(f) => f.level == 0.0 && f.moves.is_empty(),
        }
    }

    pub(crate) fn comp(&self) -> Option<&Comp> {
        if let Does::Comp(comp) = self { Some(comp) } else { None }
    }

    /// The knob that says how much of it there is. A part that has this one itself has no say in how the song's is set.
    pub(crate) fn main(&self) -> &'static str {
        match self {
            Does::Eq { .. } => "bands",
            Does::Comp(_) => "threshold",
            Does::Verb(_) => "send",
            Does::Echo(_) | Does::Fader(_) => "level",
        }
    }

    /// Every knob with its value.
    pub(crate) fn knobs(&self) -> Map<String, Value> {
        match serde_json::to_value(self).map(|mut all| all["set"].take()) {
            Ok(Value::Object(knobs)) => knobs,
            _ => Map::new(),
        }
    }

    pub(crate) fn room(&self) -> Option<&Room> {
        if let Does::Verb(room) = self { Some(room) } else { None }
    }

    /// The same with some of its knobs set like this. A knob that it doesn't have is refused.
    fn but(&self, set: &Map<String, Value>) -> Result<Does, String> {
        let mut all = serde_json::to_value(self).map_err(|e| e.to_string())?;
        if let Some(Value::Object(knobs)) = all.get_mut("set") {
            knobs.extend(set.clone());
        }
        serde_json::from_value(all).map_err(|e| e.to_string())
    }

    /// The same block turned down until it changes nothing.
    pub(crate) fn at_rest(&self) -> Does {
        match self.clone() {
            Does::Eq { .. } => Does::Eq { bands: Vec::new() },
            Does::Comp(c) => Does::Comp(Comp { threshold: 0.0, ..c }),
            Does::Verb(room) => Does::Verb(Room { send: SILENT, ..room }),
            Does::Echo(d) => Does::Echo(Repeats { level: SILENT, ..d }),
            Does::Fader(_) => Does::Fader(Fader::default()),
        }
    }
}

impl Block {
    /// Whether it changes the sound.
    pub fn works(&self) -> bool {
        self.on && !self.does.rests()
    }

    /// Whether a match may set it.
    pub fn is_open(&self) -> bool {
        self.on && !self.lock
    }

    pub(crate) fn own_in(&self, part: &str) -> Option<&Own> {
        self.own.iter().find(|own| own.part == part)
    }

    /// Whether it has a value of its own for how much of it there is in a part.
    pub(crate) fn is_own_in(&self, part: &str) -> bool {
        self.own_in(part).is_some_and(|own| own.set.contains_key(self.does.main()))
    }

    /// Whether what it has of its own fits it.
    fn check(&self) -> Result<(), String> {
        for (i, own) in self.own.iter().enumerate() {
            let wrong = |why: &str| Err(format!("block {} in {}: {why}", self.id, own.part));
            if self.own[..i].iter().any(|other| other.part == own.part) {
                return wrong("it has values of its own there twice");
            }
            if own.set.contains_key("moves") {
                return wrong("volume `moves` are the whole song's");
            }
            if let Some(name) = own.auto.iter().find(|name| !own.set.contains_key(*name)) {
                return wrong(&format!("`auto` names {name}, which has no value there"));
            }
            if let Err(why) = self.does.but(&own.set) {
                return wrong(&why);
            }
        }
        Ok(())
    }
}

impl Chain {
    /// What a new song starts with: meek's own five blocks, all of them at rest.
    pub fn usual() -> Chain {
        let own = |does: Does| Block {
            id: does.unit().id(),
            on: true,
            lock: false,
            does,
            own: Vec::new(),
        };
        Chain {
            steps: vec![own(Does::Eq { bands: Vec::new() }), own(Does::Comp(Comp::default()))],
            sends: vec![own(Does::Verb(Room::default())), own(Does::Echo(Repeats::default()))],
            fader: own(Does::Fader(Fader::default())),
        }
    }

    /// Every block, in the order the sound takes.
    pub fn blocks(&self) -> impl Iterator<Item = &Block> {
        self.steps.iter().chain(&self.sends).chain([&self.fader])
    }

    fn blocks_mut(&mut self) -> impl Iterator<Item = &mut Block> {
        self.steps.iter_mut().chain(&mut self.sends).chain([&mut self.fader])
    }

    pub fn block(&self, id: u32) -> Option<&Block> {
        self.blocks().find(|b| b.id == id)
    }

    /// What all EQs that work do together, a third of an octave at a time.
    pub(crate) fn eqs(&self) -> [f64; NB] {
        let working = self.steps.iter().filter(|b| b.works());
        let bands = working.filter_map(|b| match &b.does {
            Does::Eq { bands } => Some(bands.as_slice()),
            _ => None,
        });
        does(&bands.flatten().cloned().collect::<Vec<_>>())
    }

    /// The chain as it is in one part, or in the song for none. Nothing in it has values of its own any more.
    #[must_use]
    pub fn within(&self, part: Option<&str>) -> Chain {
        let mut out = self.clone();
        for b in out.blocks_mut() {
            let own = std::mem::take(&mut b.own);
            if let Some(own) = own.iter().find(|own| Some(own.part.as_str()) == part) {
                b.on = own.on.unwrap_or(b.on);
                // `check` has let in only what fits.
                b.does = b.does.but(&own.set).unwrap_or_else(|_| b.does.clone());
            }
        }
        out
    }

    /// Whether any block has something of its own in a part.
    pub fn has_own(&self) -> bool {
        self.blocks().any(|b| !b.own.is_empty())
    }

    /// Whether a match gave one of these blocks something in a part unasked. Those values go with the song's: with the song set anew
    /// and them left as they are, it would be a mix that nobody has measured.
    pub(crate) fn has_auto(&self, which: impl Fn(&Block) -> bool) -> bool {
        self.blocks()
            .filter(|b| which(b))
            .flat_map(|b| &b.own)
            .any(|own| !own.auto.is_empty())
    }

    /// The echoes that can be heard.
    pub(crate) fn echoes(&self) -> Vec<&Repeats> {
        let working = self.sends.iter().filter(|b| b.works());
        let echoes = working.filter_map(|b| match &b.does {
            Does::Echo(d) => Some(d),
            _ => None,
        });
        echoes.collect()
    }

    /// The blocks of a kind that a match sets, by id. Compressors share the work. Of any other kind it is only the last one, which
    /// makes up for what those before it leave.
    pub fn open(&self, unit: Unit) -> Vec<u32> {
        let all = self.blocks().filter(|b| b.does.unit() == unit && b.is_open()).map(|b| b.id);
        let all: Vec<u32> = all.collect();
        let from = if unit == Unit::Comp { 0 } else { all.len().saturating_sub(1) };
        all[from..].to_vec()
    }

    /// The same chain with `block` in the place of the one that has its id.
    #[must_use]
    pub fn with(mut self, block: Block) -> Chain {
        self.blocks_mut().filter(|b| b.id == block.id).for_each(|b| *b = block.clone());
        self
    }

    /// The same chain with some of its blocks at rest. What they have of their own in a part stays.
    #[must_use]
    pub(crate) fn rested(&self, ids: &[u32]) -> Chain {
        let mut out = self.clone();
        for b in out.blocks_mut().filter(|b| ids.contains(&b.id)) {
            b.does = b.does.at_rest();
        }
        out
    }

    /// The same chain without what a match gave some of its blocks in a part unasked.
    #[must_use]
    pub(crate) fn asked(&self, ids: &[u32]) -> Chain {
        let mut out = self.clone();
        for b in out.blocks_mut().filter(|b| ids.contains(&b.id)) {
            for own in &mut b.own {
                let auto = std::mem::take(&mut own.auto);
                own.set.retain(|name, _| !auto.contains(name));
            }
            b.own.retain(|own| own.on.is_some() || !own.set.is_empty());
        }
        out
    }

    /// The same chain with one block set like this in the song. In a part that has values of its own, those still count.
    pub(crate) fn set(&self, id: u32, does: &Does) -> Chain {
        let mut out = self.clone();
        for b in out.blocks_mut().filter(|b| b.id == id) {
            b.does = does.clone();
        }
        out
    }

    /// The same chain with some of its blocks on, or off, all through the song.
    pub(crate) fn switched(&self, on: bool, which: impl Fn(&Block) -> bool) -> Chain {
        let mut out = self.clone();
        for b in out.blocks_mut().filter(|b| which(b)) {
            b.on = on;
            b.own.iter_mut().for_each(|own| own.on = None);
        }
        out
    }

    /// How far the fader is up, and its moves.
    pub(crate) fn level(&self) -> (f64, &[[f64; 3]]) {
        match &self.fader.does {
            Does::Fader(f) if self.fader.on => (f.level, &f.moves),
            _ => (0.0, &[]),
        }
    }

    /// Whether meek can play it: every block is somewhere it can be, and has an id of its own.
    pub fn check(&self) -> Result<(), String> {
        let stands = |blocks: &[Block], units: &[Unit]| blocks.iter().all(|b| units.contains(&b.does.unit()));
        let fader = std::slice::from_ref(&self.fader);
        if !(stands(&self.steps, &[Unit::Eq, Unit::Comp])
            && stands(&self.sends, &[Unit::Room, Unit::Delay])
            && stands(fader, &[Unit::Level]))
        {
            return Err("a block stands where its kind can't be".into());
        }
        let mut ids: Vec<u32> = self.blocks().map(|b| b.id).collect();
        ids.sort_unstable();
        if ids.windows(2).any(|w| w[0] == w[1]) {
            return Err("two blocks have the same id".into());
        }
        self.blocks().try_for_each(Block::check)
    }
}

/// The page still has one field for each of meek's five. Here they are blocks.
impl From<&Settings> for Chain {
    fn from(s: &Settings) -> Chain {
        let set = [
            (!s.eq.is_empty()).then(|| Does::Eq { bands: s.eq.clone() }),
            s.comp.clone().map(Does::Comp),
            s.room.clone().map(Does::Verb),
            s.delay.clone().map(Does::Echo),
            Some(Does::Fader(Fader {
                level: s.level,
                moves: s.moves.clone(),
            })),
        ];
        let used = UNITS.iter().zip(set).filter_map(|(unit, does)| Some((unit.id(), does?)));
        used.fold(Chain::usual(), |chain, (id, does)| chain.set(id, &does))
    }
}

/// Only for meek's own five: there is no field for any other block. One at rest leaves its field empty.
impl From<Chain> for Settings {
    fn from(chain: Chain) -> Settings {
        let mut s = Settings::default();
        for one in UNITS.iter().filter_map(|unit| chain.block(unit.id())).filter(|b| b.works()) {
            match one.does.clone() {
                Does::Eq { bands } => s.eq = bands,
                Does::Comp(comp) => s.comp = Some(comp),
                Does::Verb(room) => s.room = Some(room),
                Does::Echo(delay) => s.delay = Some(delay),
                Does::Fader(Fader { level, moves }) => (s.level, s.moves) = (level, moves),
            }
        }
        s
    }
}

/// So `play` and `report` take either.
impl<'a> From<&Settings> for Cow<'a, Chain> {
    fn from(s: &Settings) -> Cow<'a, Chain> {
        Cow::Owned(s.into())
    }
}

impl<'a> From<&'a Chain> for Cow<'a, Chain> {
    fn from(chain: &'a Chain) -> Cow<'a, Chain> {
        Cow::Borrowed(chain)
    }
}
