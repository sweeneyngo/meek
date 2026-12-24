use std::f64::consts::PI;
use std::ops::Range;
use std::sync::{Arc, LazyLock};

use rayon::prelude::*;
use realfft::num_complex::Complex;
use realfft::{ComplexToReal, RealFftPlanner, RealToComplex};

use crate::stats::{argmax, db, percentile};

pub const SR: usize = 48_000;
pub const N: usize = 2048;
pub const HOP: usize = 480;
pub const FPS: f64 = SR as f64 / HOP as f64;
pub const BINS: usize = N / 2 + 1;
pub const NB: usize = 24;
const CHUNK: usize = 128;

pub type C32 = Complex<f32>;
pub type C64 = Complex<f64>;

#[derive(Clone, Debug)]
pub struct Audio(pub [Vec<f32>; 2]);

impl Audio {
    pub fn len(&self) -> usize {
        self.0[0].len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn zeros(len: usize) -> Self {
        Audio([vec![0.0; len], vec![0.0; len]])
    }
}

pub struct Tables {
    pub win: Vec<f32>,
    pub win_ac: Vec<f32>,
    pub centers: [f64; NB],
    pub band_of_bin: Vec<Option<usize>>,
    pub k_weight: Vec<f32>,
    pub k_band: [f64; NB],
    r2c: Arc<dyn RealToComplex<f32>>,
    c2r: Arc<dyn ComplexToReal<f32>>,
    c2r64: Arc<dyn ComplexToReal<f64>>,
}

pub fn biquad_power(b: &[f64; 3], a: &[f64; 3], f: f64) -> f64 {
    let z = C64::from_polar(1.0, -2.0 * PI * f / SR as f64);
    let poly = |c: &[f64; 3]| C64::new(c[0], 0.0) + z * c[1] + z * z * c[2];
    (poly(b) / poly(a)).norm_sqr()
}

pub static T: LazyLock<Tables> = LazyLock::new(|| {
    let mut planner = RealFftPlanner::<f32>::new();
    let (r2c, c2r) = (planner.plan_fft_forward(N), planner.plan_fft_inverse(N));
    let c2r64 = RealFftPlanner::<f64>::new().plan_fft_inverse(N);
    let win: Vec<f32> = (0..N)
        .map(|n| (0.5 - 0.5 * (2.0 * PI * n as f64 / N as f64).cos()) as f32)
        .collect();
    let mut spec = r2c.make_output_vec();
    r2c.process(&mut win.clone(), &mut spec).expect("window fft");
    let mut power: Vec<C32> = spec.iter().map(|c| C32::new(c.norm().powi(2), 0.0)).collect();
    let mut win_ac = vec![0.0; N];
    c2r.process(&mut power, &mut win_ac).expect("window autocorrelation");
    let centers: [f64; NB] = std::array::from_fn(|i| 1000.0 * 2f64.powf((i as f64 - 11.0) / 3.0));
    let freq = |k: usize| k as f64 * (SR as f64 / N as f64);
    let lowest = centers[0] * 2f64.powf(-1.0 / 6.0);
    let band_of_bin: Vec<Option<usize>> = (0..BINS)
        .map(|k| {
            centers
                .iter()
                .position(|c| c * 2f64.powf(1.0 / 6.0) >= freq(k))
                .filter(|_| freq(k) >= lowest)
        })
        .collect();
    let k_weight: Vec<f32> = (0..BINS)
        .map(|k| {
            let shelf = biquad_power(
                &[1.53512485958697, -2.69169618940638, 1.19839281085285],
                &[1.0, -1.69065929318241, 0.73248077421585],
                freq(k),
            );
            let hp = biquad_power(&[1.0, -2.0, 1.0], &[1.0, -1.99004745483398, 0.99007225036621], freq(k));
            (shelf * hp) as f32
        })
        .collect();
    let k_band: [f64; NB] = std::array::from_fn(|b| {
        let ks: Vec<f64> = (0..BINS)
            .filter(|&k| band_of_bin[k] == Some(b))
            .map(|k| f64::from(k_weight[k]))
            .collect();
        ks.iter().sum::<f64>() / ks.len() as f64
    });
    Tables {
        win,
        win_ac,
        centers,
        band_of_bin,
        k_weight,
        k_band,
        r2c,
        c2r,
        c2r64,
    }
});

pub fn n_frames(len: usize) -> usize {
    len / HOP + 1
}

pub struct Framer<'a> {
    x: &'a Audio,
    buf: Vec<f32>,
    scratch: Vec<C32>,
    pub spec: [Vec<C32>; 2],
}

