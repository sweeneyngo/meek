//! Finds the settings that bring a vocal to the original, trying each one through `mixer` first.
//! Every effect is worked out with the others in place, because each one moves the others' readings.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::chain::{Block, Chain, Does, Fader, Own};
use crate::compare::{Band, DECAY_ROOM, DELAY_TIME_TOL, Phrase, Report, SENT, Status, repeats_fill, response, sides, sides_clear};
use crate::dsp::{NB, T};
use crate::gaps::{Repeat, Whole};
use crate::heard::By;
use crate::mixer::{Comp, Repeats, Rig, Room, SILENT, Settings, high_cut, low_cut};
use crate::parts::{Named, named, still_odd};
use crate::space::{ECHO_RESTS, FLOOR, Space};
use crate::stats::{db, mean};
use crate::tone::Mixed;

const PASSES: usize = 2;
const RATIOS: [f64; 5] = [2.0, 3.0, 4.0, 6.0, 10.0];
const DEEPEST_DIP: f64 = 9.0;
const UNEVEN: f64 = 1.0;
const RIDE_MIN: f64 = 1.5;
/// Where to start when the original's reverb can't be measured.
pub(crate) const USUAL: Room = Room {
    decay: 1.5,
    send: -14.0,
    high_cut: 7000.0,
    low_cut: 200.0,
    width: 1.0,
};
/// As loud and as long as a reverb gets when only the voice's width asks for it.
const LOUDEST_GUESS: f64 = -8.0;
const LONGEST_GUESS: f64 = 3.0;
pub(crate) const LOUDEST: f64 = 0.0;
/// A reverb quieter than this is not worth adding.
pub(crate) const FAINTEST: f64 = -26.0;
/// The same for a part where the music hides the original's.
const FAINTEST_HIDDEN: f64 = -36.0;
/// As quiet as an echo gets.
const FAINTEST_ECHO: f64 = -36.0;
/// The reverb and the end of a word sound at an echo's time too, so it reads louder than it is. It is taken to be at most this much
/// softer than it was read, in dB.
const ECHO_ROOM: f64 = 4.0;
/// Beside one that the chain has already, an echo this far under the original's is not worth adding: three quarters are there.
const NEXT_TO_NOTHING: f64 = 12.0;
/// How far a knob has to be from the song's to be a part's own: this many dB, or this much longer or shorter.
const WORTH_OWN: f64 = 1.0;
const DECAY_WORTH_OWN: f64 = 0.1;
/// As short as a reverb gets where the music hides the original's.
const SHORTEST_HIDDEN: f64 = 0.3;
/// A part takes at least so many lines, and leaves the song as many. One line says too little.
const LINES: usize = 2;
const CUTS: [[f64; 2]; 2] = [[2000.0, 20_000.0], [20.0, 600.0]];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Unit {
    Eq,
    Comp,
    #[serde(alias = "verb")]
    Room,
    #[serde(alias = "echo")]
    Delay,
    #[serde(alias = "fader")]
    Level,
}

pub const UNITS: [Unit; 5] = [Unit::Eq, Unit::Comp, Unit::Room, Unit::Delay, Unit::Level];

impl Unit {
    /// The id of meek's own block of this kind, from 1 to 5. Every other block gets one after these.
    pub fn id(self) -> u32 {
        self as u32 + 1
    }
}

fn step(x: f64, size: f64) -> f64 {
    let digits = if size < 1.0 { (-size.log10()).ceil() as usize } else { 0 };
    format!("{:.digits$}", (x / size).round() * size).parse().unwrap_or(x)
}

/// Three digits, like the numbers people type into a plugin.
pub(crate) fn tidy(hz: f64) -> f64 {
    step(hz, 10f64.powf(hz.log10().floor() - 2.0))
}

/// The point between `lo` and `hi` where `f` crosses zero, if it falls (or rises) all the way across.
fn cross(lo: f64, hi: f64, steps: usize, f: impl Fn(f64) -> f64) -> f64 {
    let rising = f(hi) >= f(lo);
    let (mut lo, mut hi) = (lo, hi);
    for _ in 0..steps {
        let mid = (lo + hi) / 2.0;
        if (f(mid) > 0.0) == rising { hi = mid } else { lo = mid }
    }
    (lo + hi) / 2.0
}

fn in_db(kept: [f64; NB], lo: f64, hi: f64) -> f64 {
    let heard: Vec<f64> = (0..NB)
        .filter(|&b| T.centers[b] >= lo && T.centers[b] <= hi)
        .map(|b| db(kept[b]))
        .collect();
    mean(&heard)
}

/// How far a cut pulls the reverb's highs (or lows) under its middle, as `tail_highs` and `tail_lows` see it.
fn pull(kept: [f64; NB], highs: bool) -> f64 {
    let [lo, hi] = if highs { [4000.0, 13_000.0] } else { [100.0, 400.0] };
    in_db(kept, lo, hi) - in_db(kept, 800.0, 2600.0)
}

fn corner(now: f64, change: f64, highs: bool) -> f64 {
    let shape = |f: f64| pull(if highs { high_cut(f) } else { low_cut(f) }, highs);
    let want = shape(now) + change;
    let [lo, hi] = CUTS[usize::from(!highs)];
    cross(lo.ln(), hi.ln(), 24, |x| shape(x.exp()) - want).exp()
}

