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

    /// The spectrum of both channels in the window around sample `frame * HOP`. Beyond its two ends the song is silent.
    pub fn at(&mut self, frame: usize) -> &[Vec<C32>; 2] {
        let t = &*T;
        // How much of the window lies before the song, and the first sample of the song that is in it.
        let before = (N / 2).saturating_sub(frame * HOP);
        let first = (frame * HOP).saturating_sub(N / 2);
        for c in 0..2 {
            // The window takes the song in one run: asked sample by sample, this took far longer.
            let song = self.x.0[c].get(first..).unwrap_or_default();
            let (silence, rest) = self.buf.split_at_mut(before);
            let (heard, after) = rest.split_at_mut(song.len().min(N - before));
            silence.fill(0.0);
            for ((b, x), w) in heard.iter_mut().zip(song).zip(&t.win[before..]) {
                *b = x * w;
            }
            after.fill(0.0);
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

/// The gain of each frequency and channel that takes the most of `inst` out of `full`, by least squares. A frame counts by
/// how little `last`, the gain before this one, leaves over in all of it: one frequency by itself can't tell a voice in
/// step with the music from music that was taken out well. Without `last` every frame counts the same.
fn fit(full: &Audio, inst: &Audio, count: usize, last: Option<&[[C64; BINS]]>) -> Vec<[C64; BINS]> {
    let sums = par_chunks(count, |r| {
        let (mut ff, mut fi) = (Framer::new(full), Framer::new(inst));
        let (mut music, mut ratio) = (vec![[C64::default(); BINS]; 2], vec![0f64; 2 * BINS]);
        let mut cross = vec![[C64::default(); BINS]; 2];
        let mut auto = vec![[0f64; BINS]; 2];
        let (mut ridden, mut own) = (0.0, 0.0);
        for t in r {
            let (f, i) = (ff.at(t), fi.at(t));
            let (ride, weight) = last.map_or((1.0, 1.0), |gain| {
                let ride = best_ride(f, i, gain, &mut music, &mut ratio);
                let both = (0..2).flat_map(|c| f[c].iter().zip(&music[c]));
                let left: f64 = both.map(|(f, g)| (wide(*f) - g * ride).norm_sqr()).sum();
                (ride, 1.0 / left.max(1e-20))
            });
            for c in 0..2 {
                for k in 0..BINS {
                    let ic = wide(i[c][k]) * ride;
                    cross[c][k] += wide(f[c][k]) * ic.conj() * weight;
                    auto[c][k] += ic.norm_sqr() * weight;
                }
            }
            // Counted by its level too, as in `auto`: where only the off-vocal plays, it is 0 and says nothing.
            let power = i.iter().flatten().map(|v| f64::from(v.norm_sqr())).sum::<f64>() * weight * ride;
            ridden += power * ride;
            own += power;
        }
        (cross, auto, ridden, own)
    });
    // Twice the gain at half the level takes out the same music. The usual level goes to the gain, so that it also fits where
    // the song has no level of its own and 1 stands in.
    let usual = sums.iter().map(|s| s.2).sum::<f64>() / sums.iter().map(|s| s.3).sum::<f64>().max(1e-20);
    (0..2)
        .map(|c| {
            std::array::from_fn(|k| {
                let cross: C64 = sums.iter().map(|s| s.0[c][k]).sum();
                let auto: f64 = sums.iter().map(|s| s.1[c][k]).sum();
                cross * usual / auto.max(1e-9)
            })
        })
        .collect()
}

/// Runs of this many frequencies in turns, so that neighbours, which share their sound, mostly stay together.
const RUN: usize = 16;
/// A second of frames: the stretch over which it is decided whether the song has a ride.
const STRETCH: usize = SR / HOP;
/// How far the power of a frame's window spreads around its middle, in frames, squared.
const SPREAD: f64 = 0.02 * (N * N) as f64 / (HOP * HOP) as f64;

/// What one frame says about the level of its music.
struct Moment {
    /// The level that fits it best.
    ride: f64,
    /// Whether that leaves less behind than no level at all does: more than 0 if so, and 1 at most.
    pays: f64,
    /// How far off the level may be, squared.
    noise: f64,
    /// How far from 1 it is, squared. The mistakes of the two halves cancel out over many frames, so in one it may be under 0.
    away: f64,
    /// The power of the music as the song has it, and as the off-vocal has it.
    own: f64,
    off_vocal: f64,
}

/// The level of the music in every frame under `gain`: the one that fits the frame best, or 1 all through a stretch where
/// that leaves less behind. Without a ride in the song, a level only follows the voice and lets the music through.
/// And how much of the off-vocal that may leave in each frame, for `Track::left`.
fn rides(full: &Audio, inst: &Audio, gain: &[[C64; BINS]], count: usize) -> (Vec<f64>, [Vec<f32>; 2]) {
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
            Moment {
                ride,
                pays,
                noise,
                away: (half[0] - 1.0) * (half[1] - 1.0),
                own,
                off_vocal,
            }
        };
        r.map(measure).collect::<Vec<_>>()
    });
    let frames: Vec<Moment> = frames.into_iter().flatten().collect();
    let stretch = |s: &[Moment]| {
        let pays = s.iter().map(|f| f.pays).sum::<f64>() > 0.0;
        s.iter()
            .map(|f| if pays { (f.ride, f.noise) } else { (1.0, f.away) })
            .collect::<Vec<_>>()
    };
    let (rides, off): (Vec<f64>, Vec<f64>) = frames.chunks(STRETCH).flat_map(stretch).unzip();
    // A level is as far off as two halves of the frequencies differ on it, and one level can't follow a change in a frame.
    let left = |t: usize, off: f64| {
        let now = &frames[t];
        // Where the music next to a frame is all but silent, its level there is only noise, and not a change.
        let step = |next: usize| (rides[next] - rides[t]) * (frames[next].own / now.own.max(1e-20)).min(1.0);
        let bend = (step((t + 1).min(count - 1)) - step(t.saturating_sub(1))) / 2.0;
        ((off + SPREAD * bend * bend) * now.own / now.off_vocal.max(1e-20)) as f32
    };
    let unsure = (0..count).map(|t| left(t, frames[t].noise)).collect();
    let away = (0..count).map(|t| left(t, off[t])).collect();
    (rides, [unsure, away])
}

