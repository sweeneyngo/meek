//! A vocal through a chain, as sound. `mixer` works out what a check would read from it, and the page plays the same.

use std::borrow::Cow;

use rayon::prelude::*;
use realfft::RealFftPlanner;

use crate::chain::{Chain, Does};
use crate::compare::{Band, biquad};
use crate::dsp::{Audio, Filter, SR};
use crate::mixer::{Repeats, Room, impulse};
use crate::places::Places;

/// Samples in a millisecond.
pub(crate) const MS: usize = SR / 1000;

/// One vocal and what it goes through, which may be set in another way in some parts of its song. `gain` is what its
/// compressors and volume moves do, as `Rig::play` gives it: a value for the start of every millisecond, without the fader.
pub struct Voice<'a> {
    pub vocal: &'a Audio,
    pub places: &'a Places,
    pub gain: &'a [f32],
}

pub(crate) fn amp(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}

/// How far under its loudest moment a sound is gone, in dB.
const GONE: f64 = 60.0;
/// How long one part takes to fade into the next, in milliseconds. Switched at once, a note held over the border would click.
const FADE: usize = 20;
/// An EQ begins to listen at least this many milliseconds before its part, so that it has settled when it is heard.
const WARM: usize = 500;

/// How far one way that a block is set is open at the start of every millisecond, from 0 to 1. None if it always is, all the way.
/// While one closes the next opens, and the two add up to 1.
struct Gate(Option<Vec<f32>>);

impl Gate {
    fn of(holds: Option<Vec<bool>>) -> Gate {
        Gate(holds.map(|holds| {
            let edge = |at: Option<&bool>| std::iter::repeat_n(at.is_some_and(|x| *x), FADE / 2);
            let around: Vec<bool> = edge(holds.first()).chain(holds.iter().copied()).chain(edge(holds.last())).collect();
            let share = |near: &[bool]| near.iter().filter(|x| **x).count() as f32 / near.len() as f32;
            around.windows(FADE).map(share).collect()
        }))
    }

    /// At the start and at the end of a millisecond.
    fn at(&self, j: usize) -> [f32; 2] {
        let Some(open) = &self.0 else { return [1.0; 2] };
        [j, j + 1].map(|j| open.get(j).or(open.last()).copied().unwrap_or(0.0))
    }

    /// Whether nothing comes through for this many milliseconds from `j` on.
    fn is_shut(&self, j: usize, long: usize) -> bool {
        let shut = |open: &Vec<f32>| (j..=j + long).all(|j| open.get(j).or(open.last()).is_none_or(|x| *x == 0.0));
        self.0.as_ref().is_some_and(shut)
    }

    /// Lets through only what comes while it is open.
    fn close(&self, x: &mut [f32]) {
        if self.0.is_none() {
            return;
        }
        for (j, part) in x.chunks_mut(MS).enumerate() {
            let [from, to] = self.at(j);
            for (i, x) in part.iter_mut().enumerate() {
                *x *= from + (to - from) * i as f32 / MS as f32;
            }
        }
    }
}

/// What runs beside a voice, ready to be played. The gate is before it, so what is in it already rings on over a border.
enum Beside<'a> {
    Echo(&'a Repeats, Gate),
    /// How loud a reverb is, and its answer to a click on either side.
    Verb(f64, [Vec<f32>; 2], Gate),
}

/// All the voices together, without the music: `length` samples, or more while a reverb or an echo can still be heard.
pub fn sound(voices: &[Voice], length: usize) -> Audio {
    let ready: Vec<(&Voice, Vec<Beside>)> = voices.iter().map(|v| (v, beside(v.places))).collect();
    let end = |(v, sends): &(&Voice, Vec<Beside>)| v.vocal.len() + sends.iter().map(Beside::rings).max().unwrap_or(0);
    let mut out = Audio::zeros(ready.iter().map(end).fold(length, usize::max));
    for (voice, sends) in &ready {
        voice.add_to(&mut out, sends);
    }
    let loudest = out.0.iter().flatten().fold(0f32, |top, x| top.max(x.abs()));
    let gone = loudest * amp(-GONE) as f32;
    let last = |side: &Vec<f32>| side.iter().rposition(|x| x.abs() > gone).map_or(0, |at| at + 1);
    let heard = out.0.iter().map(last).fold(length, usize::max);
    out.0.iter_mut().for_each(|side| side.truncate(heard));
    out
}

