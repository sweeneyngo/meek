use realfft::RealFftPlanner;
use realfft::num_complex::Complex;

use crate::dsp::{Audio, FPS, HOP, SR, coarse_lag, envelope, fine_lag, shift, subtract};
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
/// Only a take that sings less than half as long as the original can be open. In a song whose verses are alike, a
/// whole take fits one verse later 0.85 as well, and is still in the right place.
const AS_GOOD: f64 = 0.8;
/// A take rendered from the start of the song belongs within this much of it.
const AT_START: f64 = 0.5 * FPS;
/// Where the place is open, the start is believed if the take looks rendered from it, and fits there this share as
/// well as the best. One line of the demo song rendered from the start reaches 0.51 or more. A piece cut out of a
/// song can reach 0.8 there, but it seldom looks like a render from the start.
const START_ENOUGH: f64 = 0.45;
/// A render from the start is quiet for at least this long. A piece cut out of one seldom is, also where the song
/// sings at once.
const LEAD_IN: isize = FPS as isize;
/// It may make this much sound before the original sings, such as a breath or a click.
const EARLY: usize = FPS as usize;

pub struct Place {
    pub lag: isize,
    pub corr: f64,
    /// Whether this is the place. If not, the take fits more than one part of the song about as well.
    pub sure: bool,
    /// Whether the take looks rendered from the start of the song, wherever it fits.
    pub from_start: bool,
}

/// Where a take belongs in the song, from the loudness of both. It may be a piece from anywhere in it, so every
/// place is tried. Where a part comes back and several places fit, the start of the song is taken if it is one of
/// them, because that is where a render begins.
pub fn place(target_env: &[f64], x_env: &[f64]) -> Place {
    // The envelope's own floor goes by how loud most of the take is, which for one line of a long render is silence.
    // Without a higher floor the first attack out of it drowns every other.
    let floor = loudest(x_env) - 40.0;
    let x_env: Vec<f64> = x_env.iter().map(|&l| l.max(floor)).collect();
    let (target, x) = (onset(target_env), onset(&x_env));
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
            from_start: true,
        };
    }
    let start = top(&|i| near(i, 0, AT_START));
    let second = top(&|i| !near(i, lag(best), SAME_PLACE));
    let short = 2 * sung(&x_env).count() < sung(target_env).count();
    let open = short && fits[second] >= AS_GOOD * fits[best];
    // At the start, how much the take sounds before the original first does.
    let first = sung(target_env).next().unwrap_or(0) as isize - AT_START as isize;
    let early = sung(&x_env).filter(|&i| (i as isize) + lag(start) < first).count();
    let quiet = sung(&x_env).next().unwrap_or(0) as isize >= LEAD_IN;
    let from_start = quiet && early < EARLY;
    let is_start = open && from_start && fits[start] >= START_ENOUGH * fits[best];
    let at = if is_start { start } else { best };
    Place {
        lag: lag(at) * HOP as isize,
        corr: fits[at],
        sure: !open || is_start,
        from_start,
    }
}

fn loudest(e: &[f64]) -> f64 {
    e.iter().copied().fold(f64::NEG_INFINITY, f64::max)
}

/// The frames where a voice is heard. It goes by the loudest third of a second, because a take of one line is mostly silence, and a
/// drum that is left over in the original's voice can be far louder than that.
fn sung(e: &[f64]) -> impl Iterator<Item = usize> + '_ {
    let mut levels = e.to_vec();
    levels.sort_by(|a, b| b.total_cmp(a));
    let loud = levels.get(FPS as usize / 3).map_or(f64::INFINITY, |l| l - 20.0);
    e.iter().enumerate().filter(move |&(_, &l)| l > loud).map(|(i, _)| i)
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

/// Where a mix starts in its own instrumental, by the sound itself. `align_to` goes by loudness, and a loud voice over
/// a part of a song can send that to another place.
pub fn locate(inst: &Audio, mix: &Audio) -> isize {
    const STEP: usize = 8;
    let small = |x: &Audio| -> Vec<f64> {
        let mono = x.0[0].chunks_exact(STEP).zip(x.0[1].chunks_exact(STEP));
        mono.map(|(l, r)| l.iter().chain(r).map(|&s| f64::from(s)).sum()).collect()
    };
    let (a, b) = (small(inst), small(mix));
    let size = (a.len() + b.len()).next_power_of_two();
    let mut planner = RealFftPlanner::<f64>::new();
    let (fwd, inv) = (planner.plan_fft_forward(size), planner.plan_fft_inverse(size));
    let spectrum = |v: &[f64]| {
        let mut buf = vec![0.0; size];
        buf[..v.len()].copy_from_slice(v);
        let mut out = fwd.make_output_vec();
        fwd.process(&mut buf, &mut out).expect("locating fft");
        out
    };
    let mut both: Vec<Complex<f64>> = spectrum(&a).iter().zip(spectrum(&b)).map(|(a, b)| a * b.conj()).collect();
    both[0].im = 0.0;
    both[size / 2].im = 0.0;
    let mut fits = vec![0.0; size];
    inv.process(&mut both, &mut fits).expect("locating ifft");
    let best = (0..size).max_by(|&i, &j| fits[i].abs().total_cmp(&fits[j].abs())).unwrap_or(0);
    let coarse = if best < a.len() {
        best as isize
    } else {
        best as isize - size as isize
    } * STEP as isize;
    // Then to the sample, over up to ten seconds where both sound.
    let first = coarse.max(0);
    let length = (mix.len() as isize + coarse.min(0)).min(inst.len() as isize - first).max(0);
    let from = first + (length - 10 * SR as isize).max(0) / 2;
    let fit = |lag: isize| {
        let mut sum = 0.0;
        for i in from..from + length.min(10 * SR as isize) {
            if let (Ok(i), Ok(j)) = (usize::try_from(i), usize::try_from(i - lag))
                && i < inst.len()
                && j < mix.len()
            {
                sum += f64::from(inst.0[0][i] + inst.0[1][i]) * f64::from(mix.0[0][j] + mix.0[1][j]);
            }
        }
        sum.abs()
    };
    (coarse - 16..=coarse + 16)
        .max_by(|&a, &b| fit(a).total_cmp(&fit(b)))
        .unwrap_or(coarse)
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
    parted(align_to(inst, &inst_track.k, mix, true)?, inst, inst_track)
}

/// The same for a mix whose place is known: it starts `lag` samples into its off-vocal, and fits there by `corr`.
pub fn separate_at(mix: &Audio, inst: &Audio, inst_track: &Track, lag: isize, corr: f64) -> Result<Separated, String> {
    let audio = shift(mix, lag, inst.len())?;
    parted(Aligned { audio, lag, corr }, inst, inst_track)
}

fn parted(aligned: Aligned, inst: &Audio, inst_track: &Track) -> Result<Separated, String> {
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
