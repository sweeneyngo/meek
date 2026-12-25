use realfft::RealFftPlanner;
use realfft::num_complex::Complex;

use crate::dsp::{Audio, FPS, HOP, coarse_lag, envelope, fine_lag, shift, subtract};
use crate::features::{Track, bleed, track};
use crate::stats::argmax;

pub struct Aligned {
    pub audio: Audio,
    pub lag: isize,
    pub corr: f64,
}

pub fn align_to(target: &Audio, target_k: &[f32], x: &Audio, fine: bool) -> Result<Aligned, String> {
    let x_env = envelope(&track(x, false).k);
    let (mut lag, corr) = coarse_lag(&envelope(target_k), &x_env);
    if fine {
        lag = fine_lag(target, x, lag, &x_env)?;
    }
    Ok(Aligned {
        audio: shift(x, lag, target.len())?,
        lag,
        corr,
    })
}

/// Places this close together are one place.
const SAME_PLACE: f64 = 0.5 * FPS;
/// A second place that fits this share as well as the best one leaves it open. The repeats of a whole take of the
/// demo song reach 0.66 of the best, and the second place for one or two of its lines at least 0.97.
const AS_GOOD: f64 = 0.8;
/// A take rendered from the start of the song belongs within this much of it.
const AT_START: f64 = 0.5 * FPS;
/// Where the place is open, the start is believed if the take stays quiet as long as the original does, and fits
/// there this share as well as the best. One line of the demo song rendered from the start reaches 0.51 or more.
/// A piece cut out of a song can reach 0.8 there, but it is seldom quiet that long.
const START_ENOUGH: f64 = 0.45;

pub struct Place {
    pub lag: isize,
    pub corr: f64,
    /// Whether this is the place. If not, the take fits more than one part of the song about as well.
    pub sure: bool,
}

/// Where a take belongs in the song, from the loudness of both. It may be a piece from anywhere in it, so every
/// place is tried. Where a part comes back and several places fit, the start of the song is taken if it is one of
/// them, because that is where a render begins.
pub fn place(target_env: &[f64], x_env: &[f64]) -> Place {
    let (target, x) = (onset(target_env), onset(x_env));
    let fits = correlate(&target, &x);
    // `fits[i]` is for the take starting this many frames into the song.
    let lag = |i: usize| i as isize + 1 - x.len() as isize;
    let near = |i: usize, at: isize, width: f64| (lag(i) - at).abs() as f64 <= width;
    let top = |keep: &dyn Fn(usize) -> bool| {
        let kept: Vec<f64> = fits.iter().enumerate().map(|(i, &v)| if keep(i) { v } else { -1.0 }).collect();
        argmax(&kept)
    };
    let best = top(&|_| true);
    // Nothing fits anywhere, as with silence: leave it where it is, and let what is in it speak.
    if fits[best] <= 0.0 {
        return Place {
            lag: 0,
            corr: 0.0,
            sure: true,
        };
    }
    let start = top(&|i| near(i, 0, AT_START));
    let second = top(&|i| !near(i, lag(best), SAME_PLACE));
    let open = fits[second] >= AS_GOOD * fits[best];
    // A render from the start is quiet until the original sings. A piece that was cut out of one seldom is.
    let waited = first_sound(x_env) + lag(start) >= first_sound(target_env) - AT_START as isize;
    let from_start = open && waited && fits[start] >= START_ENOUGH * fits[best];
    let at = if from_start { start } else { best };
    Place {
        lag: lag(at) * HOP as isize,
        corr: fits[at],
        sure: !open || from_start,
    }
}

/// The frame where a voice is first heard. It goes by the loudest moment, because a take of one line is mostly silence.
fn first_sound(e: &[f64]) -> isize {
    let loud = e.iter().copied().fold(f64::NEG_INFINITY, f64::max) - 20.0;
    e.iter().position(|&l| l > loud).unwrap_or(0) as isize
}

fn onset(e: &[f64]) -> Vec<f64> {
    e.iter().enumerate().map(|(i, &x)| (x - e[i.saturating_sub(1)]).max(0.0)).collect()
}

/// The normalized correlation of `x` with `target` for every way the two can overlap: from `x` ending where
/// `target` begins to `x` beginning where `target` ends.
fn correlate(target: &[f64], x: &[f64]) -> Vec<f64> {
    let size = (target.len() + x.len()).next_power_of_two();
    let mut planner = RealFftPlanner::<f64>::new();
    let (fwd, inv) = (planner.plan_fft_forward(size), planner.plan_fft_inverse(size));
    let spectrum = |v: &[f64]| {
        let mut buf = vec![0.0; size];
        buf[..v.len()].copy_from_slice(v);
        let mut out = fwd.make_output_vec();
        fwd.process(&mut buf, &mut out).expect("placing fft");
        out
    };
    let mut prod: Vec<Complex<f64>> = spectrum(target).iter().zip(spectrum(x)).map(|(a, b)| a * b.conj()).collect();
    prod[0].im = 0.0;
    prod[size / 2].im = 0.0;
    let mut c = vec![0.0; size];
    inv.process(&mut prod, &mut c).expect("placing ifft");
    let energy = |v: &[f64]| v.iter().map(|v| v * v).sum::<f64>();
    let norm = (energy(target) * energy(x) + 1e-12).sqrt() * size as f64;
    (1 - x.len() as isize..target.len() as isize)
        .map(|l| c[l.rem_euclid(size as isize) as usize] / norm)
        .collect()
}

pub struct Separated {
    pub vocal: Audio,
    pub track: Track,
    pub bleed_db: f64,
    pub bleed_bands: Vec<f64>,
    pub lag: isize,
    pub corr: f64,
}

pub fn separate(mix: &Audio, inst: &Audio, inst_track: &Track) -> Result<Separated, String> {
    let aligned = align_to(inst, &inst_track.k, mix, true)?;
    let (vocal, left) = subtract(&aligned.audio, inst);
    let vt = Track {
        left,
        ..track(&vocal, true)
    };
    let (bleed_db, bleed_bands) = bleed(&vt, inst_track);
    Ok(Separated {
        vocal,
        track: vt,
        bleed_db,
        bleed_bands,
        lag: aligned.lag,
        corr: aligned.corr,
    })
}