/// The first gain is fitted over all of the song, voice and all. Where the voice is in step with the music it bends the
/// gain, and music stays behind even between the lines. So it is fitted again, and now the moments without the voice,
/// which leave the least, count the most. Once more gets much nearer where the first was far off.
const AGAIN: usize = 2;

/// The voice in `full`, and how much of `inst` may still be in each frame of it, as `Track::left` has it.
pub fn subtract(full: &Audio, inst: &Audio) -> (Audio, [Vec<f32>; 2]) {
    let count = n_frames(full.len().min(inst.len()));
    let first = fit(full, inst, count, None);
    let gain = (0..AGAIN).fold(first, |last, _| fit(full, inst, count, Some(&last)));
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

/// The lag of at most `most` either way where `at` is highest. Of equals, the first of 0 to `most`, then `-most` to -1.
fn best_lag(most: usize, at: impl Fn(isize) -> f64) -> isize {
    let lags: Vec<isize> = (0..=most as isize).chain(-(most as isize)..0).collect();
    lags[argmax(&lags.iter().map(|&l| at(l)).collect::<Vec<_>>())]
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
    let at = |lag: isize| c[lag.rem_euclid(size as isize) as usize] / size as f64;
    let best = best_lag(max_lag, at);
    let energy = a.iter().map(|x| x * x).sum::<f64>() * b.iter().map(|x| x * x).sum::<f64>();
    (best, at(best) / (energy + 1e-12).sqrt())
}

/// The lag `xcorr_lag` finds, for a `most` that is short beside the sound. `b` is taken a block at a time, each beside the
/// stretch of `a` it can reach, and the blocks are added up. That is many short transforms in place of one over all of the
/// sound and as much silence again, which takes longer and far more memory.
fn near_lag(a: &[f64], b: &[f64], most: usize) -> isize {
    // Much longer than the two sides a block reaches over, so that most of each transform is new sound.
    let size = (8 * most).next_power_of_two();
    let block = size - 2 * most;
    let mut planner = RealFftPlanner::<f64>::new();
    let (fwd, inv) = (planner.plan_fft_forward(size), planner.plan_fft_inverse(size));
    let (mut near, mut part) = (fwd.make_input_vec(), fwd.make_input_vec());
    let (mut fnear, mut fpart) = (fwd.make_output_vec(), fwd.make_output_vec());
    let mut sum = fwd.make_output_vec();
    for (n, samples) in b.chunks(block).enumerate() {
        // From `most` before the block to `most` after it, and silence where `a` has nothing.
        for (k, v) in near.iter_mut().enumerate() {
            *v = (n * block + k).checked_sub(most).and_then(|s| a.get(s)).copied().unwrap_or(0.0);
        }
        part[..samples.len()].copy_from_slice(samples);
        part[samples.len()..].fill(0.0);
        fwd.process(&mut near, &mut fnear).expect("fine fft");
        fwd.process(&mut part, &mut fpart).expect("fine fft");
        for ((s, x), y) in sum.iter_mut().zip(&fnear).zip(&fpart) {
            *s += x * y.conj();
        }
    }
    sum[0].im = 0.0;
    sum[size / 2].im = 0.0;
    let mut c = inv.make_output_vec();
    inv.process(&mut sum, &mut c).expect("fine ifft");
    // `near` begins `most` before its block, so a lag of 0 is at `most`.
    best_lag(most, |lag| c[(lag + most as isize) as usize])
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
    let fine = near_lag(&window(target), &window(&shift(x, coarse, target.len())?), 2 * HOP);
    Ok(coarse + fine)
}
