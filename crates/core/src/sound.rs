//! A vocal through a chain, as sound. `mixer` works out what a check would read from it, and the page plays the same.

use rayon::prelude::*;
use realfft::RealFftPlanner;

use crate::chain::{Chain, Does};
use crate::compare::biquad;
use crate::dsp::{Audio, Filter, SR};
use crate::mixer::{Repeats, impulse};

/// Samples in a millisecond.
pub(crate) const MS: usize = SR / 1000;

/// One vocal and what it goes through. `gain` is what its compressors and volume moves do, as `Rig::play` gives it: a value
/// for the start of every millisecond, without the fader.
pub struct Voice<'a> {
    pub vocal: &'a Audio,
    pub chain: &'a Chain,
    pub gain: &'a [f32],
}

pub(crate) fn amp(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}

/// How far under its loudest moment a sound is gone, in dB.
const GONE: f64 = 60.0;

/// What runs beside a voice, ready to be played.
enum Beside<'a> {
    Echo(&'a Repeats),
    /// How loud a reverb is, and its answer to a click on either side.
    Verb(f64, [Vec<f32>; 2]),
}

/// All the voices together, without the music: `length` samples, or more while a reverb or an echo can still be heard.
pub fn sound(voices: &[Voice], length: usize) -> Audio {
    let ready: Vec<(&Voice, Vec<Beside>)> = voices.iter().map(|v| (v, beside(v.chain))).collect();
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

fn beside(chain: &Chain) -> Vec<Beside<'_>> {
    let mut is_second = false;
    let working = chain.sends.iter().filter(|b| b.works());
    let ready = working.filter_map(|b| match &b.does {
        Does::Echo(d) => Some(Beside::Echo(d)),
        Does::Verb(room) => {
            let mut sides = impulse(room, 0);
            // Every reverb is made of the same noise. A second one gets its sides swapped, so that the two have nothing in
            // common, as the readings take it.
            if is_second {
                sides.reverse();
                sides[0].iter_mut().for_each(|x| *x = -*x);
            }
            is_second = !is_second;
            Some(Beside::Verb(room.send, sides))
        }
        Does::Eq { .. } | Does::Comp(_) | Does::Fader(_) => None,
    });
    ready.collect()
}

fn step(d: &Repeats) -> usize {
    ((d.ms * MS as f64).round() as usize).max(1)
}

impl Beside<'_> {
    /// How many samples it goes on after the voice.
    fn rings(&self) -> usize {
        match self {
            Beside::Echo(d) => step(d) * (GONE / -d.feedback).ceil().clamp(1.0, GONE) as usize,
            Beside::Verb(_, sides) => sides[0].len(),
        }
    }
}

impl Voice<'_> {
    fn add_to(&self, out: &mut Audio, sends: &[Beside]) {
        let dry = self.dry();
        for (side, dry) in out.0.iter_mut().zip(&dry) {
            side.iter_mut().zip(dry).for_each(|(o, x)| *o += x);
        }
        for send in sends {
            match send {
                Beside::Echo(d) => out.0.par_iter_mut().zip(&dry).for_each(|(side, dry)| echo(dry, d, side)),
                Beside::Verb(level, sides) => {
                    let half = (amp(*level) / 2.0) as f32;
                    let mono: Vec<f32> = dry[0].iter().zip(&dry[1]).map(|(l, r)| (l + r) * half).collect();
                    reverb(&mono, sides, out);
                }
            }
        }
    }

    /// The voice after its EQs, its gain and the fader: what the sends hear.
    fn dry(&self) -> [Vec<f32>; 2] {
        let eqs = self.chain.steps.iter().filter(|b| b.works()).filter_map(|b| match &b.does {
            Does::Eq { bands } => Some(bands),
            _ => None,
        });
        let bands: Vec<_> = eqs.flatten().map(biquad).collect();
        let level = amp(self.chain.level().0);
        let last = self.gain.last().copied().unwrap_or(1.0);
        let at = |j: usize| f64::from(self.gain.get(j).copied().unwrap_or(last)) * level;
        let mut sides = self.vocal.0.clone();
        sides.par_iter_mut().for_each(|side| {
            let mut filters: Vec<Filter> = bands.iter().copied().map(Filter::new).collect();
            for (j, part) in side.chunks_mut(MS).enumerate() {
                let (from, to) = (at(j), at(j + 1));
                for (i, x) in part.iter_mut().enumerate() {
                    let toned = filters.iter_mut().fold(f64::from(*x), |x, f| f.next(x));
                    // In a straight line from one millisecond to the next: a step would crackle.
                    *x = (toned * (from + (to - from) * i as f64 / MS as f64)) as f32;
                }
            }
        });
        sides
    }
}

/// Adds what a delay makes of `dry`. It feeds itself, so each repeat is `feedback` under the one before.
fn echo(dry: &[f32], d: &Repeats, out: &mut [f32]) {
    let step = step(d);
    let [level, again] = [d.level, d.feedback].map(|db| amp(db) as f32);
    let mut wet = vec![0f32; out.len()];
    for i in step..out.len() {
        wet[i] = level * dry.get(i - step).copied().unwrap_or(0.0) + again * wet[i - step];
        out[i] += wet[i];
    }
}

/// Adds what a room makes of `mono`, one long block after another: left and right are the room's two answers to it.
fn reverb(mono: &[f32], sides: &[Vec<f32>; 2], out: &mut Audio) {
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
    // Only as many at once as there are cores: a block is as large as the room is long.
    let batch = hop * rayon::current_num_threads();
    for (n, some) in mono.chunks(batch).enumerate() {
        let blocks: Vec<[Vec<f32>; 2]> = some.par_chunks(hop).map(through).collect();
        for (k, block) in blocks.iter().enumerate() {
            for (side, wet) in out.0.iter_mut().zip(block) {
                side.iter_mut().skip(n * batch + k * hop).zip(wet).for_each(|(o, w)| *o += w);
            }
        }
    }
}
