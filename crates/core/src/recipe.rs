//! Finds the settings that bring a vocal to the original, trying each one through `mixer` first.
//! Every effect is worked out with the others in place, because each one moves the others' readings.

use serde::{Deserialize, Serialize};

use crate::chain::{Block, Chain, Does, Fader, NO_PARTS};
use crate::compare::{DECAY_ROOM, DELAY_TIME_TOL, Report, Status, repeats_fill, sides, sides_clear};
use crate::dsp::{NB, T};
use crate::mixer::{Comp, Repeats, Rig, Room, Settings, high_cut, low_cut};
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
/// As quiet as an echo gets.
const FAINTEST_ECHO: f64 = -36.0;
/// The reverb and the end of a word sound at an echo's time too, so it reads louder than it is. It is taken to be at most this much
/// softer than it was read, in dB.
const ECHO_ROOM: f64 = 4.0;
/// Beside one that the chain has already, an echo this far under the original's is not worth adding: three quarters are there.
const NEXT_TO_NOTHING: f64 = 12.0;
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
    /// between words, which a compressor would otherwise be asked to do. All that it sets begins at rest, so it doesn't matter
    /// where those knobs stood. `part` is for one part of the song alone.
    pub fn matched(&self, chain: &Chain, part: Option<&str>) -> Result<Chain, String> {
        let mut s = chain.rested();
        for _ in 0..PASSES {
            for unit in [Unit::Delay, Unit::Room, Unit::Eq, Unit::Comp, Unit::Level] {
                s = self.solve_open(&s, unit, part)?.into_iter().fold(s, Chain::with);
            }
        }
        Ok(s)
    }

    /// The open blocks of a kind, set together to match the original.
    pub fn solve_open(&self, chain: &Chain, unit: Unit, part: Option<&str>) -> Result<Vec<Block>, String> {
        self.solve_all(chain, &chain.open(unit), part)
    }

    /// One block set to match the original, given the others as they are. It rests if nothing asks for it. Whether it is on or
    /// locked is up to whoever asks.
    pub fn solve(&self, chain: &Chain, id: u32, part: Option<&str>) -> Result<Block, String> {
        let mut found = self.solve_all(chain, &[id], part)?;
        found.pop().ok_or_else(|| format!("no block has the id {id}"))
    }

    /// Blocks of one kind. Only compressors come more than one at a time.
    fn solve_all(&self, chain: &Chain, ids: &[u32], part: Option<&str>) -> Result<Vec<Block>, String> {
        if part.is_some() {
            return Err(NO_PARTS.into());
        }
        let blocks: Vec<&Block> = chain.blocks().filter(|b| ids.contains(&b.id)).collect();
        let Some(last) = blocks.last() else {
            return Ok(Vec::new());
        };
        let bare = chain.off(|b| ids.contains(&b.id));
        let found = match last.does {
            Does::Eq { .. } => self.solve_eq(&bare)?,
            Does::Comp(_) => self.solve_comp(&bare, ids).map(Does::Comp),
            Does::Verb(_) => self.solve_room(&bare, last.id)?.map(Does::Verb),
            Does::Echo(_) => self.solve_delay(&bare, last.id)?.map(Does::Echo),
            Does::Fader(_) => Some(Does::Fader(self.solve_level(&bare)?)),
        };
        let set = |b: &&Block| Block {
            does: found.clone().unwrap_or_else(|| b.does.at_rest()),
            ..(*b).clone()
        };
        Ok(blocks.iter().map(set).collect())
    }

    /// What the checks after this one have to know to find meek's own EQ in a vocal.
    pub fn mixed(&self) -> Result<Mixed, String> {
        let recipe = self.matched(&Chain::usual(), None)?;
        let tone = |chain: &Chain| Ok::<_, String>(self.read(&self.play(chain))?.tone);
        Ok(Mixed {
            has: self.has().map(<[_]>::to_vec),
            asks: self.once()?.asks(&[0.0; NB]),
            tone: tone(&recipe)?,
            plain: tone(&recipe.off(|b| b.does.unit() == Unit::Eq))?,
        })
    }

    /// What the other EQs leave of meek's own. It goes by the take as it was recorded, so it is the same however often it is asked,
    /// and what the check shows is what a match sets.
    fn solve_eq(&self, bare: &Chain) -> Result<Option<Does>, String> {
        let bands = self.once()?.asks(&bare.eqs());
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
                ids.iter().fold(bare.clone(), |chain, &id| chain.set(id, one.clone()))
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
    fn solve_room(&self, bare: &Chain, id: u32) -> Result<Option<Room>, String> {
        let report = self.whole(bare)?;
        let is = |key, status| report.space.iter().any(|r| r.key == key && r.status == status);
        let orig = &self.reference.space;
        let hidden = orig.delay.is_finite() || is("tail_early", Status::Unknown);
        if !is(if hidden { "width" } else { "tail_early" }, Status::Fix) {
            return Ok(None);
        }
        let mut room = USUAL;
        if !hidden && orig.tail_rt60.is_finite() {
            room.decay = orig.tail_rt60;
        }
        // Repeats stay where the voice is, so under a delay all that is wide in a rest is the reverb. It gets no longer than it takes
        // to make the sides as loud as the original's. How wide the rests are must not decide that: too loud an echo makes them
        // narrower, and no reverb is long enough to make up for it.
        let clear = orig.delay.is_finite() && orig.tail_early >= orig.tail_floor + DECAY_ROOM && sides_clear(orig);
        let most = if hidden { LOUDEST_GUESS } else { LOUDEST };
        let alone = self.play(bare).track;
        let dry = self.tails(&alone)[0] <= FLOOR + 0.5;
        for _ in 0..8 {
            let with = bare.set(id, Does::Verb(room.clone()));
            let more = if hidden {
                if clear {
                    let now = self.tails(&self.play(&with).track);
                    room.decay = longer(room.decay, sides(orig.tail_early, orig.tail_width) - sides(now[0], now[5]));
                }
                self.reference.width - self.read(&self.play(&with))?.width
            } else {
                let take = self.play(&with);
                if orig.tail_rt60.is_nan() {
                    let wider = self.read(&take)?.width - self.reference.width;
                    room.decay = longer(room.decay, wider).clamp(USUAL.decay, LONGEST_GUESS);
                }
                let mut track = take.track;
                if dry {
                    self.hush(&mut track, &alone);
                }
                let now = self.tails(&track);
                room = nearer(room, orig, now);
                orig.tail_early - now[0]
            };
            room.send = (room.send + if more.is_finite() { more.clamp(-12.0, 12.0) } else { 0.0 }).clamp(-40.0, most);
        }
        if room.send < FAINTEST {
            return Ok(None);
        }
        Ok(Some(rounded(&room)))
    }

    /// The original's echo. None if yours has one of its own, or if one that the chain has already leaves next to nothing of it to
    /// add. Only an echo at the original's own time counts for that: at any other time it is a sound of its own.
    fn solve_delay(&self, bare: &Chain, id: u32) -> Result<Option<Repeats>, String> {
        // What yours has is asked without the chain's echoes. And in hardly any rests nobody can tell the reverb that meek set
        // from an echo of yours, so there it is left out too.
        let few = self.hardly_begun();
        let own = bare.off(|b| match b.does.unit() {
            Unit::Delay => true,
            Unit::Room => few,
            _ => false,
        });
        let found = self.whole(&own)?.delay;
        let (Status::Fix, Some(orig), None) = (found.status, found.orig, found.yours) else {
            return Ok(None);
        };
        let or = |x: f64, or: f64| if x.is_finite() { x } else { or };
        let (level, feedback) = (or(orig.level, -14.0), or(orig.feedback, -8.0).min(-1.0));
        let mut d = Repeats {
            ms: orig.ms,
            level,
            feedback,
        };
        // As near as the report lets pass is the original's own time. Two at the same time are one sound, so this one adds what is
        // missing in it, at the very time of the other, which someone set.
        let alone = bare.echoes().is_empty();
        let bare = &bare.off(|b| matches!(&b.does, Does::Echo(other) if (other.ms / orig.ms - 1.0).abs() > DELAY_TIME_TOL));
        let there = bare.echoes();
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
        let tries = if blurred || self.rests().len() < ECHO_RESTS { 0 } else { 5 };
        // Under a long reverb or in short rests the reading hardly follows the echo, which would then be turned down without end.
        let [faintest, loudest] = if alone {
            [(level - ECHO_ROOM).clamp(FAINTEST_ECHO, 0.0), 0.0]
        } else {
            [FAINTEST_ECHO, level.clamp(FAINTEST_ECHO, 0.0)]
        };
        for _ in 0..tries {
            let with = bare.set(id, Does::Echo(d.clone()));
            let [now, repeats] = self.echo_at(&with, orig.ms);
            d.level = (d.level + (level - or(now, level)).clamp(-6.0, 6.0)).clamp(faintest, loudest);
            d.feedback = (d.feedback + (feedback - or(repeats, feedback)).clamp(-4.0, 4.0)).clamp(-30.0, -1.0);
        }
        if !there.is_empty() && d.level <= (level - NEXT_TO_NOTHING).max(FAINTEST_ECHO) {
            return Ok(None);
        }
        Ok(Some(Repeats {
            level: step(d.level, 0.5),
            feedback: step(d.feedback, 0.5),
            ..d
        }))
    }

    fn solve_level(&self, bare: &Chain) -> Result<Fader, String> {
        let ridden = Fader {
            level: 0.0,
            moves: moves(&self.whole(bare)?),
        };
        let off = self.whole(&bare.set(bare.fader.id, Does::Fader(ridden.clone())))?.level;
        Ok(Fader {
            level: if off.abs() >= 0.5 { step(-off, 0.1) } else { 0.0 },
            ..ridden
        })
    }
}

/// Volume automation: a move per section that is off as a whole, then one per phrase that still is.
fn moves(r: &Report) -> Vec<[f64; 3]> {
    let mut out: Vec<[f64; 3]> = r
        .sections
        .iter()
        .filter(|x| x.status == Status::Fix)
        .map(|x| [x.start, x.end, step(-x.diff, 0.5)])
        .collect();
    let sections = out.clone();
    for (i, p) in r.phrases.iter().enumerate() {
        let middle = (p.start + p.end) / 2.0;
        let lifted = sections.iter().find(|m| m[0] <= middle && middle < m[1]).map_or(0.0, |m| m[2]);
        let need = p.orig - p.yours;
        if (need - lifted).abs() >= RIDE_MIN {
            let before = i.checked_sub(1).map_or(0.0, |j| r.phrases[j].end);
            let after = r.phrases.get(i + 1).map_or(f64::INFINITY, |n| n.start);
            let (start, end) = (
                p.start - ((p.start - before) / 2.0).min(0.2),
                p.end + ((after - p.end) / 2.0).min(0.6),
            );
            out.push([start, end, step(need, 0.5)]);
        }
    }
    out
}