impl<'a> Framer<'a> {
    pub fn new(x: &'a Audio) -> Self {
        let t = &*T;
        Framer {
            x,
            buf: vec![0.0; N],
            scratch: t.r2c.make_scratch_vec(),
            spec: [t.r2c.make_output_vec(), t.r2c.make_output_vec()],
        }
    }

    pub fn at(&mut self, frame: usize) -> &[Vec<C32>; 2] {
        let t = &*T;
        let len = self.x.len() as isize;
        for c in 0..2 {
            let ch = &self.x.0[c];
            for (j, b) in self.buf.iter_mut().enumerate() {
                let s = (frame * HOP + j) as isize - (N / 2) as isize;
                *b = if (0..len).contains(&s) { ch[s as usize] * t.win[j] } else { 0.0 };
            }
            t.r2c
                .process_with_scratch(&mut self.buf, &mut self.spec[c], &mut self.scratch)
                .expect("frame fft");
        }
        &self.spec
    }
}

pub fn par_chunks<R: Send>(count: usize, f: impl Fn(Range<usize>) -> R + Sync + Send) -> Vec<R> {
    par_ranges(0..count, f)
}

fn par_ranges<R: Send>(frames: Range<usize>, f: impl Fn(Range<usize>) -> R + Sync + Send) -> Vec<R> {
    let (start, end) = (frames.start, frames.end);
    (0..(end - start).div_ceil(CHUNK))
        .into_par_iter()
        .map(|c| f(start + c * CHUNK..(start + (c + 1) * CHUNK).min(end)))
        .collect()
}

pub struct Pitcher {
    spec: Vec<C32>,
    ac: Vec<f32>,
    scratch: Vec<C32>,
}

impl Default for Pitcher {
    fn default() -> Self {
        let c2r = &T.c2r;
        Pitcher {
            spec: c2r.make_input_vec(),
            ac: c2r.make_output_vec(),
            scratch: c2r.make_scratch_vec(),
        }
    }
}

impl Pitcher {
    pub fn f0(&mut self, mid_power: &[f32]) -> f32 {
        const LO: usize = SR / 1100;
        const HI: usize = SR / 60;
        let t = &*T;
        for (s, &p) in self.spec.iter_mut().zip(mid_power) {
            *s = C32::new(p, 0.0);
        }
        t.c2r
            .process_with_scratch(&mut self.spec, &mut self.ac, &mut self.scratch)
            .expect("pitch ifft");
        let ac = &self.ac;
        let norm = |i: usize| ac[i] / t.win_ac[i];
        let zero = norm(0).max(1e-12);
        let seg: Vec<f32> = (LO..HI).map(|i| norm(i) / zero).collect();
        let top = seg.iter().copied().fold(f32::NEG_INFINITY, f32::max);
        let first = (0..seg.len() - 2).find(|&j| seg[j + 1] > seg[j] && seg[j + 1] >= seg[j + 2] && seg[j + 1] >= 0.85 * top);
        match first {
            Some(j) if seg[j + 1] > 0.5 => SR as f32 / (LO + 1 + j) as f32,
            _ => f32::NAN,
        }
    }
}

fn wide(c: C32) -> C64 {
    C64::new(f64::from(c.re), f64::from(c.im))
}

/// The gain of each frequency and channel that takes the most of `inst` out of `full` over `frames`, by least squares.
/// `rides` has the level of the music in every frame of the song.
fn fit(full: &Audio, inst: &Audio, frames: &[usize], rides: &[f64]) -> Vec<[C64; BINS]> {
    let sums = par_chunks(frames.len(), |r| {
        let (mut ff, mut fi) = (Framer::new(full), Framer::new(inst));
        let mut cross = vec![[C64::default(); BINS]; 2];
        let mut auto = vec![[0f64; BINS]; 2];
        for &t in &frames[r] {
            let f = ff.at(t);
            let i = fi.at(t);
            for c in 0..2 {
                for k in 0..BINS {
                    let ic = wide(i[c][k]) * rides[t];
                    cross[c][k] += wide(f[c][k]) * ic.conj();
                    auto[c][k] += ic.norm_sqr();
                }
            }
        }
        (cross, auto)
    });
    (0..2)
        .map(|c| {
            std::array::from_fn(|k| {
                let cross: C64 = sums.iter().map(|s| s.0[c][k]).sum();
                let auto: f64 = sums.iter().map(|s| s.1[c][k]).sum();
                cross / auto.max(1e-9)
            })
        })
        .collect()
}

