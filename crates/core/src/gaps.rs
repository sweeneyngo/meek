//! The reverb and the echo of a whole song, heard in every gap between its words. After each place where the voice drops, what is
//! left can't be less than what the space still rings, and much of the time it is just that. So meek tries a reverb and an echo,
//! works out what they would leave after every drop, and keeps those that explain the most of them.

use std::f64::consts::{LN_10, PI};
use std::sync::LazyLock;

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::dsp::FPS;
use crate::features::Track;
use crate::heard::KNOWN;
use crate::sides::Sides;
use crate::stats::percentile;

/// A frame is in a drop when it is this many dB under the loudest one of the `BEFORE` frames before it, without the last two.
const DROP: f64 = 12.0;
const BEFORE: usize = 40;
/// That one is a word: less than this far under the song's loud moments, in dB. And the frame is less than that far under them.
const WORD: f64 = 25.0;
const DEEPEST: f64 = 60.0;
/// A reverb begins so many frames after the voice, because the window that a frame is read in smears it that much.
const LATE: usize = 5;
/// How far a frame that is nothing but tail strays from what the space leaves there, in dB, and how many of the frames are.
const STRAYS: f64 = 1.7;
const ONLY_TAIL: f64 = 0.3;
/// How many frames may be quieter than what the space leaves. Louder ones cost nothing: a breath, or a word that ends softly.
const QUIETER: f64 = 0.005;
/// Of each frame at least this much is the voice itself.
const DRY: f64 = 0.03;
/// Which reverbs are tried: so many lengths, from the first one on in sixths of an octave, and so many levels from the softest on.
const LENGTHS: usize = 26;
const SHORTEST: f64 = 0.3;
const LEVELS: usize = 31;
const SOFTEST: f64 = -30.0;
/// As short or as soft as this, it is none.
const NO_LENGTH: f64 = 0.33;
const NO_LEVEL: f64 = -29.5;
/// Lengths are read this much too short.
const LONGER: f64 = 1.08;
/// Which echoes are tried: from one time to another, in frames.
const TIMES: std::ops::RangeInclusive<usize> = 9..=72;
/// By how much an echo has to explain more than a reverb alone, and how loud its first repeat has to be, in dB.
const ECHO_LEAD: f64 = 200.0;
const ECHO_LEAST: f64 = -19.5;
/// The same for an echo at the time of the original's, and how near it has to be: as a share, or a frame.
const SHARED_LEAD: f64 = 100.0;
const NEAR: f64 = 0.05;
/// A repeat that falls by this much is the only one.
const ONCE: f64 = -99.0;
/// Fewer frames than this in drops, two seconds of them, say nothing.
const ENOUGH: usize = 200;
/// The two halves of the song, every other ten seconds, agree on the length when it is within so many octaves.
const HALF: usize = 1000;
const AGREE: f64 = 0.4;
/// By how much each frame has to speak for a reverb, on average.
const SPEAKS: f64 = 0.6;

/// What the gaps of a whole song say about the space around its voice.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Whole {
    /// The reverb's energy against the dry voice's, in dB, and how long it takes to fall by 60 dB. The best guess where it isn't `sure`.
    pub send: f64,
    pub rt60: f64,
    /// There is no reverb: the two numbers above are too little to be one.
    pub none: bool,
    pub sure: bool,
    /// What repeats, if anything seems to, and by how much it explains the gaps better than a reverb alone.
    pub echo: Option<Repeat>,
    pub lead: f64,
    /// How many frames are in drops.
    pub drops: usize,
    /// What of this the sides are sure of, and not the gaps. A meek that only listened to the gaps has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sides: Option<BySides>,
}

/// Which numbers of a `Whole` come from the sides of the voice.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct BySides {
    pub level: bool,
    pub length: bool,
    /// There is an echo that the gaps don't hear, so it is no part of their reverb.
    pub echo_alone: bool,
    /// The echo that the rests seem to have is none.
    pub no_echo: bool,
    /// How wide the reverb by itself is, its sides against its middle in dB.
    pub width: Option<f64>,
}

/// An echo by its time in seconds, how loud its first repeat is against the dry voice, and how much each one falls, both in dB.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Repeat {
    pub time: f64,
    pub level: f64,
    pub fall: f64,
}

