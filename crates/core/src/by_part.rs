//! The match for a finished song whose original has another reverb or echo in one part. Nobody turns a knob on it afterwards, so a part
//! only gets values of its own if the song reads nearer to the original by that.

use rayon::prelude::*;
use serde_json::Map;

use crate::careful::{By, Guess, LENGTHS, TOO_WIDE};
use crate::chain::{Block, Chain, Does};
use crate::features::widths;
use crate::mixer::{Rig, Room};
use crate::parts::Parts;
use crate::recipe::{FAINTEST, LINES, LOUDEST, USUAL, Unit, owned};
use crate::space::FLOOR;
use crate::stats::median;

/// How much nearer to the original the song has to read, in dB, see `off`. Those with alike parts came to 2.3, and nearly all others
/// to over 4.
const NEARER: f64 = 3.0;
/// The lines of a part may get further from how wide the original's are by this much, in dB, or by what the song gains if that is more:
/// two lines say little.
const FURTHER: f64 = 2.0;
/// No line may get further than this from how wide the original's is, in dB. One that does is in a part that it doesn't sound like, or
/// its part never rests, and then nobody can tell how loud its reverb is. Good songs came to 4.0, and those that ended worse to 4.8
/// and more.
const ASTRAY: f64 = 4.4;
/// The tail of a part may not get louder than the original's by more than this, in dB, unless it was. How wide a voice is says how much
/// reverb it has, but doubles make it wide too, and a reverb that is as wide as they are rings on after every line. Good songs came to
/// 4.6, and those with too much for their doubles to 7.0 and more.
const RINGS_ON: f64 = 5.5;
/// What is this far under the middle of a voice, nobody hears at its sides, in dB.
const NO_SIDES: f64 = -30.0;
/// The original's own voice has to be wider, or its rests louder, by this much, in dB, where a part gets so much more. In every song
/// that was tried it was by 4 or more.
pub(crate) const CLEAR: f64 = 3.0;
/// If one in so many lines of a part has the reverb of the rest, the part is cut in the wrong place.
const STRANGE: usize = 4;
/// The most that one reading counts for, in dB.
const MOST: f64 = 20.0;

type Match = (Chain, Option<Guess>);

/// A match as `matched` finds it, and the one that a finished song gets.
#[derive(Clone)]
pub(crate) struct Both {
    pub matched: Chain,
    pub song: Match,
}

/// How far a voice is from the original's in one part, in dB: by how wide it is and how loud its tail is, and by how wide each of its
/// lines is. In nearly every song that was tried, what brought the first two nearer brought the sound nearer too. `louder` is the tail
/// by itself.
struct Off {
    both: f64,
    louder: f64,
    lines: Vec<f64>,
}

impl Rig {
    /// A match as `matched` finds it, but for a reverb that it can't be sure of. The reason, if it is a guess. Where the original's
    /// reverb or echo is another one in a part, that part gets its own.
    pub fn careful(&self, chain: &Chain) -> Result<Match, String> {
        if *chain == Chain::usual() {
            Ok(self.usual()?.song.clone())
        } else {
            Ok(self.both(chain)?.song)
        }
    }

    /// Both matches of a chain that nobody has set anything in. A check asks for them, and then a finished song does, so they are
    /// only worked out once.
    pub(crate) fn usual(&self) -> Result<&Both, String> {
        if let Some(both) = self.as_usual.get() {
            return Ok(both);
        }
        let both = self.both(&Chain::usual())?;
        Ok(self.as_usual.get_or_init(|| both))
    }

    fn both(&self, chain: &Chain) -> Result<Both, String> {
        let ids: Vec<u32> = chain.blocks().filter(|b| b.is_open()).map(|b| b.id).collect();
        let chain = &chain.asked(&ids);
        // What there is to say about the tone is asked for on both sides, and it takes a while.
        self.once()?;
        // Side by side, so a song with alike parts takes no longer.
        let (one, by_part) = rayon::join(|| self.in_one(chain), || self.by_part(chain));
        let ((one, matched), by_part) = (one?, by_part?);
        let song = self.nearest(one, by_part)?;
        Ok(Both { matched, song })
    }