/// How much of the music at one frequency the full song has.
fn share(full: C32, music: C64) -> f64 {
    let full = wide(full);
    if music == C64::default() { full.re } else { (full / music).re }
}

/// Puts the music of one frame as `gain` has it in `music`, and gives the one level for the whole frame that fits it best.
fn best_ride(f: &[Vec<C32>; 2], i: &[Vec<C32>; 2], gain: &[[C64; BINS]], music: &mut [[C64; BINS]], ratio: &mut [f64]) -> f64 {
    for c in 0..2 {
        for k in 0..BINS {
            let g = gain[c][k] * wide(i[c][k]);
            music[c][k] = g;
            ratio[k * 2 + c] = share(f[c][k], g);
        }
    }
    median_in_place(ratio)
}

/// Runs of this many frequencies in turns, so that neighbours, which share their sound, mostly stay together.
const RUN: usize = 16;
/// A second of frames: the stretch over which it is decided whether the song has a ride.
const STRETCH: usize = SR / HOP;
/// How far the power of a frame's window spreads around its middle, in frames, squared.
const SPREAD: f64 = 0.02 * (N * N) as f64 / (HOP * HOP) as f64;

/// The level of the music in every frame under `gain`: the one that fits the frame best, or 1 all through a stretch where
/// that leaves less behind. Without a ride in the song, a level only follows the voice and lets the music through.
/// And how much of the off-vocal that may leave in each frame, as a share of its power.
fn rides(full: &Audio, inst: &Audio, gain: &[[C64; BINS]], count: usize) -> (Vec<f64>, Vec<f32>) {
    let frames = par_chunks(count, |r| {
        let (mut ff, mut fi) = (Framer::new(full), Framer::new(inst));
        let (mut music, mut ratio) = (vec![[C64::default(); BINS]; 2], vec![0f64; 2 * BINS]);
        let measure = |t: usize| {
            let (f, i) = (ff.at(t), fi.at(t));
            let ride = best_ride(f, i, gain, &mut music, &mut ratio);
            // A level found from half of the frequencies and tried on the other half can't pass by following the voice.
            let mut halves = [Vec::with_capacity(BINS), Vec::with_capacity(BINS)];
            for c in 0..2 {
                for k in 0..BINS {
                    halves[k / RUN % 2].push(share(f[c][k], music[c][k]));
                }
            }
            let half = halves.map(|mut h| median_in_place(&mut h));
            // It is noisier than one found from all of them, so make that up to it.
            let noise = (half[0] - half[1]).powi(2) / 4.0;
            let (mut with, mut without, mut own) = (0.0, 0.0, 0.0);
            for c in 0..2 {
                for k in 0..BINS {
                    let (fc, g) = (wide(f[c][k]), music[c][k]);
                    with += (fc - g * half[1 - k / RUN % 2]).norm_sqr();
                    without += (fc - g).norm_sqr();
                    own += g.norm_sqr();
                }
            }
            let off_vocal: f64 = i.iter().flatten().map(|v| f64::from(v.norm_sqr())).sum();
            // In parts of what the frame leaves, so that the quiet after a line, where much is read, counts in full.
            let pays = (without - with + noise * own) / (without + with).max(1e-20);
            (ride, pays, noise, own / off_vocal.max(1e-20))
        };
        r.map(measure).collect::<Vec<_>>()
    })
    .concat();
    let stretch = |s: &[(f64, f64, f64, f64)]| {
        let pays = s.iter().map(|f| f.1).sum::<f64>() > 0.0;
        s.iter().map(|f| if pays { f.0 } else { 1.0 }).collect::<Vec<_>>()
    };
    let rides: Vec<f64> = frames.chunks(STRETCH).flat_map(stretch).collect();
    // A level is as far off as two halves of the frequencies differ on it, and one level can't follow a change in a frame.
    let left = |t: usize| {
        let bend = (rides[(t + 1).min(count - 1)] - rides[t.saturating_sub(1)]) / 2.0;
        ((frames[t].2 + SPREAD * bend * bend) * frames[t].3) as f32
    };
    let left = (0..count).map(left).collect();
    (rides, left)
}