/// `room` with its decay, tone and width moved towards the original's, given the tails it makes now.
pub(crate) fn nearer(mut room: Room, orig: &Space, now: [f64; 6]) -> Room {
    let [_, _, decay, highs, lows, width] = now;
    let off = |orig: f64, yours: f64| if (orig - yours).is_finite() { orig - yours } else { 0.0 };
    if off(orig.tail_rt60, decay) != 0.0 {
        room.decay = (room.decay * (orig.tail_rt60 / decay).clamp(0.6, 1.6)).clamp(0.2, 8.0);
    }
    room.high_cut = corner(room.high_cut, off(orig.tail_highs, highs), true);
    room.low_cut = corner(room.low_cut, off(orig.tail_lows, lows), false);
    room.width = (room.width * 10f64.powf(off(orig.tail_width, width) / 20.0)).clamp(0.05, 1.0);
    room
}

/// Like the numbers a person would set.
pub(crate) fn rounded(room: &Room) -> Room {
    Room {
        decay: step(room.decay, 0.05),
        send: step(room.send, 0.5),
        high_cut: step(room.high_cut, 100.0),
        low_cut: step(room.low_cut, 10.0),
        width: step(room.width, 0.05),
    }
}

/// A step from `decay` towards the reverb whose sides, or whose width, are as they should be, `by` dB from here.
fn longer(decay: f64, by: f64) -> f64 {
    let by = if by.is_finite() { by } else { 0.0 };
    (decay * (by / 20.0).exp().clamp(0.6, 1.6)).clamp(0.2, 8.0)
}

impl Rig {
    /// The settings of meek's own five blocks that match the original.
    pub fn targets(&self) -> Result<Settings, String> {
        self.matched(&Chain::usual(), None).map(Settings::from)
    }

    /// A chain with every reading as near the original as its open blocks bring it. Space comes first: its tails fill the gaps
    /// between words, which a compressor would otherwise be asked to do. All that it sets begins at rest, so where those knobs
    /// stood doesn't matter, with one exception: a compressor keeps its ratio until it is set, and one with a threshold of your own
    /// in a part works there from the start. With a `part`, only that part is set, and everything that is open there. A chain that
    /// has values from `matched_by_part` gets those anew.
    pub fn matched(&self, chain: &Chain, part: Option<&str>) -> Result<Chain, String> {
        let Some(part) = part else {
            return self.settled(chain, chain.has_auto(|b| !b.lock));
        };
        let there = chain.within(Some(part));
        let ids: Vec<u32> = UNITS.iter().flat_map(|&unit| there.open(unit)).collect();
        let found = self.within(part)?.settled(&there, false)?;
        let set = ids.iter().filter_map(|&id| Some((chain.block(id)?, found.block(id)?)));
        let set: Vec<Block> = set.map(|(block, found)| owned(block, part, &found.does, None)).collect();
        Ok(set.into_iter().fold(chain.clone(), Chain::with))
    }

    /// The same for all of the song, and where the original's reverb or echo is another one in a part, that part gets its own. What
    /// an earlier match gave a part goes first, so a second match changes nothing.
    pub fn matched_by_part(&self, chain: &Chain) -> Result<Chain, String> {
        self.settled(chain, true)
    }

    /// The open blocks of a kind, set together to match the original.
    pub fn solve_open(&self, chain: &Chain, unit: Unit, part: Option<&str>) -> Result<Vec<Block>, String> {
        if let Some(part) = part {
            return self.solve_in(chain, &chain.within(Some(part)).open(unit), part);
        }
        self.solve_steps(chain, unit, chain.has_auto(|b| b.does.unit() == unit))
    }

    /// The same, with values of its own for a part that needs them.
    pub fn solve_open_by_part(&self, chain: &Chain, unit: Unit) -> Result<Vec<Block>, String> {
        self.solve_steps(chain, unit, true)
    }

    /// One block set to match the original, given the others as they are. It rests if nothing asks for it. Whether it is on or
    /// locked is up to whoever asks.
    pub fn solve(&self, chain: &Chain, id: u32, part: Option<&str>) -> Result<Block, String> {
        let found = match part {
            Some(part) => self.solve_in(chain, &[id], part)?.pop(),
            None => self.solve_one(chain, id, chain.has_auto(|b| b.id == id))?,
        };
        found.ok_or_else(|| format!("no block has the id {id}"))
    }

    /// The same, with values of its own for a part that needs them.
    pub fn solve_by_part(&self, chain: &Chain, id: u32) -> Result<Block, String> {
        self.solve_one(chain, id, true)?.ok_or_else(|| format!("no block has the id {id}"))
    }

    /// A match of all the lines that this rig listens to. A block that nothing here goes by stays as it is.
    fn settled(&self, chain: &Chain, by_part: bool) -> Result<Chain, String> {
        let ids: Vec<u32> = UNITS.iter().flat_map(|&unit| self.last_ones(chain, unit)).collect();
        let mut s = if by_part { chain.asked(&ids) } else { chain.clone() };
        let ids: Vec<u32> = UNITS
            .iter()
            .flat_map(|&unit| self.steps(&s, unit))
            .flat_map(|step| step.ids)
            .collect();
        let moves = self.kept_moves(&s);
        s = s.rested(&ids);
        if let (Does::Fader(set), Some(moves)) = (&mut s.fader.does, moves) {
            set.moves = moves;
        }
        for pass in 1..=PASSES {
            for unit in [Unit::Delay, Unit::Room, Unit::Eq, Unit::Comp, Unit::Level] {
                let set = self.solve_steps(&s, unit, by_part && pass == PASSES)?;
                s = set.into_iter().fold(s, Chain::with);
            }
        }
        Ok(s)
    }

