//! The reverb and the echo of a whole song, heard at its sides. A voice is in the middle, and most of a reverb and many echoes are at the
//! sides. So the sides are what the middle was a while ago, once it went through the space. That takes no rest, and no gap either.

use rayon::prelude::*;

use crate::dsp::FPS;
use crate::features::Track;
use crate::gaps::Repeat;
use crate::stats::{argmax, db, median};

/// The sides of a voice this far under its middle, in dB, say nothing.
const EMPTY: f64 = -40.0;
/// The two halves of the song, by turns so many frames each. What they say has to be alike.
const HALF: usize = 800;
/// From one frame that counts to the next, and the first of them.
const STEP: usize = 4;
const FIRST: usize = 20;
/// Which reverbs are tried: so many lengths, from the first one on, so many for each octave. Each may begin so many frames late, or a
/// bit of each.
const LENGTHS: usize = 23;
const SHORTEST: f64 = 0.2;
const IN_AN_OCTAVE: f64 = 4.5;
const STARTS: [usize; 4] = [1, 4, 8, 13];
/// Which echoes are tried, in frames, and how much each repeat may be of the one before.
const TIMES: std::ops::Range<usize> = 6..100;
const FALLS: [f64; 8] = [0.0, 0.03, 0.07, 0.13, 0.22, 0.35, 0.5, 0.7];
/// How often the parts of a sum are made better: to compare many sums, and for the one that is kept.
const QUICK: usize = 12;
const CLOSER: usize = 15;
const BEST: usize = 60;
/// Of the voice at least this much is left when its reverb is taken out of the middle.
const LEAST: f64 = 0.01;

/// More of the middle than this at the sides at once, in dB, is a doubled voice, or one that isn't in the middle.
const OWN: f64 = -15.0;
/// By how much an echo has to explain the sides better: by itself, if the rests have it too or both halves say the same time and the
/// rests don't hear another one that is true, if the
/// voice is doubled, and so little that it only may be one. How loud it has to be, and how much it has to fall, in dB. And how near
/// the times of the two halves have to be, as a ratio.
const ECHO_GAIN: f64 = 0.1;
const ECHO_AGREED: f64 = 0.03;
const ECHO_DOUBLED: f64 = 0.3;
const ECHO_MAYBE: f64 = 0.02;
const ECHO_LEAST: f64 = -25.0;
const ECHO_FALLS: f64 = -1.0;
const ECHO_HALVES: f64 = 1.1;
/// How badly a reverb may fit, and how much worse once it is taken out of the middle. How far the lengths of the two halves may be
/// apart, as a ratio. How many moments have to have more at the sides than their surroundings, how much louder than the sides the
/// middle of the reverb may be, and how loud it has to be against the voice, in dB. And what is too long to be true, in seconds.
const MISFIT: f64 = 0.45;
const WORSE: f64 = 1.075;
const LENGTHS_APART: f64 = 1.4;
const CLEAR: usize = 400;
const NARROW: f64 = 9.0;
const FAINT: f64 = -35.0;
const TOO_LONG: f64 = 5.9;

/// What the sides of a voice are sure of.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Sides {
    /// How long the reverb is.
    pub rt60: Option<f64>,
    /// How loud all of it is against the dry voice, and its sides against its middle, both in dB.
    pub level: Option<[f64; 2]>,
    pub echo: Option<Repeat>,
    /// The echo that the rests seem to have makes no sense of the sides.
    pub no_echo: bool,
}

/// So many frames are worked out at once.
const AT_ONCE: usize = 8;
type Column = Vec<[f32; AT_ONCE]>;

/// Some frames of a song, and what is at the sides in them.
struct Half {
    on: Vec<usize>,
    sides: Column,
    mean: f64,
}

impl Half {
    fn of(on: Vec<usize>, sides: &[f64]) -> Half {
        let mean = on.iter().map(|&t| sides[t]).sum::<f64>() / on.len().max(1) as f64;
        let mut half = Half {
            on,
            sides: Vec::new(),
            mean,
        };
        half.sides = half.column(sides, 0);
        half
    }