/// Each of `frames` under `gain`: the level of its music, the power left over once that is out, and the off-vocal's own.
fn leftovers(full: &Audio, inst: &Audio, gain: &[[C64; BINS]], frames: &[usize]) -> Vec<(f64, f64, f64)> {
    par_chunks(frames.len(), |r| {
        let (mut ff, mut fi) = (Framer::new(full), Framer::new(inst));
        let (mut music, mut ratio) = (vec![[C64::default(); BINS]; 2], vec![0f64; 2 * BINS]);
        let measure = |&t: &usize| {
            let (f, i) = (ff.at(t), fi.at(t));
            let ride = best_ride(f, i, gain, &mut music, &mut ratio);
            let left = (0..2).flat_map(|c| f[c].iter().zip(&music[c]));
            let left: f64 = left.map(|(f, g)| (wide(*f) - g * ride).norm_sqr()).sum();
            let own: f64 = i.iter().flatten().map(|v| f64::from(v.norm_sqr())).sum();
            (ride, left, own)
        };
        frames[r].iter().map(measure).collect::<Vec<_>>()
    })
    .concat()
}

/// Two seconds of frames: with less quiet than that, a second gain has too little to go by.
const MIN_QUIET: usize = 2 * SR / HOP;

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_default()
}

/// The frames that a gain should be fitted on: quietest first, for as long as another one pays.
fn pick(frames: &[(f64, f64, f64)], all: &[usize], how: &str) -> Vec<usize> {
    let music = |t: usize| frames[t].0 * frames[t].0 * frames[t].2;
    let level = |t: usize| if how == "power" { frames[t].1 } else { frames[t].1 / music(t).max(1e-20) };
    let mut order: Vec<usize> = all.iter().copied().filter(|&t| music(t) > 0.0).collect();
    order.sort_unstable_by(|&a, &b| level(a).total_cmp(&level(b)));
    let (mut noise, mut sum) = (0.0, 0.0);
    let mut best = (f64::INFINITY, 0);
    for (n, &t) in order.iter().enumerate() {
        noise += frames[t].1 * music(t);
        sum += music(t);
        let cost = noise / (sum * sum);
        if n + 1 >= MIN_QUIET && cost < best.0 {
            best = (cost, n + 1);
        }
    }
    order.truncate(best.1);
    order.sort_unstable();
    order
}

/// The first gain is fitted over all of the song, voice and all. Where the voice is in step with the music it bends the
/// gain, and music stays behind even between the lines. So fit it again where the voice is quietest, if that holds up.
fn refit(full: &Audio, inst: &Audio, all: &[usize], first: Vec<[C64; BINS]>) -> Vec<[C64; BINS]> {
    let how = env("PICK");
    let rounds: usize = env("ROUNDS").parse().unwrap_or(1);
    let say = !env("SAY").is_empty();
    let mut gain = first;
    if how.starts_with("bands") {
        for _ in 0..rounds {
            gain = refit_bands(full, inst, all, gain, &how, say);
        }
        return gain;
    }
    for round in 0..rounds {
        let frames = leftovers(full, inst, &gain, all);
        let rides: Vec<f64> = frames.iter().map(|f| f.0).collect();
        if how.starts_with("weigh") {
            // A frame counts for as much as it is quiet: least squares with what each frame leaves as its noise.
            let floor = percentile(&frames.iter().map(|f| f.1).collect::<Vec<_>>(), 50.0) * 1e-9;
            let own = |f: &(f64, f64, f64)| if env("BYLEVEL").is_empty() { 1.0 } else { f.2 };
            let weigh: Vec<f64> = frames.iter().map(|f| own(f) / (f.1 + floor + 1e-20)).collect();
            // The levels' own average, which a gain fitted against them would take on.
            let sum = |of: &dyn Fn(usize) -> f64| (0..frames.len()).map(|t| weigh[t] * frames[t].2 * of(t)).sum::<f64>();
            let scale = sum(&|t| rides[t]) / sum(&|_| 1.0).max(1e-30);
            if say {
                let mut sorted = rides.clone();
                sorted.sort_unstable_by(f64::total_cmp);
                eprintln!("SCALE round {round}: levels average {scale:.3}, median {:.3}", sorted[sorted.len() / 2]);
            }
            let rides: Vec<f64> = if env("NORM").is_empty() { rides } else { rides.iter().map(|r| r / scale).collect() };
            let half = |h: usize| all.iter().copied().filter(|t| t / (SR / HOP / 2) % 2 == h).collect::<Vec<_>>();
            let sum = |got: &[(f64, f64, f64)], on: &[usize]| got.iter().zip(on).map(|(f, &t)| f.1 * weigh[t]).sum::<f64>();
            let tried: f64 = (0..2)
                .map(|h| sum(&leftovers(full, inst, &fit_weighed(full, inst, &half(1 - h), &rides, &weigh), &half(h)), &half(h)))
                .sum();
            let before = sum(&frames, all);
            if say {
                eprintln!("round {round}: weighed {tried:.1} against {before:.1}");
            }
            if tried < before || how.contains("nocheck") {
                gain = fit_weighed(full, inst, all, &rides, &weigh);
                continue;
            }
            return gain;
        }
        let quiet: Vec<usize> = if how.is_empty() || how == "quarter" {
            let level: Vec<f64> = frames.iter().map(|&(_, left, own)| db(left) - db(own)).collect();
            let cut = percentile(&level, 25.0);
            all.iter().copied().filter(|&t| level[t] <= cut).collect()
        } else {
            pick(&frames, all, &how)
        };
        if quiet.len() < MIN_QUIET {
            return gain;
        }
        let step: usize = env("STEP").parse().unwrap_or(SR / HOP / 2);
        // Half seconds in turns: a gain fitted on one half has to leave less in the other than the first gain did.
        let half = |h: usize| quiet.iter().copied().filter(|t| t / step % 2 == h).collect::<Vec<_>>();
        let tried: f64 = (0..2)
            .flat_map(|h| leftovers(full, inst, &fit(full, inst, &half(1 - h), &rides), &half(h)))
            .map(|f| f.1)
            .sum();
        let before = quiet.iter().map(|&t| frames[t].1).sum::<f64>();
        if say {
            eprintln!(
                "round {round}: {} of {} frames, halves {} and {}, {:.2} dB against {:.2}",
                quiet.len(), all.len(), half(0).len(), half(1).len(), db(tried), db(before)
            );
        }
        if tried < before {
            gain = fit(full, inst, &quiet, &rides);
        } else {
            return gain;
        }
    }
    gain
}