impl Whole {
    /// The same with what the sides are sure of in its place.
    #[must_use]
    pub fn with_sides(mut self, sides: &Sides) -> Whole {
        let echo_alone = sides.echo.is_some() && self.echo.is_none();
        if let Some(echo) = sides.echo {
            (self.echo, self.lead) = (Some(echo), KNOWN);
        }
        // The gaps can't be sure that there is no reverb where the sides hear one. But its length alone is no use then.
        self.sure &= !(self.none && sides.rt60.is_some());
        let rt60 = sides.rt60.filter(|_| sides.level.is_some() || !self.none);
        if let Some(rt60) = rt60 {
            (self.rt60, self.none) = (rt60, false);
        }
        if let Some([send, _]) = sides.level {
            self.send = send;
        }
        self.sides = Some(BySides {
            level: sides.level.is_some(),
            length: rt60.is_some(),
            echo_alone,
            no_echo: sides.no_echo,
            width: sides.level.map(|x| x[1]),
        });
        self
    }

    /// Whether the voice drops often enough to say anything at all.
    pub fn is_heard(&self) -> bool {
        self.drops >= ENOUGH
    }
}

/// How many levels there are, a dB each, and how far the lowest is under the song's loud moments.
const BINS: usize = 120;
const LOWEST: f64 = 90.0;

/// What stands behind a voice.
#[derive(Clone, Copy, Debug)]
struct Space {
    rt: f64,
    send: f64,
    time: usize,
    level: f64,
    fall: f64,
}

const NOTHING: Space = Space {
    rt: 0.0,
    send: ONCE,
    time: 0,
    level: ONCE,
    fall: ONCE,
};

fn power(x: f64) -> f64 {
    10f64.powf(x / 10.0)
}

/// The logarithm to 1e-8, without a branch, so that several are worked out at once. It is asked for some ten million times a song.
fn ln(x: f64) -> f64 {
    // From the square root of a half to that of two, and how often that was doubled.
    const HALF_ROOT: u64 = 0x3FE6_A09E_667F_3BCD;
    let over = x.to_bits().wrapping_sub(HALF_ROOT);
    let doubled = (over as i64 >> 52) as f64;
    let m = f64::from_bits((over & 0x000F_FFFF_FFFF_FFFF) + HALF_ROOT);
    let s = (m - 1.0) / (m + 1.0);
    let q = s * s;
    doubled * std::f64::consts::LN_2 + 2.0 * s * (1.0 + q * (1.0 / 3.0 + q * (1.0 / 5.0 + q * (1.0 / 7.0 + q * (1.0 / 9.0 + q / 11.0)))))
}

/// How likely a frame is that strays so many times `STRAYS` from what the space leaves: as something louder, and as nothing but tail.
/// In steps, and how much each of the two grows until the next one.
static LIKELY: LazyLock<Vec<[f64; 4]>> = LazyLock::new(|| {
    let louder = |z: f64| {
        if z.abs() > FAR {
            f64::from(z > 0.0)
        } else {
            1.0 / (1.0 + (-1.7 * z).exp())
        }
    };
    let tail = |z: f64| (-0.5 * z * z).exp() / (STRAYS * (2.0 * PI).sqrt());
    let at = |n: usize| (n as f64 - EDGE * STEPS) / STEPS;
    (0..=(2.0 * EDGE * STEPS) as usize)
        .map(|n| {
            // On either side of `FAR` it jumps, and so it must not from one step to the next.
            let (z, next) = (at(n), at(n + 1));
            let inside = |x: f64| x.clamp(z + 1e-9, next - 1e-9);
            let (a, b) = (louder(inside(z)), louder(inside(next)));
            [a, b - a, tail(z), tail(next) - tail(z)]
        })
        .collect()
});
const FAR: f64 = 3.0;
const EDGE: f64 = 8.0;
const STEPS: f64 = 64.0;

/// So many spaces are tried in one pass.
const AT_ONCE: usize = 8;
/// So many frames are kept while a pass goes on, which is longer than any echo takes.
const KEPT: usize = 128;
/// So many likelihoods can be multiplied before anybody needs their logarithm.
const FACTORS: usize = 32;

/// One frame of a song.
struct Frame {
    y: f64,
    /// The least of it that is voice.
    dry: f64,
    /// What may be left of the music.
    music: f64,
}

/// A frame in a drop.
struct Drop {
    at: usize,
    level: f64,
    /// How common its level is among all of them.
    often: f64,
}

/// The gaps of a song, ready to be explained.
struct Drops {
    frames: Vec<Frame>,
    all: Vec<Drop>,
    /// How common each level and those over it are in drops: what a frame that still has the voice in it may be.
    over: [f64; BINS],
    top: f64,
}