    /// Volume moves are the whole song's: a match of one part keeps them.
    fn kept_moves(&self, chain: &Chain) -> Option<Vec<[f64; 3]>> {
        match &chain.fader.does {
            Does::Fader(Fader { moves, .. }) if self.part.is_some() => Some(moves.clone()),
            _ => None,
        }
    }

    /// The blocks of a kind that are set in at least one part.
    fn last_ones(&self, chain: &Chain, unit: Unit) -> Vec<u32> {
        let there = self.parts().into_iter().flat_map(|part| chain.within(part).open(unit));
        let there: Vec<u32> = there.collect();
        chain.blocks().map(|b| b.id).filter(|id| there.contains(id)).collect()
    }

    /// What to set for a unit, one step after the other. Each line has a say in the last open block that is on there, unless
    /// its part has its own amount of that. Compressors share the work where they are on together. Those that are on in the most
    /// lines come first, over the lines where they work alone, and one that is on only in a part comes on top.
    fn steps(&self, chain: &Chain, unit: Unit) -> Vec<Step> {
        let parts: Vec<(Option<&str>, Vec<bool>, Vec<u32>)> = self
            .parts()
            .into_iter()
            .map(|part| (part, self.lines_in(part), chain.within(part).open(unit)))
            .collect();
        let mut together: Vec<(Vec<u32>, Vec<usize>)> = Vec::new();
        for id in self.last_ones(chain, unit) {
            let on: Vec<usize> = (0..parts.len()).filter(|&p| parts[p].2.contains(&id)).collect();
            match together.iter_mut().find(|(_, there)| *there == on) {
                Some((ids, _)) => ids.push(id),
                None => together.push((vec![id], on)),
            }
        }
        together.sort_by_key(|(_, on)| std::cmp::Reverse(on.iter().map(|&p| count(&parts[p].1)).sum::<usize>()));
        let mut out: Vec<Step> = Vec::new();
        for (ids, on) in together {
            let set: Vec<u32> = out.iter().flat_map(|step| &step.ids).chain(&ids).copied().collect();
            let alone: Vec<usize> = on
                .iter()
                .copied()
                .filter(|&p| parts[p].2.iter().all(|id| set.contains(id)))
                .collect();
            let on = if alone.is_empty() { on } else { alone };
            let follows = |p: &&usize| {
                let own = |id: &u32| chain.block(*id).zip(parts[**p].0).is_some_and(|(b, part)| b.is_own_in(part));
                !ids.iter().any(own)
            };
            let mut lines = vec![false; self.count_of_lines()];
            for &p in on.iter().filter(follows) {
                lines.iter_mut().zip(&parts[p].1).for_each(|(all, line)| *all |= line);
            }
            out.push(Step { ids, lines });
        }
        out.retain(|step| step.lines.contains(&true));
        out
    }

    /// All open blocks of a kind, step by step.
    fn solve_steps(&self, chain: &Chain, unit: Unit, by_part: bool) -> Result<Vec<Block>, String> {
        let mut s = if by_part {
            chain.asked(&self.last_ones(chain, unit))
        } else {
            chain.clone()
        };
        let mut steps = self.steps(&s, unit);
        if by_part && unit == Unit::Room {
            let echoing = self.echoing_alone(&s);
            steps = steps.into_iter().map(|step| self.without(step, &echoing)).collect();
        }
        for step in &steps {
            s = self.solve_all(&s, step)?.into_iter().fold(s, Chain::with);
        }
        if by_part && matches!(unit, Unit::Room | Unit::Delay) {
            s = self.with_parts(s, unit, &steps)?;
        }
        let set = |b: &&Block| steps.iter().any(|step| step.ids.contains(&b.id)) || chain.block(b.id) != Some(*b);
        Ok(s.blocks().filter(set).cloned().collect())
    }

    /// One block, open or not, over the lines where it is on. If it is on nowhere, it is tried as if it were on.
    fn solve_one(&self, chain: &Chain, id: u32, by_part: bool) -> Result<Option<Block>, String> {
        let Some(asked) = chain.block(id) else { return Ok(None) };
        let on = |part: &Option<&str>| chain.within(*part).block(id).is_some_and(|b| b.on);
        let is_off = !self.parts().iter().any(on);
        let s = if by_part { chain.asked(&[id]) } else { chain.clone() };
        let s = if is_off { s.switched(true, |b| b.id == id) } else { s };
        let own = |part: Option<&str>| s.block(id).zip(part).is_some_and(|(b, part)| b.is_own_in(part));
        let mut lines = vec![false; self.count_of_lines()];
        for part in self.parts().into_iter().filter(|part| (is_off || on(part)) && !own(*part)) {
            lines.iter_mut().zip(self.lines_in(part)).for_each(|(all, line)| *all |= line);
        }
        let unit = asked.does.unit();
        let mut step = Step { ids: vec![id], lines };
        if by_part && unit == Unit::Room {
            step = self.without(step, &self.echoing_alone(&s));
        }
        if !step.lines.contains(&true) {
            return Ok(s.block(id).map(|b| as_on(b, asked)));
        }
        let mut s = self.solve_all(&s, &step)?.into_iter().fold(s, Chain::with);
        if by_part && !is_off && matches!(unit, Unit::Room | Unit::Delay) {
            s = self.with_parts(s, unit, std::slice::from_ref(&step))?;
        }
        Ok(s.block(id).map(|b| as_on(b, asked)))
    }

