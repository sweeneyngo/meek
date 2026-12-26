//! The match for a finished song whose original has another reverb or echo in one part. Nobody turns a knob on it afterwards, so a part
//! only gets values of its own if the song reads nearer to the original by that.

use rayon::prelude::*;
use serde_json::Map;

use crate::careful::{By, Guess, TOO_WIDE};
use crate::chain::{Block, Chain, Does};
use crate::mixer::{Rig, Room};
use crate::parts::Parts;
use crate::recipe::{FAINTEST, LINES, LOUDEST, USUAL, Unit, owned};
use crate::space::FLOOR;

/// How much nearer to the original the song has to read, in dB, see `off`. Those with alike parts came to 2.3, and nearly all others
/// to over 4.
const NEARER: f64 = 3.0;
/// A part may read further from the original by this much, in dB, or by what the song gains if that is more: two lines say little.
const FURTHER: f64 = 2.0;
/// The original's own voice has to be wider, or its rests louder, by this much, in dB, where a part gets so much more. In every song
/// that was tried it was by 4 or more.
const CLEAR: f64 = 3.0;
/// If one in so many lines of a part has the reverb of the rest, the part is cut in the wrong place.
const STRANGE: usize = 4;
/// The most that one reading counts for, in dB.
const MOST: f64 = 20.0;

type Match = (Chain, Option<Guess>);

impl Rig {
    /// A match as `matched` finds it, but for a reverb that it can't be sure of. The reason, if it is a guess. Where the original's
    /// reverb or echo is another one in a part, that part gets its own.
    pub fn careful(&self, chain: &Chain) -> Result<Match, String> {
        let ids: Vec<u32> = chain.blocks().filter(|b| b.is_open()).map(|b| b.id).collect();
        let chain = &chain.asked(&ids);
        // Side by side, so a song with alike parts takes no longer.
        let (one, by_part) = rayon::join(|| self.in_one(chain), || self.by_part(chain));
        let (one, by_part) = (one?, by_part?);
        // Whatever else sounds in the rests sounds in some parts more than in others.
        if by_part.is_empty() || one.1 == Some(Guess::Misread) {
            return Ok(one);
        }
        let before = self.off(&one.0)?;
        let was = mean(&before);
        let mut best = (was - NEARER, one);
        for found in by_part {
            let after = self.off(&found.0)?;
            let most = FURTHER.max(was - mean(&after));
            let further = after.iter().zip(&before).any(|(a, b)| a.0 >= LINES && a.1 > b.1 + most);
            if !further && mean(&after) < best.0 {
                best = (mean(&after), found);
            }
        }
        Ok(best.1)
    }

    /// How far a voice behind `chain` is from the original's in each part, by how wide it is and how loud its tail is, in dB, and how
    /// many lines the part has. In every song that was tried, what brought both nearer brought the sound nearer too.
    fn off(&self, chain: &Chain) -> Result<Vec<(usize, f64)>, String> {
        let take = self.play(chain);
        let of = |part| {
            let lines = self.lines_in(part);
            Ok((count(&lines), sum(self.over(&lines).too_wet(&take)?)))
        };
        self.parts().into_par_iter().map(of).collect()
    }

    /// The ways of giving parts their own reverb and echo that are worth holding against one setting. None if all parts are alike.
    fn by_part(&self, chain: &Chain) -> Result<Vec<Match>, String> {
        let found = self.settled(chain, Parts::Heard)?;
        // A reverb that is only brighter or darker in a part is as often the singer.
        if !gives(&found, &["send", "level", "decay", "feedback"]) {
            return Ok(Vec::new());
        }
        let all = match found.open(Unit::Room).pop().and_then(|id| found.block(id)) {
            Some(verb) => self.with_better_rooms(chain, &found, verb)?,
            None => vec![(self.held(found), None)],
        };
        Ok(all.into_iter().filter(|(chain, _)| self.differs_as(chain)).collect())
    }