    /// One setting for all of the song, or one of those `by_part` if the song is clearly nearer to the original with it.
    fn nearest(&self, one: Match, by_part: Vec<Match>) -> Result<Match, String> {
        // Whatever else sounds in the rests sounds in some parts more than in others.
        if by_part.is_empty() || one.1 == Some(Guess::Misread) {
            return Ok(one);
        }
        let before = self.off(&one.0)?;
        let was = mean(&before, |part| part.both);
        // Files that hide a reverb hide it however the parts are set.
        let of_song = one.1;
        let mut best = (was - NEARER, one);
        for (chain, guess) in by_part {
            let after = self.off(&chain)?;
            let now = mean(&after, |part| part.both);
            if now < best.0 && !goes_astray(&before, &after) {
                best = (now, (chain, guess.or(of_song)));
            }
        }
        Ok(best.1)
    }

    /// How far a voice behind `chain` is from the original's in each part.
    fn off(&self, chain: &Chain) -> Result<Vec<Off>, String> {
        let take = self.play(chain);
        let yours = widths(&take.track, &self.reference.spans);
        let of = |part| {
            let lines = self.lines_in(part);
            let theirs = each(&lines).map(|line| self.reference.over(&line).width);
            let wide = yours.iter().zip(&lines).filter(|(_, sung)| **sung).zip(theirs);
            let wide = wide.map(|((yours, _), theirs)| (yours.max(NO_SIDES) - theirs).abs().min(MOST));
            let wet = self.over(&lines).too_wet(&take)?;
            Ok(Off {
                both: sum(wet),
                louder: wet[1],
                lines: wide.collect(),
            })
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
            let is_strange = |line: &Vec<bool>| {
                let one = read(line, *unit);
                (one - others).abs() < (one - here).abs()
            };
            let strange = each(&lines).filter(is_strange).count();
            *unit != Unit::Room || STRANGE * strange < count(&lines)
        };
        rest.contains(&true) && !own.is_empty() && own.iter().all(is_so)
    }

    /// Whether the original by itself has more reverb or echo in one part than in another, or less for a `more` under 0. By its usual
    /// line, so that a last chorus that is wetter than the others says nothing of all of them.
    pub(crate) fn has_more(&self, unit: Unit, more: f64, [part, other]: [&str; 2]) -> bool {
        let read = |part: &str| {
            let lines = self.lines_in(Some(part));
            if unit == Unit::Room {
                median(&each(&lines).map(|line| self.reference.over(&line).width).collect::<Vec<_>>())
            } else {
                self.reference.over(&lines).space.tail_early
            }
        };
        (read(part) - read(other)) * more.signum() >= CLEAR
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
            let (here, there) = (self.over(lines), found.within(Some(part)));
            let better = here.better(&there, verb.id, echoes(part))?;
            // A little reverb with music over it seems far longer than it is.
            let is_misread = |room: Room| room.send <= USUAL.send && room.decay > LENGTHS[1];
            if better.clone().or_else(|| room_of(&there, verb.id)).is_some_and(is_misread) {
                if let (Some(Guess::Files), Some(room)) = here.ordinary(&there) {
                    return Ok(Some(room));
                }
            }
            Ok::<_, String>(better)
        };
        let (of_song, of_parts) = rayon::join(of_song, || own.par_iter().map(of_part).collect::<Result<Vec<_>, String>>());
        let (((guess, ordinary), better), of_parts) = (of_song?, of_parts?);