    /// Some blocks in one part, as if all of the song were like that part.
    fn solve_in(&self, chain: &Chain, ids: &[u32], part: &str) -> Result<Vec<Block>, String> {
        let (rig, there) = (self.within(part)?, chain.within(Some(part)));
        let there = there.switched(true, |b| ids.contains(&b.id));
        let lines = rig.lines_in(Some(part));
        let found = rig.solve_all(&there, &Step { ids: ids.to_vec(), lines })?;
        let set = found
            .iter()
            .filter_map(|found| Some(owned(chain.block(found.id)?, part, &found.does, None)));
        Ok(set.collect())
    }

    /// The blocks of one step. Only compressors come more than one at a time.
    fn solve_all(&self, chain: &Chain, Step { ids, lines }: &Step) -> Result<Vec<Block>, String> {
        let blocks: Vec<&Block> = chain.blocks().filter(|b| ids.contains(&b.id)).collect();
        let Some(last) = blocks.last() else {
            return Ok(Vec::new());
        };
        let bare = chain.rested(ids);
        let rig = self.over(lines);
        let free = Map::new();
        let found = match last.does {
            Does::Eq { .. } => rig.solve_eq(&bare)?,
            Does::Comp(_) => rig.solve_comp(&bare, ids).map(Does::Comp),
            Does::Verb(_) => rig.solve_room(&bare, last.id, &free)?.map(Does::Verb),
            Does::Echo(_) => rig.solve_delay(&bare, last.id, &free)?.map(Does::Echo),
            Does::Fader(_) => Some(Does::Fader(rig.solve_level(&bare, self.song_moves(chain, &bare, &rig)?)?)),
        };
        let set = |b: &&Block| Block {
            does: found.clone().unwrap_or_else(|| b.does.at_rest()),
            ..(*b).clone()
        };
        Ok(blocks.iter().map(set).collect())
    }

    /// What the checks after this one have to know to find meek's own EQ in a vocal.
    pub fn mixed(&self) -> Result<Mixed, String> {
        let usual = Chain::usual();
        let recipe = self.matched(&usual, None)?;
        let tone = |chain: &Chain| Ok::<_, String>(self.read(&self.play(chain))?.tone);
        // A finished song is made more carefully than a match, and its words are evened out.
        let (song, _) = self.careful_from(&usual, recipe.clone())?;
        let song = self.evened(&song, &self.words(&song).gain);
        Ok(Mixed {
            has: self.has().map(<[_]>::to_vec),
            asks: self.once()?.asks(&[0.0; NB]),
            tone: tone(&recipe)?,
            plain: tone(&recipe.switched(false, |b| b.does.unit() == Unit::Eq))?,
            song: self.read(&song)?.tone,
        })
    }

    /// The parts that have an echo to themselves, in the original and in this chain.
    fn echoing_alone(&self, chain: &Chain) -> Vec<String> {
        let echoes = |part: Option<&str>| !chain.within(part).echoes().is_empty();
        let parts = self.parts().into_iter().flatten().filter(|_| !echoes(None));
        let own = parts.filter(|part| echoes(Some(part)) && self.echoing().is_own(Some(part)));
        own.map(String::from).collect()
    }

    /// A step without the lines of some parts, if that leaves it enough of them. What an echo leaves in the rests of those parts
    /// would be taken for more of the song's reverb.
    fn without(&self, step: Step, parts: &[String]) -> Step {
        let lines = self.rest_of(&step, parts.iter().map(String::as_str));
        if count(&lines) < LINES { step } else { Step { lines, ..step } }
    }