/// The sends that do something. One with values of its own in a part is one more, which hears the voice only there.
fn beside(places: &Places) -> Vec<Beside<'_>> {
    let mut out = Vec::new();
    let mut before = 0;
    for i in 0..places.chains[0].sends.len() {
        let mut is_reverb = false;
        for (does, holds) in places.different(|chain| chain.sends.get(i).filter(|b| b.works()).map(|b| &b.does)) {
            let gate = Gate::of(holds);
            match does {
                Does::Echo(d) => out.push(Beside::Echo(d, gate)),
                Does::Verb(room) => {
                    let is_whole = places.chains.len() == 1;
                    out.push(Beside::Verb(room.send, answer(room, before, is_whole), gate));
                    is_reverb = true;
                }
                Does::Eq { .. } | Does::Comp(_) | Does::Fader(_) => {}
            }
        }
        before += u32::from(is_reverb);
    }
    out
}

/// A room's answer to a click, after so many other reverbs. Two of the same noise would add up as one sound, and the readings take
/// each as its own. So the second gets its sides swapped, and the next two another noise. A block keeps its noise in every part:
/// what it hears in one, it doesn't hear in another, so there is nothing to add up.
fn answer(room: &Room, before: u32, is_whole: bool) -> [Vec<f32>; 2] {
    // Without values for a part, a song stays as it always was, where a third reverb has the noise of the first.
    let mut sides = impulse(room, if is_whole { 0 } else { before / 2 });
    if before % 2 == 1 {
        sides.reverse();
        sides[0].iter_mut().for_each(|x| *x = -*x);
    }
    sides
}

fn step(d: &Repeats) -> usize {
    ((d.ms * MS as f64).round() as usize).max(1)
}

impl Beside<'_> {
    /// How many samples it goes on after the voice.
    fn rings(&self) -> usize {
        match self {
            Beside::Echo(d, _) => step(d) * (GONE / -d.feedback).ceil().clamp(1.0, GONE) as usize,
            Beside::Verb(_, sides, _) => sides[0].len(),
        }
    }
}

/// The bands of all the EQs that work, one after the other.
fn tone(chain: &Chain) -> Vec<Band> {
    let eqs = chain.steps.iter().filter(|b| b.works()).filter_map(|b| match &b.does {
        Does::Eq { bands } => Some(bands),
        _ => None,
    });
    eqs.flatten().cloned().collect()
}

impl Voice<'_> {
    fn add_to(&self, out: &mut Audio, sends: &[Beside]) {
        let dry = self.dry();
        for (side, dry) in out.0.iter_mut().zip(&dry) {
            side.iter_mut().zip(dry).for_each(|(o, x)| *o += x);
        }
        for send in sends {
            match send {
                Beside::Echo(d, gate) => out.0.par_iter_mut().zip(&dry).for_each(|(side, dry)| {
                    let mut sent = Cow::Borrowed(dry.as_slice());
                    if gate.0.is_some() {
                        gate.close(sent.to_mut());
                    }
                    echo(&sent, d, side);
                }),
                Beside::Verb(level, sides, gate) => {
                    let half = (amp(*level) / 2.0) as f32;
                    let mut mono: Vec<f32> = dry[0].iter().zip(&dry[1]).map(|(l, r)| (l + r) * half).collect();
                    gate.close(&mut mono);
                    reverb(&mono, gate.0.is_some(), sides, out);
                }
            }
        }
    }

    /// The voice after its EQs, its gain and the fader: what the sends hear. Where a part has a tone of its own, one EQ fades into
    /// the other. How much further up the fader is there is in the gain.
    fn dry(&self) -> [Vec<f32>; 2] {
        let ways = self.places.different(|chain| Some(tone(chain))).into_iter();
        let ways: Vec<(Vec<_>, Gate)> = ways
            .map(|(bands, holds)| (bands.iter().map(biquad).collect(), Gate::of(holds)))
            .collect();
        let level = amp(self.places.chains[0].level().0);
        let last = self.gain.last().copied().unwrap_or(1.0);
        let at = |j: usize| f64::from(self.gain.get(j).copied().unwrap_or(last)) * level;
        let mut sides = self.vocal.0.clone();
        sides.par_iter_mut().for_each(|side| {
            let mut eqs: Vec<Option<Vec<Filter>>> = ways.iter().map(|_| None).collect();
            for (j, part) in side.chunks_mut(MS).enumerate() {
                let mut all = [0f64; MS];
                for ((bands, gate), eq) in ways.iter().zip(&mut eqs) {
                    if j.is_multiple_of(WARM) {
                        let kept = eq.take().unwrap_or_else(|| bands.iter().copied().map(Filter::new).collect());
                        *eq = (!gate.is_shut(j, 2 * WARM)).then_some(kept);
                    }
                    let Some(filters) = eq else { continue };
                    let [from, to] = gate.at(j).map(f64::from);
                    for (i, (sum, x)) in all.iter_mut().zip(&*part).enumerate() {
                        let toned = filters.iter_mut().fold(f64::from(*x), |x, f| f.next(x));
                        *sum += toned * (from + (to - from) * i as f64 / MS as f64);
                    }
                }
                let (from, to) = (at(j), at(j + 1));
                for (i, (x, toned)) in part.iter_mut().zip(all).enumerate() {
                    // In a straight line from one millisecond to the next: a step would crackle.
                    *x = (toned * (from + (to - from) * i as f64 / MS as f64)) as f32;
                }
            }
        });
        sides
    }
}