        // All the others are found once more beside a reverb that has moved.
        let beside = |room: Option<Room>| -> Result<Chain, String> {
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
            Ok(self.held(rooms.into_iter().fold(again, Chain::with)))
        };
        let has_moved = better.is_some() || of_parts.iter().any(Option::is_some);
        let as_found = || {
            if has_moved { beside(better) } else { Ok(self.held(found.clone())) }
        };
        let (first, second) = rayon::join(as_found, || ordinary.map(|room| beside(Some(room))).transpose());
        // Bad files are why a voice gets an ordinary reverb, and only the second has one.
        let first = (first?, guess.filter(|guess| *guess != Guess::Files));
        Ok(std::iter::once(first).chain(second?.map(|chain| (chain, guess))).collect())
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

/// Each of these lines by itself.
fn each(lines: &[bool]) -> impl Iterator<Item = Vec<bool>> {
    let there = (0..lines.len()).filter(|p| lines[*p]);
    there.map(|p| (0..lines.len()).map(|q| q == p).collect())
}

/// Whether a part, or a line of it, gets much further from the original than it was, or rings on much louder. Without this, a chorus
/// that never rests got less reverb than before, the last line of a verse whose border is early got the chorus's, and doubles got
/// a reverb as wide as they are.
fn goes_astray(before: &[Off], after: &[Off]) -> bool {
    let nearer = mean(before, Off::wide) - mean(after, Off::wide);
    let mut parts = before.iter().zip(after);
    parts.any(|(was, is)| {
        let further = is.lines.len() >= LINES && is.wide() > was.wide() + FURTHER.max(nearer);
        let rings_on = is.louder - was.louder.max(0.0) > RINGS_ON;
        further || rings_on || is.lines.iter().zip(&was.lines).any(|(is, was)| is - was > ASTRAY)
    })
}

impl Off {
    /// How far its lines are off by how wide they are.
    fn wide(&self) -> f64 {
        let known: Vec<f64> = self.lines.iter().copied().filter(|x| x.is_finite()).collect();
        known.iter().sum::<f64>() / known.len().max(1) as f64
    }
}

/// By how much a voice is off in both of what `too_wet` reads.
fn sum(off: [f64; 2]) -> f64 {
    off.iter().filter(|x| x.is_finite()).map(|x| x.abs().min(MOST)).sum()
}

/// What `of` says of each part, for the song, line for line.
fn mean(parts: &[Off], of: fn(&Off) -> f64) -> f64 {
    let lines: usize = parts.iter().map(|part| part.lines.len()).sum();
    parts.iter().map(|part| part.lines.len() as f64 * of(part)).sum::<f64>() / lines.max(1) as f64
}

fn room_of(chain: &Chain, id: u32) -> Option<Room> {
    match &chain.block(id)?.does {
        Does::Verb(room) => Some(room.clone()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Each part by how much louder its tail is, and by how far off each of its lines is.
    fn astray(before: &[(f64, &[f64])], after: &[(f64, &[f64])]) -> bool {
        let off = |parts: &[(f64, &[f64])]| -> Vec<Off> {
            let part = |&(louder, lines): &(f64, &[f64])| Off {
                both: 0.0,
                louder,
                lines: lines.to_vec(),
            };
            parts.iter().map(part).collect()
        };
        goes_astray(&off(before), &off(after))
    }

    #[test]
    fn a_part_goes_astray_by_its_lines_or_by_its_tail() {
        let verse: (f64, &[f64]) = (0.0, &[1.0; 4]);
        let chorus = [(-9.0, &[9.0; 4][..]), verse];
        for (what, after, is_astray) in [
            ("all lines a little", [(0.0, &[0.0; 4][..]), (0.0, &[2.9; 4])], false),
            ("one line much", [(0.0, &[0.0; 4]), (0.0, &[1.0, 1.0, 1.0, 5.5])], true),
            ("all lines, and the song gains more", [(0.0, &[0.0; 4]), (0.0, &[4.0; 4])], false),
            ("all lines, and the song hardly gains", [(0.0, &[8.0; 4]), (0.0, &[4.0; 4])], true),
            ("a tail much louder", [(5.0, &[0.0; 4]), (6.0, &[1.0; 4])], true),
            ("no rests", [(f64::NAN, &[0.0; 4]), (f64::NAN, &[1.0; 4])], false),
        ] {
            assert_eq!(astray(&chorus, &after), is_astray, "{what}");
        }
        let [loud, still]: [(f64, &[f64]); 2] = [(10.0, &[1.0; 4]), (12.0, &[1.0; 4])];
        assert!(!astray(&[loud], &[still]), "it was too loud before");
    }
}