impl Drops {
    fn of(v: &Track, music: &Track, first: usize, bleed: f64) -> Drops {
        let level: Vec<f64> = v.k.iter().map(|&x| 10.0 * (f64::from(x) + 1e-12).log10()).collect();
        let top = percentile(&level, 95.0);
        let least = power(bleed);
        let frame = |(t, &y): (usize, &f32)| {
            let y = f64::from(y);
            // A voice by itself has no music left in it.
            let left = v.left[0].get(t).zip(v.left[1].get(t)).zip(music.k.get(t));
            let music = left.map_or(0.0, |((a, b), &music)| f64::from(music) * f64::from(a.min(*b)).max(least));
            Frame { y, dry: DRY * y, music }
        };
        let is_in = |&t: &usize| {
            let word = level[t - BEFORE..=t - 3].iter().copied().fold(f64::NEG_INFINITY, f64::max);
            level[t] > top - DEEPEST && level[t] < word - DROP && word > top - WORD
        };
        let all: Vec<usize> = (first.max(BEFORE)..level.len()).filter(is_in).collect();
        let mut common = [0.0; BINS];
        for &t in &all {
            common[bin(level[t], top)] += 1.0;
        }
        let often: [f64; BINS] = std::array::from_fn(|i| {
            let near = i.saturating_sub(4)..(i + 5).min(BINS);
            let weight = |j: usize| 5.0 - i.abs_diff(j) as f64;
            let sum: f64 = near.clone().map(|j| common[j] * weight(j)).sum();
            sum / near.map(weight).sum::<f64>() / all.len().max(1) as f64 + 1e-4
        });
        let mut over = often;
        for i in (0..BINS - 1).rev() {
            over[i] += over[i + 1];
        }
        let drop = |at: usize| Drop {
            at,
            level: level[at],
            often: often[bin(level[at], top)],
        };
        Drops {
            frames: v.k.iter().enumerate().map(frame).collect(),
            all: all.into_iter().map(drop).collect(),
            over,
            top,
        }
    }

    /// How well each of these spaces explains the drops of either half of the song. Their echoes come at the same time.
    fn explained(&self, spaces: &[Space]) -> Vec<[f64; 2]> {
        spaces
            .par_chunks(AT_ONCE)
            .flat_map_iter(|some| {
                let mut out = if some.len() == 1 {
                    self.pass([some[0]]).to_vec()
                } else {
                    self.pass::<AT_ONCE>(std::array::from_fn(|n| some[n.min(some.len() - 1)])).to_vec()
                };
                out.truncate(some.len());
                out
            })
            .collect()
    }

    /// Once through the song with `N` spaces side by side: for each the sum of a logarithm for each drop, in either half.
    fn pass<const N: usize>(&self, spaces: [Space; N]) -> [[f64; 2]; N] {
        let time = spaces[0].time;
        let keep = spaces.map(|s| if s.rt > 0.0 { 10f64.powf(-6.0 / (s.rt * FPS)) } else { 0.0 });
        let feed: [f64; N] = std::array::from_fn(|n| {
            if spaces[n].rt > 0.0 {
                (1.0 - keep[n]) * power(spaces[n].send)
            } else {
                0.0
            }
        });
        let (first, again) = (spaces.map(|s| power(s.level)), spaces.map(|s| power(s.fall)));
        // What the voice is without its space, and what repeats, in the last frames.
        let (mut dry, mut echo) = ([[0.0; N]; KEPT], [[0.0; N]; KEPT]);
        let (mut ring, mut out) = ([0.0; N], [[0.0; 2]; N]);
        let (mut factor, mut factors) = ([1.0; N], 0);
        let mut drops = self.all.iter().peekable();
        for (t, frame) in self.frames.iter().enumerate() {
            let fed = &dry[t.wrapping_sub(LATE) % KEPT];
            for n in 0..N {
                ring[n] = keep[n] * ring[n] + feed[n] * fed[n];
            }
            let mut space: [f64; N] = std::array::from_fn(|n| ring[n] + frame.music);
            if time > 0 {
                let back = t.wrapping_sub(time) % KEPT;
                let now: [f64; N] = std::array::from_fn(|n| first[n] * dry[back][n] + again[n] * echo[back][n]);
                for n in 0..N {
                    space[n] += now[n];
                }
                echo[t % KEPT] = now;
            }
            let left = &mut dry[t % KEPT];
            for n in 0..N {
                let voice = frame.y - space[n];
                left[n] = if voice > frame.dry { voice } else { frame.dry };
            }
            let Some(drop) = drops.next_if(|drop| drop.at == t) else { continue };
            self.weigh(drop, &space, &mut factor);
            factors += 1;
            let is_last = drops.peek().is_none_or(|next| next.at / HALF != t / HALF);
            if factors == FACTORS || is_last {
                for n in 0..N {
                    out[n][t / HALF % 2] += factor[n].ln();
                }
                (factor, factors) = ([1.0; N], 0);
            }
        }
        out
    }