    /// Whether the original by itself differs as the parts of `chain` do. Its voice is wider where it has more reverb, in each line and
    /// whatever you sing, and its rests are louder where it has more echo.
    fn differs_as(&self, chain: &Chain) -> bool {
        let amount = |b: &Block| b.does.knobs().get(b.does.main()).and_then(serde_json::Value::as_f64);
        let mut own: Vec<(&str, Unit, f64)> = Vec::new();
        for b in chain.sends.iter().filter(|b| b.is_open()) {
            for part in b.own.iter().filter(|own| own.auto.iter().any(|knob| knob == b.does.main())) {
                let there = chain.within(Some(&part.part));
                let more = there
                    .block(b.id)
                    .and_then(amount)
                    .zip(amount(b))
                    .map_or(0.0, |(there, song)| there - song);
                own.push((&part.part, b.does.unit(), more));
            }
        }
        own.retain(|(.., more)| more.abs() >= CLEAR);
        let mut rest = vec![false; self.count_of_lines()];
        for part in self.parts() {
            if !own.iter().any(|(own, ..)| Some(*own) == part) {
                rest.iter_mut().zip(self.lines_in(part)).for_each(|(all, line)| *all |= line);
            }
        }
        let read = |lines: &[bool], unit: Unit| {
            let there = self.reference.over(lines);
            if unit == Unit::Room { there.width } else { there.space.tail_early }
        };
        let is_so = |(part, unit, more): &(&str, Unit, f64)| {
            let lines = self.lines_in(Some(part));
            let [here, others] = [&lines, &rest].map(|lines| read(lines, *unit));
            if (here - others) * more.signum() < CLEAR {
                return false;
            }
            // A line that is as those of the rest is on the wrong side of a border.
            let is_strange = |p: &usize| {
                let one: Vec<bool> = (0..lines.len()).map(|q| q == *p).collect();
                let one = read(&one, *unit);
                (one - others).abs() < (one - here).abs()
            };
            let strange = (0..lines.len()).filter(|p| lines[*p]).filter(is_strange).count();
            *unit != Unit::Room || STRANGE * strange < count(&lines)
        };
        rest.contains(&true) && !own.is_empty() && own.iter().all(is_so)
    }

    /// `found` as it is or with better reverbs, and the same with the reverb that `careful` would give the song, by the lines that
    /// have none of their own. `chain` is what a person has set.
    fn with_better_rooms(&self, chain: &Chain, found: &Chain, verb: &Block) -> Result<Vec<Match>, String> {
        let echoing = self.echoing_alone(found);
        let echoes = |part: &str| echoing.iter().any(|x| x == part);
        let mut rest = vec![false; self.count_of_lines()];
        let mut own = Vec::new();
        for part in self.parts() {
            let lines = self.lines_in(part);
            if !part.is_some_and(|part| echoes(part) || verb.is_own_in(part)) {
                rest.iter_mut().zip(&lines).for_each(|(all, line)| *all |= line);
            }
            let is_meeks = |part: &&str| verb.own_in(part).map_or(echoes(part), |own| !own.auto.is_empty());
            own.extend(part.filter(is_meeks).map(|part| (part, lines)));
        }
        let song = found.within(None);
        let of_song = || {
            if count(&rest) < LINES {
                return Ok(((None, None), None));
            }
            let there = self.over(&rest);
            Ok::<_, String>((there.ordinary(&song), there.better(&song, verb.id, false)?))
        };
        let of_part = |(part, lines): &(&str, Vec<bool>)| {
            let there = found.within(Some(part));
            self.over(lines).better(&there, verb.id, echoes(part))
        };
        let (of_song, of_parts) = rayon::join(of_song, || own.par_iter().map(of_part).collect::<Result<Vec<_>, String>>());
        let (((guess, ordinary), better), of_parts) = (of_song?, of_parts?);

        // All the others are found once more beside a reverb that has moved.
        let beside = |room: Option<Room>| -> Result<Match, String> {
            let song = match room {
                Some(room) if room.send <= FAINTEST => verb.does.at_rest(),
                Some(room) => Does::Verb(room),
                None => verb.does.clone(),
            };
            let asked = chain.block(verb.id).unwrap_or(verb);
            let mut set = Block {
                does: song.clone(),
                ..asked.clone()
            };
            for ((part, _), better) in own.iter().zip(&of_parts) {
                let was = || verb.own_in(part).and_then(|_| room_of(&found.within(Some(part)), verb.id));
                let Some(mut room) = better.clone().or_else(was) else { continue };
                // How wide it is stays the song's.
                if let Does::Verb(song) = &song {
                    room.width = song.width;
                }
                let held = asked.own_in(part).map(|own| own.set.clone()).unwrap_or_default();
                set = owned(&set, part, &Does::Verb(room), Some(&held));
            }
            // Another reverb that is open stays as it is, too, see `in_one`.
            let rooms = found
                .blocks()
                .filter(|b| b.does.unit() == Unit::Room && b.is_open() && b.id != verb.id);
            let mut rooms: Vec<Block> = rooms.cloned().collect();
            rooms.push(set);
            let locked = rooms.iter().map(|b| Block { lock: true, ..b.clone() });
            let again = self.settled_once(&locked.fold(found.clone(), Chain::with), Parts::Heard)?;
            Ok((self.held(rooms.into_iter().fold(again, Chain::with)), guess))
        };
        let has_moved = better.is_some() || of_parts.iter().any(Option::is_some);
        let as_found = || {
            if has_moved {
                beside(better)
            } else {
                Ok((self.held(found.clone()), guess))
            }
        };
        let (first, second) = rayon::join(as_found, || ordinary.map(|room| beside(Some(room))).transpose());
        Ok(std::iter::once(first?).chain(second?).collect())
    }