    /// What `x` was `late` frames before each of these, as a share of what is at the sides on average.
    fn column(&self, x: &[f64], late: usize) -> Column {
        let by = 1.0 / self.mean.max(1e-30);
        let at = |t: &usize| if *t > late || late == 0 { (x[t - late] * by) as f32 } else { 0.0 };
        self.gathered(at)
    }

    /// The same for a time between two frames.
    fn between(&self, x: &[f64], late: f64) -> Column {
        let (n, part) = (late as usize, late.fract());
        let by = 1.0 / self.mean.max(1e-30);
        self.gathered(|&t| {
            if t > n {
                (((1.0 - part) * x[t - n] + part * x[t - n - 1]) * by) as f32
            } else {
                0.0
            }
        })
    }

    fn gathered(&self, at: impl Fn(&usize) -> f32) -> Column {
        let block = |some: &[usize]| std::array::from_fn(|i| some.get(i).map_or(0.0, &at));
        self.on.chunks(AT_ONCE).map(block).collect()
    }

    /// How much of each column makes the sides, none of them negative, so that the ratio of the two is near 1 everywhere (Itakura and
    /// Saito). So soft moments count as much as loud ones. And how badly it still fits.
    fn solve(&self, columns: &[&Column], rounds: usize) -> (Vec<f64>, f64) {
        let count = self.on.len() as f64;
        let mean = |c: &Column| c.iter().flatten().map(|&x| f64::from(x)).sum::<f64>() / count;
        let mut much: Vec<f64> = columns
            .iter()
            .map(|c| 1.0 / columns.len() as f64 / Some(mean(c)).filter(|m| *m > 0.0).unwrap_or(1.0 / self.mean.max(1e-30)))
            .collect();
        for _ in 0..rounds {
            let mut sums = vec![[0f64; 2]; columns.len()];
            // Few enough for a small number to add them up.
            for from in (0..self.sides.len()).step_by(BLOCKS) {
                let to = (from + BLOCKS).min(self.sides.len());
                let mut some = [[[0f32; AT_ONCE]; 2]; MOST];
                for i in from..to {
                    let one = made(columns, &much, i).map(|x| 1.0 / x);
                    let ratio: [f32; AT_ONCE] = std::array::from_fn(|l| self.sides[i][l] * one[l] * one[l]);
                    for (c, [down, up]) in columns.iter().zip(&mut some) {
                        for l in 0..AT_ONCE {
                            down[l] += c[i][l] * one[l];
                            up[l] += c[i][l] * ratio[l];
                        }
                    }
                }
                for (sum, some) in sums.iter_mut().zip(&some) {
                    for (sum, some) in sum.iter_mut().zip(some) {
                        *sum += some.iter().map(|&x| f64::from(x)).sum::<f64>();
                    }
                }
            }
            for (much, [down, up]) in much.iter_mut().zip(sums) {
                if down > 0.0 {
                    *much *= up / down;
                }
            }
        }
        let mut misfit = 0.0;
        let mut left = self.on.len();
        for (i, sides) in self.sides.iter().enumerate() {
            for (&side, made) in sides.iter().zip(made(columns, &much, i)).take(left) {
                let ratio = f64::from(side) / f64::from(made);
                misfit += ratio - (ratio + 1e-9).ln() - 1.0;
            }
            left = left.saturating_sub(AT_ONCE);
        }
        (much, misfit / count)
    }
}

/// No sum has more columns than this.
const MOST: usize = 16;
/// So many times `AT_ONCE` frames are added up before anything is rounded.
const BLOCKS: usize = 64;

fn made(columns: &[&Column], much: &[f64], i: usize) -> [f32; AT_ONCE] {
    let mut out = [1e-14f32; AT_ONCE];
    for (c, &much) in columns.iter().zip(much) {
        let (c, much) = (&c[i], much as f32);
        for l in 0..AT_ONCE {
            out[l] += much * c[l];
        }
    }
    out
}

/// What an even fall by 60 dB in so many seconds makes of `x`, from the next frame on.
fn ring(x: &[f64], seconds: f64) -> Vec<f64> {
    let keep = 10f64.powf(-6.0 / (FPS * seconds));
    let mut now = 0.0;
    let next = x.iter().map(|&x| {
        let before = now;
        now = keep * (now + x);
        before
    });
    next.collect()
}