    /// How likely a drop is in each of these spaces.
    fn weigh<const N: usize>(&self, drop: &Drop, space: &[f64; N], factor: &mut [f64; N]) {
        let leaves: [f64; N] = std::array::from_fn(|n| 10.0 / LN_10 * ln(space[n] + 1e-12));
        for n in 0..N {
            let z = ((drop.level - leaves[n]) / STRAYS).clamp(-EDGE, EDGE - 1e-6);
            let at = (z + EDGE) * STEPS;
            let [louder, more, tail, longer] = LIKELY[at as usize];
            let part = at.fract();
            let voice = (louder + part * more) * self.over[0] / self.over[bin(leaves[n], self.top)].max(drop.often);
            let tail = (tail + part * longer) / drop.often;
            factor[n] *= (1.0 - ONLY_TAIL - QUIETER) * voice + ONLY_TAIL * tail + QUIETER;
        }
    }
}

/// Which of the levels this is.
fn bin(level: f64, top: f64) -> usize {
    ((level - top + LOWEST) as usize).min(BINS - 1)
}

/// A reverb without an echo, by its place among those that are tried.
fn reverb([i, j]: [usize; 2]) -> Space {
    Space {
        rt: SHORTEST * 2f64.powf(i as f64 / 6.0),
        send: SOFTEST + j as f64,
        ..NOTHING
    }
}

/// Every reverb, from one place to the next in steps.
fn every(step: usize) -> Vec<[usize; 2]> {
    let lengths = (0..LENGTHS).step_by(step);
    lengths.flat_map(|i| (0..LEVELS).step_by(step).map(move |j| [i, j])).collect()
}

/// The best reverb without an echo for all of the song, and for either half of it by itself. And how good each is, over none.
fn best_reverbs(drops: &Drops) -> [(Space, f64); 3] {
    let explained = |places: &[[usize; 2]]| drops.explained(&places.iter().copied().map(reverb).collect::<Vec<_>>());
    let of = |[a, b]: [f64; 2]| [a + b, a, b];
    let none = of(drops.pass([NOTHING])[0]);
    // The first look is the same for all three.
    let places = every(2);
    let first = explained(&places);
    std::array::from_fn(|which| {
        let (mut best, mut at) = (none[which], None);
        let mut look = |places: &[[usize; 2]], found: &[[f64; 2]]| {
            for (place, found) in places.iter().zip(found) {
                if of(*found)[which] > best {
                    (best, at) = (of(*found)[which], Some(*place));
                }
            }
            at
        };
        let Some([i, j]) = look(&places, &first) else {
            return (NOTHING, 0.0);
        };
        let near = |x: usize, most: usize| x.saturating_sub(1)..=(x + 1).min(most - 1);
        let around: Vec<[usize; 2]> = near(i, LENGTHS).flat_map(|i| near(j, LEVELS).map(move |j| [i, j])).collect();
        look(&around, &explained(&around));
        (at.map_or(NOTHING, reverb), best - none[which])
    })
}

/// A space, and how well it explains the whole song.
type Found = (Space, f64);