fn band_of(k: usize) -> usize {
    T.band_of_bin[k].unwrap_or(if k < 100 { 0 } else { NB - 1 })
}

/// Like `leftovers`, per band.
fn leftovers_bands(full: &Audio, inst: &Audio, gain: &[[C64; BINS]], frames: &[usize]) -> Vec<(f64, [f64; NB], [f64; NB])> {
    let of: Vec<usize> = (0..BINS).map(band_of).collect();
    par_chunks(frames.len(), |r| {
        let (mut ff, mut fi) = (Framer::new(full), Framer::new(inst));
        let (mut music, mut ratio) = (vec![[C64::default(); BINS]; 2], vec![0f64; 2 * BINS]);
        let measure = |&t: &usize| {
            let (f, i) = (ff.at(t), fi.at(t));
            let ride = best_ride(f, i, gain, &mut music, &mut ratio);
            let (mut left, mut own) = ([0.0; NB], [0.0; NB]);
            for c in 0..2 {
                for k in 0..BINS {
                    left[of[k]] += (wide(f[c][k]) - music[c][k] * ride).norm_sqr();
                    own[of[k]] += f64::from(i[c][k].norm_sqr()) * ride * ride;
                }
            }
            (ride, left, own)
        };
        frames[r].iter().map(measure).collect::<Vec<_>>()
    })
    .concat()
}

