//! A chain laid over its song: which values hold in which part, from one frame to another.

use serde::Serialize;

use crate::chain::{Chain, Does};
use crate::dsp::{FPS, HOP, SR};
use crate::features::Profile;
use crate::recipe::Unit;

/// How far a border stays away from a line, in seconds, where the rest is long enough.
const CLEAR: f64 = 0.1;
/// Milliseconds in a frame.
const PER_FRAME: usize = 1000 * HOP / SR;

/// Every way that a chain is set in a song. A part without anything of its own is no place: there the song's values hold.
pub struct Places {
    /// The song's first, then one for each of `parts`. None of them has an `own` any more.
    pub(crate) chains: Vec<Chain>,
    parts: Vec<String>,
    /// All frames in their order, as from, to, and which of `chains` holds there.
    pub(crate) runs: Vec<[usize; 3]>,
    /// The parts that the chain has values for and the song doesn't have.
    pub lost: Vec<String>,
}

/// One way that an EQ, a reverb or an echo is set, and when that holds, for whoever lets it be heard: in the song, or in a `part`
/// where the block has something of its own. It is here even if it changes nothing, or never holds. So how many there are
/// goes by the chain alone, and not by how far a knob is turned.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Way {
    pub id: u32,
    #[serde(flatten)]
    pub does: Does,
    pub part: Option<String>,
    pub works: bool,
    /// Start and end of each time that it holds, in seconds.
    pub at: Vec<[f64; 2]>,
}

impl Places {
    pub(crate) fn of(chain: &Chain, song: &Profile, frames: usize) -> Places {
        let (mut parts, mut lost): (Vec<String>, Vec<String>) = (Vec::new(), Vec::new());
        for own in chain.blocks().flat_map(|b| &b.own) {
            let there = song.sections.iter().any(|s| s.2 == own.part);
            let names = if there { &mut parts } else { &mut lost };
            if !names.contains(&own.part) {
                names.push(own.part.clone());
            }
        }
        let mut at = vec![0; frames];
        for (stretch, part) in stretches(song, &parts) {
            let [a, b] = stretch.map(|s| ((s * FPS).round() as usize).min(frames));
            at[a..b.max(a)].fill(part + 1);
        }
        let mut runs: Vec<[usize; 3]> = Vec::new();
        for same in at.chunk_by(|a, b| a == b) {
            let from = runs.last().map_or(0, |run| run[1]);
            runs.push([from, from + same.len(), same[0]]);
        }
        let there = parts.iter().map(|part| chain.within(Some(part)));
        Places {
            chains: std::iter::once(chain.within(None)).chain(there).collect(),
            parts,
            runs,
            lost,
        }
    }

    /// Something for every frame, from its place and its number.
    pub(crate) fn each(&self, of: impl Fn(usize, usize) -> f64) -> Vec<f64> {
        let mut out = Vec::with_capacity(self.frames());
        for &[from, to, place] in &self.runs {
            out.extend((from..to).map(|t| of(place, t)));
        }
        out
    }

    /// The blocks that change nothing the way they are set anywhere, whether they are on or off.
    pub fn rests(&self) -> Vec<u32> {
        let rests = |i: &usize| self.chains.iter().filter_map(|c| c.blocks().nth(*i)).all(|b| b.does.rests());
        let song = self.chains[0].blocks().enumerate();
        song.filter(|(i, _)| rests(i)).map(|(_, b)| b.id).collect()
    }