fn length(i: usize) -> f64 {
    SHORTEST * 2f64.powf(i as f64 / IN_AN_OCTAVE)
}

fn least(costs: &[f64]) -> usize {
    argmax(&costs.iter().map(|x| -x).collect::<Vec<_>>())
}

/// How far the lowest place is from the lowest point, in places.
fn beside(costs: &[f64], i: usize) -> f64 {
    if i == 0 || i + 1 >= costs.len() {
        return 0.0;
    }
    let [a, b, c] = [costs[i - 1], costs[i], costs[i + 1]];
    let bend = a - 2.0 * b + c;
    if bend > 0.0 {
        ((a - c) / (2.0 * bend)).clamp(-0.5, 0.5)
    } else {
        0.0
    }
}

fn apart([a, b]: [f64; 2]) -> f64 {
    a.max(b) / a.min(b)
}

/// How loud the middle is against the sides where only the space rings: at the moments whose surroundings are widest. And how many
/// moments there are to choose from. Nothing if there are too few.
fn middle(mid: &[f64], side: &[f64], floor: &[f64]) -> Option<(f64, usize)> {
    let run = |x: &[f64]| -> Vec<f64> {
        let mut sum = 0.0;
        let sums = x.iter().map(|x| {
            sum += x;
            sum
        });
        std::iter::once(0.0).chain(sums).collect()
    };
    let (mid, side, floor) = (run(mid), run(side), run(floor));
    let of = |x: &[f64], from: usize, to: usize| x[to] - x[from];
    let last = mid.len().saturating_sub(FIRST + 1);
    let at = |t: usize| {
        let (from, to) = (t - 5, t + 6);
        let here = of(&side, from, to);
        let near = |from: usize, to: usize| of(&mid, from, to) / of(&side, from, to);
        (here >= 5.0 * of(&floor, from, to)).then(|| [near(t - 15, t - 7).max(near(t + 9, t + 17)), of(&mid, from, to) / here])
    };
    let mut all: Vec<[f64; 2]> = (FIRST..last).step_by(3).filter_map(at).collect();
    if all.len() < 20 {
        return None;
    }
    all.sort_by(|a, b| a[0].total_cmp(&b[0]));
    let widest = ((0.04 * all.len() as f64).round() as usize).max(5);
    Some((median(&all[..widest].iter().map(|x| x[1]).collect::<Vec<_>>()), all.len()))
}

/// How the sides are made from what the voice was, by a reverb alone.
#[derive(Clone, Debug)]
struct Turn {
    rt60: f64,
    /// What either half of the song says.
    parts: [f64; 2],
    cost: f64,
    /// All of the reverb against the dry voice, and how much of the voice is at the sides at once, in dB.
    send: f64,
    direct: f64,
    /// How loud its middle is against its sides, and how many moments say so.
    middle: Option<(f64, usize)>,
    /// What is at the sides without the voice: hiss, and the music that is left.
    floor: Vec<f64>,
}

struct Search {
    time: f64,
    level: f64,
    fall: f64,
    gain: f64,
    gains: [f64; 2],
    parts: [f64; 2],
}

struct Song {
    mid: Vec<f64>,
    side: Vec<f64>,
    base: Vec<Vec<f64>>,
    halves: [Half; 2],
    all: Half,
}

impl Song {
    fn of(v: &Track, music: &Track) -> Option<Song> {
        let of = |x: &[f32]| -> Vec<f64> { x.iter().map(|&x| f64::from(x)).collect() };
        let (mid, side) = (of(&v.mid), of(&v.side));
        if side.iter().sum::<f64>() < mid.iter().sum::<f64>() * 10f64.powf(EMPTY / 10.0) {
            return None;
        }
        let mut base = vec![vec![1.0; mid.len()]];
        for left in v.left.iter().filter(|left| !left.is_empty()) {
            // One of the two guesses can come out under nothing, and no sum here has a negative part.
            let left = music.k.iter().zip(left).map(|(&k, &left)| f64::from(k) * f64::from(left));
            base.push(left.map(|x| if x.is_finite() { x.max(0.0) } else { 0.0 }).collect());
        }
        let on = |half: usize| -> Vec<usize> {
            let counts = |t: &usize| mid[*t] > 1e-9 && t / HALF % 2 == half;
            (FIRST..mid.len()).step_by(STEP).filter(counts).collect()
        };
        let halves = [on(0), on(1)];
        if halves.iter().any(|on| on.len() < 2 * AT_ONCE) {
            return None;
        }
        let all = Half::of(halves.concat(), &side);
        let halves = halves.map(|on| Half::of(on, &side));
        Some(Song {
            mid,
            side,
            base,
            halves,
            all,
        })
    }