    /// The lines of a step that are in none of these parts.
    fn rest_of<'a>(&self, step: &Step, parts: impl Iterator<Item = &'a str>) -> Vec<bool> {
        let mut lines = step.lines.clone();
        for part in parts {
            lines
                .iter_mut()
                .zip(self.lines_in(Some(part)))
                .for_each(|(line, away)| *line &= !away);
        }
        lines
    }

    /// Gives a reverb or an echo values of its own in the parts where the original's is another one, and then sets the song's by
    /// the rest. A part that sounds wrong with them gets none.
    fn with_parts(&self, chain: Chain, unit: Unit, steps: &[Step]) -> Result<Chain, String> {
        // The block that a part would get its values in, if the part is free to get any.
        let home = |part: &str| {
            let lines = self.lines_in(Some(part));
            let there = |step: &&Step| lines.iter().zip(&step.lines).all(|(here, step)| *step || !*here);
            steps.iter().find(there).filter(|_| count(&lines) >= LINES)
        };
        let mut parts = if steps.is_empty() { Vec::new() } else { named(self, &chain, unit)? };
        parts.retain(|x| home(&x.part).is_some());
        loop {
            let mut out = chain.clone();
            // An echo is read with the reverb beside it, and until now that was set by the echo's own rests as well.
            let alone = parts.iter().map(|x| x.part.clone());
            let alone: Vec<String> = alone.filter(|part| self.echoing().is_own(Some(part))).collect();
            let mut rooms = Vec::new();
            if unit == Unit::Delay && !alone.is_empty() {
                for step in self.steps(&chain, Unit::Room) {
                    rooms.extend(self.solve_all(&chain, &self.without(step, &alone))?);
                }
            }
            for step in steps {
                let is_mine = |x: &Named| home(&x.part).is_some_and(|its| its.ids == step.ids);
                let left = |parts: &[Named]| self.rest_of(step, parts.iter().filter(|x| is_mine(x)).map(|x| x.part.as_str()));
                while count(&left(&parts)) < LINES
                    && let Some(most) = parts
                        .iter()
                        .filter(|x| is_mine(x))
                        .max_by_key(|x| count(&self.lines_in(Some(&x.part))))
                {
                    let most = most.part.clone();
                    parts.retain(|x| x.part != most);
                }
                if parts.iter().any(is_mine) {
                    let (ids, lines) = (step.ids.clone(), left(&parts));
                    out = self.solve_all(&out, &Step { ids, lines })?.into_iter().fold(out, Chain::with);
                }
                for part in parts.iter().filter(|x| is_mine(x)) {
                    for &id in &step.ids {
                        let around = rooms.iter().cloned().fold(out.clone(), Chain::with);
                        out = self.solve_part(&around, id, part)?.into_iter().fold(out, Chain::with);
                    }
                }
            }
            let odd = if parts.is_empty() {
                Vec::new()
            } else {
                still_odd(self, &out, unit, &parts)?
            };
            if odd.is_empty() {
                return Ok(out);
            }
            parts.retain(|x| !odd.contains(&x.part));
        }
    }

    /// A reverb or an echo with values of its own in a part, beside those that someone set there. How wide a reverb is stays the
    /// song's: doubles read like a wider one.
    fn solve_part(&self, chain: &Chain, id: u32, Named { part, hidden }: &Named) -> Result<Option<Block>, String> {
        let (rig, there) = (self.within(part)?, chain.within(Some(part)));
        let Some((block, here)) = chain.block(id).zip(there.block(id)) else {
            return Ok(None);
        };
        let mut held = block.own_in(part).map(|own| own.set.clone()).unwrap_or_default();
        if let Some(width) = here.does.knobs().get("width") {
            held.insert("width".into(), width.clone());
        }
        let bare = there.rested(&[id]);
        let found = match &here.does {
            Does::Verb(room) if *hidden => rig.solve_hidden(&bare, id, room, &held)?.map(Does::Verb),
            Does::Verb(_) => rig.solve_room(&bare, id, &held)?.map(Does::Verb),
            _ => rig.solve_delay(&bare, id, &held)?.map(Does::Echo),
        };
        let found = found.unwrap_or_else(|| here.does.at_rest());
        Ok(Some(owned(block, part, &found, Some(&held))))
    }

    /// What the other EQs leave of meek's own. It goes by the take as it was recorded, so it is the same however often it is asked,
    /// and what the check shows is what a match sets.
    fn solve_eq(&self, bare: &Chain) -> Result<Option<Does>, String> {
        let bands = self.once()?.asks(&self.eqs(bare)?);
        Ok((!bands.is_empty()).then_some(Does::Eq { bands }))
    }

    /// The gentlest ratio that gets words as even as the original's without squashing the loud ones. None where an echo in
    /// the original's lines hides how even its words are.
    /// Several share it: from the same threshold, two at 2:1 do what one at 4:1 does.
    fn solve_comp(&self, bare: &Chain, ids: &[u32]) -> Option<Comp> {
        if repeats_fill(&self.reference) {
            return None;
        }
        let uneven = |chain: &Chain| self.evenness(chain) - self.reference.micro;
        let start = uneven(bare);
        if start.is_nan() || start < UNEVEN {
            return None;
        }
        let peak = self.peak(bare, *ids.first()?);
        let mut best = (f64::INFINITY, None);
        for ratio in RATIOS {
            let ratio = if ids.len() > 1 {
                step(ratio.powf(1.0 / ids.len() as f64), 0.1)
            } else {
                ratio
            };
            let with = |threshold: f64| {
                let one = Does::Comp(Comp { threshold, ratio });
                ids.iter().fold(bare.clone(), |chain, &id| chain.set(id, &one))
            };
            let deepest = cross(peak - 32.0, peak, 6, |t| self.dip(&with(t), ids) - DEEPEST_DIP);
            let threshold = step(cross(deepest, peak, 7, |t| uneven(&with(t))), 0.5);
            let miss = uneven(&with(threshold)).abs();
            if miss < best.0 - 0.3 {
                best = (miss, Some(Comp { threshold, ratio }));
            }
            if best.0 < 0.3 {
                break;
            }
        }
        best.1
    }

    /// A reverb that brings the tails to the original's. Where they can't be read, because a delay or the
    /// backing fills the gaps, the width of the whole voice sets how much. Under a delay the sides of the
    /// tails set how long, and the rest stays as usual. Where only their fall can't be read, a voice that gets
    /// too wide needs less of a longer reverb. That has an end, because either voice may just be doubled.
    /// What is `held` in a part stays as it is.
    fn solve_room(&self, bare: &Chain, id: u32, held: &Map<String, Value>) -> Result<Option<Room>, String> {
        let (who, whole) = (self.reference.heard(), &self.reference.space.whole);
        // How long it is, where the gaps between the original's words say so. The rests know nothing better then.
        let length = who.and_then(|who| who.length);
        let lasts = self.reference.lasts().filter(|_| length == Some(By::Gaps));
        let by_gaps = who.is_some_and(|who| who.level == Some(By::Gaps));
        let report = self.whole(bare)?;
        if let Some(whole) = whole.as_ref().filter(|_| by_gaps || report.space.iter().any(|r| r.label == SENT)) {
            let by_rests = length == Some(By::Rests);
            let decay = if by_rests { self.reference.space.tail_rt60 } else { whole.rt60 };
            let width = whole.width().unwrap_or(USUAL.width);
            let room = hold(Room { decay, width, ..USUAL }, held);
            return Ok(self.sent_like(bare, id, room, whole, held));
        }
        let is = |key, status| report.space.iter().any(|r| r.key == key && r.status == status);
        let orig = &self.reference.space;
        let echoes = self.reference.repeats().is_some();
        let hidden = echoes || is("tail_early", Status::Unknown);
        if !is(if hidden { "width" } else { "tail_early" }, Status::Fix) {
            return Ok(None);
        }
        let mut room = hold(USUAL, held);
        let decay = lasts.unwrap_or(orig.tail_rt60);
        if !hidden && decay.is_finite() {
            room.decay = decay;
            room = hold(room, held);
        }
        // Repeats stay where the voice is, so under a delay all that is wide in a rest is the reverb. It gets no longer than it takes
        // to make the sides as loud as the original's. How wide the rests are must not decide that: too loud an echo makes them
        // narrower, and no reverb is long enough to make up for it.
        let clear = echoes && orig.tail_early >= orig.tail_floor + DECAY_ROOM && sides_clear(orig);
        let most = if hidden { LOUDEST_GUESS } else { LOUDEST };
        let alone = self.play(bare).track;
        let dry = self.tails(&alone)[0] <= FLOOR + 0.5;
        for _ in 0..8 {
            let with = bare.set(id, &Does::Verb(room.clone()));
            let more = if hidden {
                if clear {
                    let now = self.tails(&self.play(&with).track);
                    room.decay = longer(room.decay, sides(orig.tail_early, orig.tail_width) - sides(now[0], now[5]));
                }
                self.reference.width - self.read(&self.play(&with))?.width
            } else {
                let take = self.play(&with);
                if decay.is_nan() {
                    let wider = self.read(&take)?.width - self.reference.width;
                    room.decay = longer(room.decay, wider).clamp(USUAL.decay, LONGEST_GUESS);
                }
                let mut track = take.track;
                if dry {
                    self.hush(&mut track, &alone);
                }
                let now = self.tails(&track);
                room = nearer(room, orig, now);
                room.decay = lasts.unwrap_or(room.decay);
                orig.tail_early - now[0]
            };
            room = hold(room, held);
            room.send = (room.send + if more.is_finite() { more.clamp(-12.0, 12.0) } else { 0.0 }).clamp(-40.0, most);
        }
        // A part keeps one as faint as that. Beside a wetter rest of the song it is nearer than that reverb, and nearer than none.
        if room.send < FAINTEST && self.part.is_none() {
            return Ok(None);
        }
        Ok(Some(hold(rounded(&room), held)))
    }

    /// The energy of the reverb that the original has, and that your vocal behind a chain hasn't, against the dry voice.
    pub(crate) fn missing(&self, original: &Whole, chain: &Chain) -> f64 {
        let theirs = if original.none { 0.0 } else { 10f64.powf(original.send / 10.0) };
        theirs - self.own_reverb(original.rt60) - self.sent(chain)
    }

    /// `room` as loud as the original's against the dry voice, as its gaps say, with what your vocal has itself. The loudness says how
    /// much that is, so nothing has to be tried.
    pub(crate) fn sent_like(&self, bare: &Chain, id: u32, mut room: Room, original: &Whole, held: &Map<String, Value>) -> Option<Room> {
        let missing = self.missing(original, bare);
        if missing <= 0.0 {
            return None;
        }
        let gives = self.sent(&bare.set(id, &Does::Verb(room.clone()))) - self.sent(bare);
        let more = db(missing) - db(gives);
        room.send = (room.send + if more.is_finite() { more } else { 0.0 }).clamp(SILENT, LOUDEST);
        (room.send >= FAINTEST || self.part.is_some()).then(|| hold(rounded(&room), held))
    }

    /// The song's reverb for a part where the music hides how the original's fades, turned down until its tail is as loud as what is
    /// read there. The width of the voice says how long it is.
    fn solve_hidden(&self, bare: &Chain, id: u32, song: &Room, held: &Map<String, Value>) -> Result<Option<Room>, String> {
        let mut room = song.clone();
        for _ in 0..8 {
            let take = self.play(&bare.set(id, &Does::Verb(room.clone())));
            let wider = self.read(&take)?.width - self.reference.width;
            let more = self.reference.space.tail_early - self.tails(&take.track)[0];
            room.decay = longer(room.decay, wider).clamp(SHORTEST_HIDDEN, LONGEST_GUESS);
            room = hold(room, held);
            room.send = (room.send + if more.is_finite() { more.clamp(-12.0, 12.0) } else { 0.0 }).clamp(SILENT, LOUDEST);
        }
        if room.send < FAINTEST_HIDDEN {
            return Ok(None);
        }
        let (decay, send) = (step(room.decay, 0.05), step(room.send, 0.5));
        Ok(Some(hold(Room { decay, send, ..room }, held)))
    }

    /// The original's echo. None if yours has one of its own, or if one that the chain has already leaves next to nothing of it to
    /// add. Only an echo at the original's own time counts for that: at any other time it is a sound of its own.
    /// What is `held` in a part stays as it is.
    fn solve_delay(&self, bare: &Chain, id: u32, held: &Map<String, Value>) -> Result<Option<Repeats>, String> {
        // What yours has is asked without the chain's echoes. And in hardly any rests nobody can tell the reverb that meek set
        // from an echo of yours, so there it is left out too.
        // Nor can they where the gaps have the say: as much rings after your lines then as after the original's.
        let few = self.hardly_begun() || self.reference.heard().is_some();
        let own = bare.switched(false, |b| match b.does.unit() {
            Unit::Delay => true,
            Unit::Room => few,
            _ => false,
        });
        let found = self.whole(&own)?.delay;
        let (Status::Fix, Some(orig), None) = (found.status, found.orig, found.yours) else {
            return Ok(None);
        };
        let or = |x: f64, or: f64| if x.is_finite() { x } else { or };
        // Where the rests have it too, they say more closely how it falls. Where only the gaps do, they say how loud it is against the
        // voice, as a delay does, so there is nothing to try.
        let near = |x: &Repeat| (1000.0 * x.time / orig.ms - 1.0).abs() <= DELAY_TIME_TOL;
        let in_the_rests = self.reference.clearly_in_the_rests().filter(near);
        let as_read = self.reference.heard().is_some() && in_the_rests.is_none();
        let [level, fall] = in_the_rests.map_or([orig.level, orig.feedback], |x| [x.level, x.fall]);
        let (level, feedback) = (or(level, -14.0), or(fall, -8.0).min(-1.0));
        let mut d = Repeats {
            ms: orig.ms,
            level,
            feedback,
        };
        // In a part of a song that echoes all through, the tail as a whole says how much louder or softer it is there.
        let by_tail = self.part.is_some() && self.echoing().is_everywhere();
        // As near as the report lets pass is the original's own time. Two at the same time are one sound, so this one adds what is
        // missing in it, at the very time of the other, which someone set.
        let here = |chain: &Chain| chain.within(self.parts().first().copied().flatten());
        let alone = here(bare).echoes().is_empty();
        let away = |other: &Repeats| (other.ms / orig.ms - 1.0).abs() > DELAY_TIME_TOL;
        let bare = &bare.switched(false, |b| b.id != id && matches!(&b.does, Does::Echo(other) if away(other)));
        let there = here(bare);
        let there = there.echoes();
        if let Some(first) = there.first() {
            let loud = |level: f64| 10f64.powf(level / 20.0);
            let missing = loud(level) - there.iter().map(|other| loud(other.level)).sum::<f64>();
            d.ms = first.ms;
            d.level = 20.0 * missing.max(1e-9).log10();
        }
        // Yours can't be heard in fewer rests. And where a loud echo joined the lines, they end in echoes and not in words,
        // so yours has nothing there to fit. Then the delay is taken as it was read. So it is beside echoes of other times,
        // which would only blur what the rests say about this one.
        let blurred = !alone && there.is_empty();
        let tries = if blurred || as_read || self.rests().len() < ECHO_RESTS {
            0
        } else {
            5
        };
        // Under a long reverb or in short rests the reading hardly follows the echo, which would then be turned down without end.
        let [faintest, loudest] = if alone {
            [(level - ECHO_ROOM).clamp(FAINTEST_ECHO, 0.0), 0.0]
        } else {
            [FAINTEST_ECHO, level.clamp(FAINTEST_ECHO, 0.0)]
        };
        for _ in 0..tries {
            d = hold(d, held);
            let with = bare.set(id, &Does::Echo(d.clone()));
            let [now, repeats] = self.echo_at(&with, orig.ms);
            let louder = if by_tail {
                or(self.reference.space.tail_early - self.tails(&self.play(&with).track)[0], 0.0)
            } else {
                level - or(now, level)
            };
            d.level = (d.level + louder.clamp(-6.0, 6.0)).clamp(faintest, loudest);
            d.feedback = (d.feedback + (feedback - or(repeats, feedback)).clamp(-4.0, 4.0)).clamp(-30.0, -1.0);
        }
        if !there.is_empty() && d.level <= (level - NEXT_TO_NOTHING).max(FAINTEST_ECHO) {
            return Ok(None);
        }
        let (level, feedback) = (step(d.level, 0.5), step(d.feedback, 0.5));
        Ok(Some(hold(Repeats { level, feedback, ..d }, held)))
    }

    fn solve_level(&self, bare: &Chain, moves: Vec<[f64; 3]>) -> Result<Fader, String> {
        let ridden = Fader { level: 0.0, moves };
        let off = self.whole(&bare.set(bare.fader.id, &Does::Fader(ridden.clone())))?.level;
        Ok(Fader {
            level: if off.abs() >= 0.5 { step(-off, 0.1) } else { 0.0 },
            ..ridden
        })
    }

    /// The volume moves of all the song. A part with a level of its own is off by that, and not by a move: there each line is held
    /// against the part's others. `rig` listens to the rest.
    fn song_moves(&self, chain: &Chain, bare: &Chain, rig: &Rig) -> Result<Vec<[f64; 3]>, String> {
        if let Some(moves) = self.kept_moves(chain) {
            return Ok(moves);
        }
        let own = |part: &Option<&str>| part.is_some_and(|part| chain.fader.is_own_in(part));
        let mut reports = vec![rig.whole(bare)?];
        for part in self.parts().into_iter().filter(own) {
            reports.push(self.over(&self.lines_in(part)).whole(bare)?);
        }
        Ok(moves(&reports))
    }
}