/// Adds what a delay makes of `sent`, one repeat after another. It feeds itself, so each is `feedback` under the one before.
fn echo(sent: &[f32], d: &Repeats, out: &mut [f32]) {
    let step = step(d);
    let [level, again] = [d.level, d.feedback].map(|db| amp(db) as f32);
    let mut wet = vec![0f32; step];
    for (n, out) in out.chunks_mut(step).skip(1).enumerate() {
        let heard = sent
            .get(n * step..)
            .unwrap_or_default()
            .iter()
            .copied()
            .chain(std::iter::repeat(0.0));
        for ((o, wet), x) in out.iter_mut().zip(&mut wet).zip(heard) {
            *wet = level * x + again * *wet;
            *o += *wet;
        }
    }
}

/// Adds what a room makes of `mono`, one long block after another: left and right are the room's two answers to it. If only some
/// parts are sent there, the blocks begin where something comes, and it costs no more than those parts are long.
fn reverb(mono: &[f32], in_parts: bool, sides: &[Vec<f32>; 2], out: &mut Audio) {
    let tail = sides[0].len();
    let size = (2 * tail).next_power_of_two();
    let mut planner = RealFftPlanner::<f32>::new();
    let (forward, back) = (planner.plan_fft_forward(size), planner.plan_fft_inverse(size));
    let spectrum = |x: &[f32]| {
        let mut padded = vec![0f32; size];
        padded[..x.len()].copy_from_slice(x);
        let mut spectrum = forward.make_output_vec();
        forward.process(&mut padded, &mut spectrum).expect("reverb fft");
        spectrum
    };
    let rooms = [spectrum(&sides[0]), spectrum(&sides[1])];
    let through = |block: &[f32]| {
        let voice = spectrum(block);
        rooms.each_ref().map(|room| {
            let mut both: Vec<_> = voice.iter().zip(room).map(|(a, b)| a * b / size as f32).collect();
            both[0].im = 0.0;
            both[size / 2].im = 0.0;
            let mut wet = back.make_output_vec();
            back.process(&mut both, &mut wet).expect("reverb ifft");
            wet
        })
    };
    let hop = size - tail;
    let mut starts = Vec::new();
    let mut at = 0;
    while at < mono.len() {
        if in_parts {
            let Some(silent) = mono[at..].iter().position(|x| *x != 0.0) else {
                break;
            };
            at += silent;
        }
        starts.push(at);
        at += hop;
    }
    // Only as many at once as there are cores: a block is as large as the room is long.
    for some in starts.chunks(rayon::current_num_threads()) {
        let block = |&at: &usize| through(&mono[at..(at + hop).min(mono.len())]);
        let blocks: Vec<[Vec<f32>; 2]> = some.par_iter().map(block).collect();
        for (&at, block) in some.iter().zip(&blocks) {
            for (side, wet) in out.0.iter_mut().zip(block) {
                side.iter_mut().skip(at).zip(wet).for_each(|(o, w)| *o += w);
            }
        }
    }
}