    /// What the two halves say together.
    fn both(&self, [a, b]: [f64; 2]) -> f64 {
        let [m, n] = [0, 1].map(|half| self.halves[half].on.len() as f64);
        (a * m + b * n) / (m + n)
    }

    fn turn(&self, voice: &[f64]) -> Turn {
        let columns = |half: &Half, seconds: f64| -> Vec<Column> {
            let ring = ring(voice, seconds);
            STARTS.iter().map(|start| half.column(&ring, start - 1)).collect()
        };
        let still: Vec<Vec<Column>> = [&self.halves[0], &self.halves[1], &self.all]
            .into_iter()
            .map(|half| {
                std::iter::once(voice)
                    .chain(self.base.iter().map(Vec::as_slice))
                    .map(|x| half.column(x, 0))
                    .collect()
            })
            .collect();
        let costs: Vec<[f64; 2]> = (0..LENGTHS)
            .into_par_iter()
            .map(|i| {
                [0, 1].map(|half| {
                    let reverb = columns(&self.halves[half], length(i));
                    self.halves[half]
                        .solve(&reverb.iter().chain(&still[half]).collect::<Vec<_>>(), CLOSER)
                        .1
                })
            })
            .collect();
        let both: Vec<f64> = costs.iter().map(|x| self.both(*x)).collect();
        let i = least(&both);
        let rt60 = length(i) * 2f64.powf(beside(&both, i) / IN_AN_OCTAVE);
        let parts = [0, 1].map(|half| length(least(&costs.iter().map(|x| x[half]).collect::<Vec<_>>())));
        let reverb = columns(&self.all, rt60);
        let (much, cost) = self.all.solve(&reverb.iter().chain(&still[2]).collect::<Vec<_>>(), BEST);
        let mut floor = vec![0.0; voice.len()];
        for (base, much) in self.base.iter().zip(&much[STARTS.len() + 1..]) {
            floor.iter_mut().zip(base).for_each(|(sum, x)| *sum += much * x);
        }
        let middle = middle(&self.mid, &self.side, &floor);
        let keep = 10f64.powf(-6.0 / (FPS * rt60));
        let sides = keep / (1.0 - keep) * much[..STARTS.len()].iter().sum::<f64>();
        Turn {
            rt60,
            parts,
            cost,
            send: middle.map_or(f64::NAN, |(r, _)| db(sides * (1.0 + r))),
            direct: db(much[STARTS.len()]),
            middle,
            floor,
        }
    }

    /// The voice by itself: the middle without the space's share of it, and without an echo in the middle, if there is one.
    fn clear(&self, turn: Option<&Turn>, echo: Option<Repeat>) -> Vec<f64> {
        let ratio = turn.and_then(|turn| turn.middle).map_or(0.0, |x| x.0);
        let floor = |t: usize| turn.map_or(0.0, |turn| turn.floor[t]);
        let echo = echo.map(|x| {
            (
                (x.time * FPS).round() as usize,
                10f64.powf(x.level / 10.0),
                10f64.powf(x.fall / 10.0),
            )
        });
        let mut repeats = vec![0.0; self.mid.len()];
        let mut voice: Vec<f64> = Vec::with_capacity(self.mid.len());
        for t in 0..self.mid.len() {
            if let Some((late, first, next)) = echo.filter(|x| t >= x.0 && x.0 > 0) {
                repeats[t] = first * voice[t - late] + next * repeats[t - late];
            }
            let space = ratio * (self.side[t] - floor(t)).max(0.0);
            voice.push((self.mid[t] - repeats[t] - space).max(LEAST * self.mid[t]));
        }
        voice
    }