/// Every band has its own quiet moments.
fn refit_bands(full: &Audio, inst: &Audio, all: &[usize], first: Vec<[C64; BINS]>, how: &str, say: bool) -> Vec<[C64; BINS]> {
    let frames = leftovers_bands(full, inst, &first, all);
    let rides: Vec<f64> = frames.iter().map(|f| f.0).collect();
    let mut weigh = vec![[0f64; NB]; all.len()];
    let mut counts = [0; NB];
    let by_power = how.contains("power");
    let least = if how.contains("free") { 1 } else { MIN_QUIET };
    if how.contains("weigh") {
        // Every frame counts by how little it leaves.
        let wide = how.contains("wide");
        let near = if how.contains("smooth") { 4 } else { 0 };
        let level = |t: usize, b: usize| {
            let row = &frames[t].1;
            if wide { row[b.saturating_sub(1)..(b + 2).min(NB)].iter().sum::<f64>() / 3.0 } else { row[b] }
        };
        for b in 0..NB {
            let mean = frames.iter().map(|f| f.1[b]).sum::<f64>() / all.len() as f64;
            for t in 0..all.len() {
                let (lo, hi) = (t.saturating_sub(near), (t + near + 1).min(all.len()));
                let v = (lo..hi).map(|u| level(u, b)).sum::<f64>() / (hi - lo) as f64;
                weigh[t][b] = 1.0 / (v + 1e-9 * mean + 1e-30);
            }
            counts[b] = all.len();
        }
    } else {
        // One order for all bands, by what the whole frame leaves, and that is the noise of every band too.
        let mixed = how.contains("mixed");
        let total: Vec<f64> = frames.iter().map(|f| f.1.iter().sum()).collect();
        let music: Vec<f64> = frames.iter().map(|f| f.2.iter().sum()).collect();
        for b in 0..NB {
            let level = |t: usize| {
                if mixed {
                    if how.contains("level") { total[t] / music[t].max(1e-20) } else { total[t] }
                } else if by_power {
                    frames[t].1[b]
                } else {
                    frames[t].1[b] / frames[t].2[b].max(1e-20)
                }
            };
            let noise_of = |t: usize| if mixed { total[t] } else { frames[t].1[b] };
            let mut order: Vec<usize> = all.iter().copied().filter(|&t| frames[t].2[b] > 0.0).collect();
            order.sort_unstable_by(|&x, &y| level(x).total_cmp(&level(y)));
            let (mut noise, mut sum) = (0.0, 0.0);
            let mut best = (f64::INFINITY, 0);
            for (n, &t) in order.iter().enumerate() {
                noise += noise_of(t) * frames[t].2[b];
                sum += frames[t].2[b];
                let cost = noise / (sum * sum);
                if n + 1 >= least && cost < best.0 {
                    best = (cost, n + 1);
                }
            }
            for &t in &order[..best.1] {
                weigh[t][b] = 1.0;
            }
            counts[b] = best.1;
        }
    }
    let of: Vec<usize> = (0..BINS).map(band_of).collect();
    let step = SR / HOP / 2;
    // Half seconds in turns.
    let sums = |h: usize| {
        let used: Vec<usize> = all.iter().copied().filter(|t| t / step % 2 == h).collect();
        let parts = par_chunks(used.len(), |r| {
            let (mut ff, mut fi) = (Framer::new(full), Framer::new(inst));
            let mut cross = vec![[C64::default(); BINS]; 2];
            let mut auto = vec![[0f64; BINS]; 2];
            for &t in &used[r] {
                let (f, i) = (ff.at(t), fi.at(t));
                for c in 0..2 {
                    for k in 0..BINS {
                        let w = weigh[t][of[k]];
                        if w == 0.0 {
                            continue;
                        }
                        let ic = wide(i[c][k]) * rides[t];
                        cross[c][k] += wide(f[c][k]) * ic.conj() * w;
                        auto[c][k] += ic.norm_sqr() * w;
                    }
                }
            }
            (cross, auto)
        });
        let mut out = (vec![[C64::default(); BINS]; 2], vec![[0f64; BINS]; 2]);
        for (cross, auto) in parts {
            for c in 0..2 {
                for k in 0..BINS {
                    out.0[c][k] += cross[c][k];
                    out.1[c][k] += auto[c][k];
                }
            }
        }
        out
    };
    let halves = [sums(0), sums(1)];
    let gain = |on: &[usize]| -> Vec<[C64; BINS]> {
        (0..2)
            .map(|c| {
                std::array::from_fn(|k| {
                    let cross: C64 = on.iter().map(|&h| halves[h].0[c][k]).sum();
                    let auto: f64 = on.iter().map(|&h| halves[h].1[c][k]).sum();
                    if auto > 0.0 { cross / auto } else { C64::default() }
                })
            })
            .collect()
    };
    let second = gain(&[0, 1]);
    if how.contains("nocheck") {
        return second;
    }
    let (mut tried, mut before) = ([0.0; NB], [0.0; NB]);
    for h in 0..2 {
        let on: Vec<usize> = all.iter().copied().filter(|t| t / step % 2 == h).collect();
        for (f, &t) in leftovers_bands(full, inst, &gain(&[1 - h]), &on).iter().zip(&on) {
            for b in 0..NB {
                tried[b] += f.1[b] * weigh[t][b];
            }
        }
    }
    for (f, &t) in frames.iter().zip(all) {
        for b in 0..NB {
            before[b] += f.1[b] * weigh[t][b];
        }
    }
    if say {
        for b in 0..NB {
            eprintln!("{:6.0} Hz: {} frames, {:.1} dB against {:.1}", T.centers[b], counts[b], db(tried[b]), db(before[b]));
        }
    }
    if how.contains("one") {
        return if tried.iter().sum::<f64>() < before.iter().sum::<f64>() { second } else { first };
    }
    (0..2)
        .map(|c| std::array::from_fn(|k| if tried[of[k]] < before[of[k]] { second[c][k] } else { first[c][k] }))
        .collect()
}