/// Some blocks that are set together, by id, and the lines that they are set by.
struct Step {
    ids: Vec<u32>,
    lines: Vec<bool>,
}

fn count(lines: &[bool]) -> usize {
    lines.iter().filter(|line| **line).count()
}

/// A block as it came out, on wherever it was before.
fn as_on(found: &Block, asked: &Block) -> Block {
    let mut out = Block {
        on: asked.on,
        ..found.clone()
    };
    for own in &mut out.own {
        own.on = asked.own_in(&own.part).and_then(|own| own.on);
    }
    out
}

/// A reverb or an echo with some of its knobs held where they are.
fn hold<X: Serialize + serde::de::DeserializeOwned + Clone>(set: X, held: &Map<String, Value>) -> X {
    if held.is_empty() {
        return set;
    }
    let mut all = serde_json::to_value(&set).unwrap_or_default();
    if let Value::Object(knobs) = &mut all {
        knobs.extend(held.clone());
    }
    serde_json::from_value(all).unwrap_or(set)
}

/// Whether a part's own value is far enough from the song's that anyone would hear it.
fn differs(knob: &str, own: &Value, song: &Value) -> bool {
    let (Some(a), Some(b)) = (own.as_f64(), song.as_f64()) else {
        // Two EQs are as far apart as what they do to a band.
        let [a, b] = [own, song].map(|bands| {
            let bands: Vec<Band> = serde_json::from_value(bands.clone()).unwrap_or_default();
            bands
                .iter()
                .map(response)
                .fold([0.0; NB], |sum, one| std::array::from_fn(|n| sum[n] + one[n]))
        });
        return a.iter().zip(b).any(|(a, b)| (a - b).abs() >= WORTH_OWN);
    };
    match knob {
        "send" | "level" | "feedback" | "threshold" => (a - b).abs() >= WORTH_OWN,
        "decay" => (a / b - 1.0).abs() >= DECAY_WORTH_OWN,
        // As `tail_highs` and `tail_lows` hear it.
        "high_cut" => (pull(high_cut(a), true) - pull(high_cut(b), true)).abs() >= WORTH_OWN,
        "low_cut" => (pull(low_cut(a), false) - pull(low_cut(b), false)).abs() >= WORTH_OWN,
        _ => a != b,
    }
}