    /// Which echo, with its first three repeats, tells the most about the sides beside a reverb of any length.
    fn search(&self, voice: &[f64], rt60: f64) -> Search {
        let (long, short, usual) = (ring(voice, rt60), ring(voice, 0.4), ring(voice, 1.5));
        let few = |half: &Half| -> Vec<Column> {
            let reverbs = STARTS.iter().map(|start| half.column(&long, start - 1));
            let others = STARTS[1..3].iter().map(|start| half.column(&short, start - 1));
            let rest = [&usual[..], voice].into_iter().chain(self.base.iter().map(Vec::as_slice));
            reverbs.chain(others).chain(rest.map(|x| half.column(x, 0))).collect()
        };
        let few = [few(&self.halves[0]), few(&self.halves[1]), few(&self.all)];
        let solve = |half: usize, more: &[Column], rounds: usize| {
            let at = if half == 2 { &self.all } else { &self.halves[half] };
            at.solve(&few[half].iter().chain(more).collect::<Vec<_>>(), rounds)
        };
        let none = [0, 1].map(|half| solve(half, &[], QUICK).1);
        let repeats = |half: &Half, late: usize| -> Vec<Column> { [1, 2, 3].map(|n| half.column(voice, n * late)).into() };
        let all: Vec<[f64; 2]> = TIMES
            .into_par_iter()
            .map(|late| [0, 1].map(|half| solve(half, &repeats(&self.halves[half], late), QUICK).1))
            .collect();
        let both: Vec<f64> = all.iter().map(|x| self.both(*x)).collect();
        let mut i = least(&both);
        // Notes at half or a third of the echo's time make those look like it, with a first repeat that isn't there. Then it is the
        // time of the one that is.
        let late = i + TIMES.start;
        let much = &solve(2, &repeats(&self.all, late), 20).0[few[2].len()..];
        let times = if much[1] >= much[2] { 2 } else { 3 };
        if much[0] < 0.15 * much[times - 1] && times * late < TIMES.end - 2 {
            let from = times * late - 2 - TIMES.start;
            i = from + least(&both[from..from + 5]);
        }
        let late = (i + TIMES.start) as f64 + beside(&both, i);
        let parts = [0, 1].map(|half| (least(&all.iter().map(|x| x[half]).collect::<Vec<_>>()) + TIMES.start) as f64 / FPS);
        let gains = [0, 1].map(|half| none[half] - all[i][half]);
        // The first repeat, and all those after it.
        let row = |half: &Half, fall: f64| -> Vec<Column> {
            let (n, part) = (late as usize, late.fract());
            let mut rest = vec![0.0; voice.len()];
            let twice = (2.0 * late) as usize;
            let of = (2.0 * late).fract();
            for t in n + 1..voice.len() {
                let second = if t > twice {
                    (1.0 - of) * voice[t - twice] + of * voice[t - twice - 1]
                } else {
                    0.0
                };
                rest[t] = second + fall * ((1.0 - part) * rest[t - n] + part * rest[t - n - 1]);
            }
            vec![half.between(voice, late), half.column(&rest, 0)]
        };
        let falls: Vec<f64> = FALLS
            .into_par_iter()
            .map(|fall| self.both([0, 1].map(|half| solve(half, &row(&self.halves[half], fall), QUICK).1)))
            .collect();
        let fall = FALLS[least(&falls)];
        let much = &solve(2, &row(&self.all, fall), 30).0[few[2].len()..];
        Search {
            time: late / FPS,
            level: db(2.0 * much[0]),
            fall: if fall > 0.0 { db(much[1] / much[0]) } else { -99.0 },
            gain: self.both(none) - both[i],
            gains,
            parts,
        }
    }
}