/// The best echo, beside a reverb or none: every time first, then the best four made fine. And the best one near the time `known`, in
/// frames.
fn best_echo(drops: &Drops, alone: &Space, known: f64) -> [Found; 2] {
    // The first of the best ones.
    let better = |best: Found, spaces: &[Space]| {
        let found = drops.explained(spaces).into_iter().map(|[a, b]| a + b);
        spaces
            .iter()
            .copied()
            .zip(found)
            .fold(best, |best, one| if one.1 > best.1 { one } else { best })
    };
    let nothing: Found = (NOTHING, f64::NEG_INFINITY);
    let mut beside = vec![NOTHING];
    if alone.rt > 0.0 {
        beside.extend([
            *alone,
            Space {
                send: alone.send - 5.0,
                ..*alone
            },
        ]);
    }
    let of_time = |time: usize| {
        beside.iter().fold(nothing, |best, with| {
            let of = |level: f64| {
                [ONCE, -9.0].map(|fall| Space {
                    time,
                    level,
                    fall,
                    ..*with
                })
            };
            better(best, &[-5.0, -9.0, -13.0, -17.0].map(of).concat())
        })
    };
    let mut times: Vec<Found> = TIMES.into_par_iter().map(of_time).collect();
    let is_near = |x: &Found| (x.0.time as f64 - known).abs() <= (NEAR * known).max(1.0);
    times.sort_by(|a, b| b.1.total_cmp(&a.1));
    let there = times.iter().copied().find(is_near);
    times.truncate(4);
    times.extend(there);
    let finer = |&start: &Found| {
        let mut best = start;
        for _ in 0..3 {
            let before = best.1;
            let now = best.0;
            best = better(
                best,
                &[-2.0, -1.0, 1.0, 2.0].map(|by| Space {
                    level: now.level + by,
                    ..now
                }),
            );
            let now = best.0;
            best = better(
                best,
                &[ONCE, -15.0, -12.0, -9.0, -6.0, -4.0, -2.5].map(|fall| Space { fall, ..now }),
            );
            let now = best.0;
            let with = |of: Space| Space {
                rt: of.rt,
                send: of.send,
                ..now
            };
            let reverbs: Vec<Space> = every(3).into_iter().map(reverb).chain([NOTHING]).map(with).collect();
            best = better(best, &reverbs);
            if best.0.rt > 0.0 {
                for by in [-2.0, -1.0, 1.0, 2.0] {
                    let now = best.0;
                    best = better(
                        best,
                        &[Space {
                            send: now.send + by,
                            ..now
                        }],
                    );
                    let now = best.0;
                    best = better(
                        best,
                        &[Space {
                            rt: now.rt * 2f64.powf(by / 6.0),
                            ..now
                        }],
                    );
                }
            }
            for by in [-1, 1] {
                let time = best.0.time.saturating_add_signed(by).max(*TIMES.start());
                best = better(best, &[Space { time, ..best.0 }]);
            }
            // Another round would try the same ones again.
            if best.1 <= before {
                break;
            }
        }
        best
    };
    let all: Vec<Found> = times.par_iter().map(finer).collect();
    let best = |some: &mut dyn Iterator<Item = &Found>| some.fold(nothing, |best, one| if one.1 > best.1 { *one } else { best });
    [best(&mut all.iter().take(4)), best(&mut all.iter().filter(|x| is_near(x)))]
}

/// Listens to all the gaps of a voice. `first` is the frame where it begins to sing, and `music` what it may have some of left.
/// `known` is the time of an echo that the original has, in seconds: this voice is asked for that one first.
pub fn hear(v: &Track, music: &Track, first: usize, bleed: f64, known: f64) -> Whole {
    let drops = Drops::of(v, music, first, bleed);
    let [(alone, over_none), first, second] = best_reverbs(&drops);
    let [strongest, shared] = best_echo(&drops, &alone, known * FPS);
    let without = drops.pass([alone])[0];
    let lead = |found: &Found| found.1 - without[0] - without[1];
    let is_one = |found: &Found, least: f64| lead(found) > least && found.0.level > ECHO_LEAST;
    let is_shared = is_one(&shared, SHARED_LEAD);
    let found = if is_shared { shared } else { strongest };
    let (echo, lead) = (found.0, lead(&found));
    let repeats = is_shared || is_one(&found, ECHO_LEAD);
    let reverb = if repeats { echo } else { alone };
    let is_none = !(reverb.rt > NO_LENGTH && reverb.send > NO_LEVEL);
    let halves = [first.0.rt, second.0.rt];
    let agree = if halves.contains(&0.0) {
        halves[0] == halves[1]
    } else {
        (halves[0] / halves[1]).log2().abs() <= AGREE
    };
    let count = drops.all.len();
    let speaks = over_none / count.max(1) as f64;
    Whole {
        send: reverb.send,
        rt60: LONGER * reverb.rt,
        none: is_none,
        sure: count >= ENOUGH && agree && (is_none || speaks >= SPEAKS),
        echo: repeats.then(|| Repeat {
            time: echo.time as f64 / FPS,
            level: echo.level,
            fall: echo.fall,
        }),
        lead,
        drops: count,
        sides: None,
    }
}