fn fit_weighed(full: &Audio, inst: &Audio, frames: &[usize], rides: &[f64], weigh: &[f64]) -> Vec<[C64; BINS]> {
    let sums = par_chunks(frames.len(), |r| {
        let (mut ff, mut fi) = (Framer::new(full), Framer::new(inst));
        let mut cross = vec![[C64::default(); BINS]; 2];
        let mut auto = vec![[0f64; BINS]; 2];
        for &t in &frames[r] {
            let f = ff.at(t);
            let i = fi.at(t);
            for c in 0..2 {
                for k in 0..BINS {
                    let ic = wide(i[c][k]) * rides[t];
                    cross[c][k] += wide(f[c][k]) * ic.conj() * weigh[t];
                    auto[c][k] += ic.norm_sqr() * weigh[t];
                }
            }
        }
        (cross, auto)
    });
    (0..2)
        .map(|c| {
            std::array::from_fn(|k| {
                let cross: C64 = sums.iter().map(|s| s.0[c][k]).sum();
                let auto: f64 = sums.iter().map(|s| s.1[c][k]).sum();
                cross / auto.max(1e-30)
            })
        })
        .collect()
}

/// The voice in `full`, and how much of `inst` may still be in each frame of it, as a share of its power there.
pub fn subtract(full: &Audio, inst: &Audio) -> (Audio, Vec<f32>) {
    let count = n_frames(full.len().min(inst.len()));
    let all: Vec<usize> = (0..count).collect();
    let gain = refit(full, inst, &all, fit(full, inst, &all, &vec![1.0; count]));
    let (rides, left) = rides(full, inst, &gain, count);
    let t = &*T;
    let segment = |r: Range<usize>| {
        let (mut ff, mut fi) = (Framer::new(full), Framer::new(inst));
        let mut out = [vec![0f64; r.len() * HOP + N], vec![0f64; r.len() * HOP + N]];
        let (mut res, mut frame, mut scratch) = (t.c2r64.make_input_vec(), t.c2r64.make_output_vec(), t.c2r64.make_scratch_vec());
        for (n, frame_idx) in r.clone().enumerate() {
            let f = ff.at(frame_idx);
            let i = fi.at(frame_idx);
            let ride = rides[frame_idx];
            for c in 0..2 {
                for ((r, g), (fk, ik)) in res.iter_mut().zip(&gain[c]).zip(f[c].iter().zip(&i[c])) {
                    *r = wide(*fk) - g * wide(*ik) * ride;
                }
                res[0].im = 0.0;
                res[BINS - 1].im = 0.0;
                t.c2r64
                    .process_with_scratch(&mut res, &mut frame, &mut scratch)
                    .expect("residual ifft");
                for ((o, v), w) in out[c][n * HOP..].iter_mut().zip(&frame).zip(&t.win) {
                    *o += v / N as f64 * f64::from(*w);
                }
            }
        }
        (r.start, out)
    };
    let total = full.len() + N + HOP;
    let mut out = [vec![0f64; total], vec![0f64; total]];
    let mut norm = vec![0f64; total];
    for frame_idx in 0..count {
        for j in 0..N {
            norm[frame_idx * HOP + j] += f64::from(t.win[j] * t.win[j]);
        }
    }
    let batch = CHUNK * rayon::current_num_threads() * 2;
    for first in (0..count).step_by(batch) {
        for (start, seg) in par_ranges(first..(first + batch).min(count), segment) {
            for c in 0..2 {
                for (j, v) in seg[c].iter().enumerate() {
                    if let Some(o) = out[c].get_mut(start * HOP + j) {
                        *o += v;
                    }
                }
            }
        }
    }
    let pick = |c: usize| {
        (0..full.len())
            .map(|s| (out[c][s + N / 2] / norm[s + N / 2].max(1e-3)) as f32)
            .collect()
    };
    (Audio([pick(0), pick(1)]), left)
}