/// Listens to the sides of a whole voice. `rests` is the echo that its rests seem to have. None if there is nothing at the sides.
pub fn hear(v: &Track, music: &Track, rests: Option<Repeat>) -> Option<Sides> {
    let song = Song::of(v, music)?;
    let two = |first: Turn, echo: Option<Repeat>| {
        let second = song.turn(&song.clear(Some(&first), echo));
        (first, second)
    };
    // With an echo that the rests hear, whether what feeds the reverb is clearer without it.
    let without = || rests.map(|echo| two(song.turn(&song.clear(None, Some(echo))), Some(echo)));
    let with = || {
        let (first, second) = two(song.turn(&song.mid), None);
        let search = song.search(&song.clear(Some(&first), None), second.rt60);
        (first, second, search)
    };
    let ((first, second, echo), without) = rayon::join(with, without);
    Some(judged(&first, &second, &echo, without.as_ref(), rests))
}

fn judged(first: &Turn, second: &Turn, echo: &Search, without: Option<&(Turn, Turn)>, rests: Option<Repeat>) -> Sides {
    let nothing = Sides::default();
    let is_like = echo.level > ECHO_LEAST && echo.fall < ECHO_FALLS && echo.gains.iter().all(|gain| *gain > 0.0);
    if first.direct > OWN && !(is_like && echo.gain >= ECHO_DOUBLED) {
        return nothing;
    }
    let lifted = echo.time > 1.5 * echo.parts[0].max(echo.parts[1]);
    let agree = apart(echo.parts) <= ECHO_HALVES && !lifted;
    // Nobody sets an echo more closely than this.
    let to = |x: f64, parts: f64| (x * parts).round() / parts;
    // The rests hear an echo and the sides hear none, so it is in the middle, or there is none at all: the reverb is told better
    // without a true one, and worse without a false one.
    let is_true = without.is_some_and(|(x, _)| x.cost < first.cost);
    let same = rests.is_some_and(|x| (echo.time - x.time).abs() <= 0.05 * x.time);
    if is_like && (echo.gain >= ECHO_GAIN || echo.gain >= ECHO_AGREED && (same || agree && !is_true)) {
        let (time, level, fall) = (to(echo.time, 1000.0), to(echo.level, 10.0), to(echo.fall, 10.0));
        return Sides {
            echo: Some(Repeat { time, level, fall }),
            ..nothing
        };
    }
    if is_like && agree && echo.gain >= ECHO_MAYBE {
        return nothing;
    }
    let no_echo = without.is_some() && !is_true && second.cost <= MISFIT;
    let (first, second) = without.filter(|_| is_true).map_or((first, second), |(a, b)| (a, b));
    let clear = second.middle.is_some_and(|(_, count)| count >= CLEAR);
    let is_sure = second.cost <= MISFIT
        && second.cost / first.cost <= WORSE
        && clear
        && apart(second.parts) <= LENGTHS_APART
        && second.rt60 <= TOO_LONG
        && second.send > FAINT;
    let level = second
        .middle
        .map(|(r, _)| [second.send, -db(r)])
        .filter(|[_, width]| *width >= -NARROW);
    Sides {
        rt60: is_sure.then_some(second.rt60),
        level: level.filter(|_| is_sure),
        no_echo,
        ..nothing
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// In the demo song the rests hear an echo of 370 ms in the middle, and the sides a faint one of 351 ms that isn't there. The sides
    /// make much more sense without the first one, so it is true, and a faint other one doesn't take its place.
    #[test]
    fn a_faint_echo_at_the_sides_is_not_believed_over_a_true_one_in_the_middle() {
        let turn = |cost: f64| Turn {
            rt60: 1.5,
            parts: [1.5; 2],
            cost,
            send: -5.0,
            direct: -28.0,
            middle: Some((1.3, 393)),
            floor: Vec::new(),
        };
        let faint = Search {
            time: 0.351,
            level: -15.7,
            fall: -99.0,
            gain: 0.042,
            gains: [0.041, 0.043],
            parts: [0.35; 2],
        };
        let rests = |time: f64| {
            let (level, fall) = (-10.4, -8.0);
            Some(Repeat { time, level, fall })
        };
        let heard = |cost: f64, time: f64| {
            let without = (turn(cost), turn(1.4));
            judged(&turn(0.709), &turn(1.519), &faint, Some(&without), rests(time)).echo
        };
        assert_eq!(heard(0.487, 0.37), None);
        assert!(heard(0.9, 0.37).is_some(), "the one in the rests makes no sense of the sides");
        assert!(heard(0.487, 0.355).is_some(), "it is the same one");
    }
}