    /// All the ways that the EQs, reverbs and echoes of `chain` are set. It is the one that these places are of.
    pub fn ways(&self, chain: &Chain) -> Vec<Way> {
        let mut out = Vec::new();
        for (i, block) in chain.blocks().enumerate() {
            if matches!(block.does.unit(), Unit::Comp | Unit::Level) {
                continue;
            }
            let own = |place: usize| place > 0 && block.own.iter().any(|own| own.part == self.parts[place - 1]);
            for (place, there) in self.chains.iter().enumerate().filter(|(place, _)| *place == 0 || own(*place)) {
                let Some(set) = there.blocks().nth(i) else { continue };
                let holds = |run: &&[usize; 3]| run[2] == place || (place == 0 && !own(run[2]));
                let mut at: Vec<[f64; 2]> = Vec::new();
                for [start, end] in self.runs.iter().filter(holds).map(|run| self.seconds(run)) {
                    match at.last_mut() {
                        Some(last) if last[1] >= start => last[1] = end,
                        _ => at.push([start, end]),
                    }
                }
                out.push(Way {
                    id: block.id,
                    does: set.does.clone(),
                    part: place.checked_sub(1).map(|p| self.parts[p].clone()),
                    works: set.works(),
                    at,
                });
            }
        }
        out
    }

    /// The different things that `of` finds in the places. With each goes whether it holds, for every millisecond, or None if it
    /// always does.
    pub(crate) fn different<'a, X: Clone + PartialEq>(&'a self, of: impl Fn(&'a Chain) -> Option<X>) -> Vec<(X, Option<Vec<bool>>)> {
        let there: Vec<Option<X>> = self.chains.iter().map(of).collect();
        let mut out = Vec::new();
        for (i, one) in there.iter().enumerate().filter(|(i, one)| !there[..*i].contains(one)) {
            let Some(found) = one else { continue };
            let (here, others): (Vec<_>, Vec<_>) = self.runs.iter().partition(|run| there[run[2]] == there[i]);
            if others.is_empty() {
                out.push((found.clone(), None));
            } else if !here.is_empty() {
                let mut holds = vec![false; self.frames() * PER_FRAME];
                for run in here {
                    let [from, to] = self.borders(run).map(|t| (t * PER_FRAME as f64) as usize);
                    holds[from..to].fill(true);
                }
                out.push((found.clone(), Some(holds)));
            }
        }
        out
    }

    fn frames(&self) -> usize {
        self.runs.last().map_or(0, |run| run[1])
    }

    /// Values change in the middle between two frames, as the gain does.
    fn borders(&self, &[from, to, _]: &[usize; 3]) -> [f64; 2] {
        [from, to].map(|t| {
            let is_edge = t == 0 || t == self.frames();
            t as f64 - if is_edge { 0.0 } else { 0.5 }
        })
    }

    fn seconds(&self, run: &[usize; 3]) -> [f64; 2] {
        self.borders(run).map(|t| t / FPS)
    }
}

/// A chain as it is in the song, all through, for a sound that has no parts.
impl From<&Chain> for Places {
    fn from(chain: &Chain) -> Places {
        Places {
            chains: vec![chain.within(None)],
            parts: Vec::new(),
            runs: Vec::new(),
            lost: Vec::new(),
        }
    }
}

/// Start and end in seconds each time that one of these `parts` comes, and which one it is. A line that goes over a border is with
/// the part that its middle is in, as in every reading. So the border moves into the rest beside it, and no line changes its
/// sound halfway.
pub(crate) fn stretches(song: &Profile, parts: &[String]) -> Vec<([f64; 2], usize)> {
    let border = |at: f64| {
        let [mut end, mut start] = [f64::NEG_INFINITY, f64::INFINITY];
        for (span, line) in song.spans.iter().zip(&song.phrases) {
            if f64::midpoint(line[0], line[1]) < at {
                end = end.max(span[1] as f64 / FPS);
            } else {
                start = start.min(span[0] as f64 / FPS);
            }
        }
        let clear = ((start - end) / 2.0).clamp(0.0, CLEAR);
        at.max(end + clear).min(start - clear)
    };
    let which = |name: &String| parts.iter().position(|part| part == name);
    let there = song.sections.iter().filter_map(|s| Some((s, which(&s.2)?)));
    there.map(|(s, part)| ([border(s.0), border(s.1)], part)).collect()
}