fn median_in_place(v: &mut [f64]) -> f64 {
    let n = v.len();
    let (_, &mut hi, _) = v.select_nth_unstable_by(n / 2, f64::total_cmp);
    if n % 2 == 1 {
        return hi;
    }
    let lo = v[..n / 2].iter().copied().fold(f64::NEG_INFINITY, f64::max);
    (lo + hi) / 2.0
}

pub fn shift(x: &Audio, lag: isize, length: usize) -> Result<Audio, String> {
    let skip = (-lag).max(0) as usize;
    let at = lag.max(0) as usize;
    let take = x.len().saturating_sub(skip).min(length.saturating_sub(at));
    if take == 0 {
        return Err(format!("shifting by {:+.1} s leaves no overlap", lag as f64 / SR as f64));
    }
    let mut out = Audio::zeros(length);
    for c in 0..2 {
        out.0[c][at..at + take].copy_from_slice(&x.0[c][skip..skip + take]);
    }
    Ok(out)
}

pub fn xcorr_lag(a: &[f64], b: &[f64], max_lag: usize) -> (isize, f64) {
    let size = (a.len() + b.len()).next_power_of_two();
    let mut planner = RealFftPlanner::<f64>::new();
    let (fwd, inv) = (planner.plan_fft_forward(size), planner.plan_fft_inverse(size));
    let spectrum = |x: &[f64]| {
        let mut buf = vec![0.0; size];
        buf[..x.len()].copy_from_slice(x);
        let mut out = fwd.make_output_vec();
        fwd.process(&mut buf, &mut out).expect("xcorr fft");
        out
    };
    let (sa, sb) = (spectrum(a), spectrum(b));
    let mut prod: Vec<C64> = sa.iter().zip(&sb).map(|(x, y)| x * y.conj()).collect();
    prod[0].im = 0.0;
    prod[size / 2].im = 0.0;
    let mut c = vec![0.0; size];
    inv.process(&mut prod, &mut c).expect("xcorr ifft");
    let lags: Vec<isize> = (0..=max_lag as isize).chain(-(max_lag as isize)..0).collect();
    let at = |lag: isize| c[lag.rem_euclid(size as isize) as usize] / size as f64;
    let best = lags[argmax(&lags.iter().map(|&l| at(l)).collect::<Vec<_>>())];
    let energy = a.iter().map(|x| x * x).sum::<f64>() * b.iter().map(|x| x * x).sum::<f64>();
    (best, at(best) / (energy + 1e-12).sqrt())
}

pub fn envelope(k: &[f32]) -> Vec<f64> {
    let level: Vec<f64> = k.iter().map(|&x| db(f64::from(x))).collect();
    let floor = percentile(&level, 95.0) - 40.0;
    level.iter().map(|&l| l.max(floor)).collect()
}

fn onset(e: &[f64]) -> Vec<f64> {
    e.iter().enumerate().map(|(i, &x)| (x - e[i.saturating_sub(1)]).max(0.0)).collect()
}

pub fn coarse_lag(target_env: &[f64], x_env: &[f64]) -> (isize, f64) {
    let (lag, corr) = xcorr_lag(&onset(target_env), &onset(x_env), (20.0 * FPS) as usize);
    (lag * HOP as isize, corr)
}

pub fn fine_lag(target: &Audio, x: &Audio, coarse: isize, x_env: &[f64]) -> Result<isize, String> {
    let seg = (15.0 * FPS) as usize;
    let mut power = Vec::with_capacity(x_env.len());
    let mut acc = 0.0;
    for &e in x_env {
        acc += 10f64.powf(e / 10.0);
        power.push(acc);
    }
    let gains: Vec<f64> = (0..power.len().saturating_sub(seg)).map(|j| power[j + seg] - power[j]).collect();
    let at = ((argmax(&gains) * HOP) as isize + coarse).max(0) as usize;
    let window = |a: &Audio| -> Vec<f64> {
        let (lo, hi) = (at.min(a.len()), (at + seg * HOP).min(a.len()));
        (lo..hi).map(|s| (f64::from(a.0[0][s]) + f64::from(a.0[1][s])) / 2.0).collect()
    };
    let (fine, _) = xcorr_lag(&window(target), &window(&shift(x, coarse, target.len())?), 2 * HOP);
    Ok(coarse + fine)
}