    /// A reverb for these lines that brings the voice nearer to the original than the one in `found`, if there is one. What you do in
    /// the rests can hide how loud a reverb is, or make it seem longer or shorter. How wide the voice is still says how much of it
    /// there is. Where only these lines echo, nothing else does.
    fn better(&self, found: &Chain, id: u32, echoes: bool) -> Result<Option<Room>, String> {
        let Some(room) = room_of(found, id) else {
            return Ok(None);
        };
        let (orig, bare) = (&self.reference.space, found.rested(&[id]));
        let now = self.too_wet(&self.play(found))?;
        if echoes {
            let is_narrow = now[0] < -2.0 * TOO_WIDE;
            return if is_narrow {
                self.solve_room(&bare, id, &Map::new())
            } else {
                Ok(None)
            };
        }
        if orig.tail_early <= FLOOR || now[0].abs() <= TOO_WIDE {
            return Ok(None);
        }
        let start = Room {
            decay: if orig.tail_rt60.is_finite() { orig.tail_rt60 } else { USUAL.decay },
            width: room.width,
            ..USUAL
        };
        let better = self.like_the_original(&bare, id, start, By::Width, LOUDEST);
        let then = self.too_wet(&self.play(&found.set(id, &Does::Verb(better.clone()))))?;
        Ok((sum(then) < sum(now)).then_some(better))
    }
}

/// Whether a match gave a part one of these knobs.
fn gives(chain: &Chain, knobs: &[&str]) -> bool {
    let mut all = chain
        .blocks()
        .filter(|b| b.is_open())
        .flat_map(|b| &b.own)
        .flat_map(|own| &own.auto);
    all.any(|knob| knobs.contains(&knob.as_str()))
}

fn count(lines: &[bool]) -> usize {
    lines.iter().filter(|line| **line).count()
}

/// By how much a voice is off in both of what `too_wet` reads.
fn sum(off: [f64; 2]) -> f64 {
    off.iter().filter(|x| x.is_finite()).map(|x| x.abs().min(MOST)).sum()
}

/// The same for a song, line for line.
fn mean(parts: &[(usize, f64)]) -> f64 {
    let lines: usize = parts.iter().map(|(lines, _)| lines).sum();
    parts.iter().map(|(lines, off)| *lines as f64 * off).sum::<f64>() / lines.max(1) as f64
}

fn room_of(chain: &Chain, id: u32) -> Option<Room> {
    match &chain.block(id)?.does {
        Does::Verb(room) => Some(room.clone()),
        _ => None,
    }
}