/// `block` with the knobs of `found` that differ from the song's as its own in `part`. `held` are those that someone set there:
/// they stay, and the others are meek's to take back. Without it someone asked for this part, and it takes the place of all but
/// `on`.
fn owned(block: &Block, part: &str, found: &Does, held: Option<&Map<String, Value>>) -> Block {
    let was = block.own_in(part);
    let (song, main) = (block.does.knobs(), found.main());
    let mut set = was.filter(|_| held.is_some()).map(|own| own.set.clone()).unwrap_or_default();
    let mut auto = Vec::new();
    for (knob, value) in found.knobs() {
        // At rest only its amount says anything, and moves are the song's.
        let counts = knob != "moves" && (knob == main || !found.rests()) && !held.is_some_and(|held| held.contains_key(&knob));
        if counts && song.get(&knob).is_none_or(|song| differs(&knob, &value, song)) {
            if held.is_some() {
                auto.push(knob.clone());
            }
            set.insert(knob, value);
        }
    }
    let on = was.and_then(|own| own.on);
    let mut out = block.clone();
    out.own.retain(|own| own.part != part);
    if on.is_some() || !set.is_empty() {
        let part = part.into();
        out.own.push(Own { part, on, set, auto });
    }
    out
}

/// Volume automation: a move per section that is off as a whole, then one per phrase that still is. The first report is of the song,
/// and each of the others of a part with a level of its own, which is off as a whole by that level.
fn moves(reports: &[Report]) -> Vec<[f64; 3]> {
    let sections = reports[0].sections.iter().filter(|x| x.status == Status::Fix);
    let mut out: Vec<[f64; 3]> = sections.map(|x| [x.start, x.end, step(-x.diff, 0.5)]).collect();
    let sections = out.clone();
    let mut phrases: Vec<&Phrase> = reports.iter().flat_map(|r| &r.phrases).collect();
    phrases.sort_by(|a, b| a.start.total_cmp(&b.start));
    for (i, p) in phrases.iter().enumerate() {
        let middle = (p.start + p.end) / 2.0;
        let lifted = sections.iter().find(|m| m[0] <= middle && middle < m[1]).map_or(0.0, |m| m[2]);
        let need = p.orig - p.yours;
        if (need - lifted).abs() >= RIDE_MIN {
            let before = i.checked_sub(1).map_or(0.0, |j| phrases[j].end);
            let after = phrases.get(i + 1).map_or(f64::INFINITY, |n| n.start);
            let (start, end) = (
                p.start - ((p.start - before) / 2.0).min(0.2),
                p.end + ((after - p.end) / 2.0).min(0.6),
            );
            out.push([start, end, step(need, 0.5)]);
        }
    }
    out
}
