//! What a finished voice reads against its backing. Every number is a fixed formula on the audio as it is.
//! Times are samples at 48 kHz. The studies behind the measures are in docs/decisions/mixing-evidence.md.
use crate::dsp::{Audio, EAR, Filter, HOP, NB, SR, T};
use crate::features::{Track, track};
use crate::stats::{db, median, percentile};
use realfft::RealFftPlanner;

/// A lossy or low-rate file never held the top, so a reading under this says nothing about the mix.
const NO_AIR_DB: f64 = -50.;
/// Voice and backing further apart than this, or more uneven than `UNEVEN_DB`, have no typical level to read.
const FAR_DB: f64 = 24.;
const UNEVEN_DB: f64 = 6.;

pub(crate) fn rounded(x: f64) -> f64 {
    (x * 100.).round() / 100.
}

fn loud(k: f32) -> f64 {
    db(f64::from(k).max(1e-20))
}

/// Why a passage has no reading.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Unread {
    /// What is left at the end is under ten seconds.
    Short,
    /// Under three seconds of singing over the backing.
    LittleSinging,
    /// The level between voice and backing swings too much, or is too far from even, to have one typical value.
    UnevenBalance,
}

/// The frames that count: where the voice sings in stretches of 180 ms or more, over a backing that plays.
struct Sung {
    voice: Track,
    frames: Vec<usize>,
    /// K-weighted voice minus backing in each of `frames`.
    gaps: Vec<f64>,
}

impl Sung {
    fn of(v: &Audio, b: &Audio) -> Result<Sung, Unread> {
        let (voice, backing) = (track(v, false), track(b, false));
        let levels: Vec<f64> = voice.k.iter().map(|&k| loud(k)).collect();
        let gate = levels.iter().copied().fold(f64::NEG_INFINITY, f64::max) - 28.;
        let on = |i: usize| levels[i] >= gate && levels[i] > -85.;
        // A short gap may belong to a consonant. It joins two stretches, and its quiet frames still don't count.
        let mut spans: Vec<[usize; 2]> = vec![];
        for i in (0..levels.len()).filter(|&i| i * HOP < v.len() && on(i)) {
            match spans.last_mut() {
                Some(s) if i <= s[1] + 8 => s[1] = i + 1,
                _ => spans.push([i, i + 1]),
            }
        }
        let whole = v.len() / HOP;
        let (mut frames, mut gaps) = (vec![], vec![]);
        for i in spans.iter().filter(|[a, z]| z - a >= 18).flat_map(|&[a, z]| a..z) {
            if let Some(bed) = backing.k.get(i).map(|&k| loud(k)).filter(|&bed| on(i) && bed > -75.) {
                frames.push(i);
                gaps.push(levels[i] - bed);
            }
        }
        let peak = |x: &Audio| x.0.iter().flatten().fold(0_f32, |a, &b| a.max(b.abs()));
        if peak(v) < 0.001 || peak(b) < 0.001 || gaps.len() < 300 {
            return Err(Unread::LittleSinging);
        }
        let middle = median(&gaps);
        let spread: Vec<f64> = gaps.iter().map(|x| (x - middle).abs()).collect();
        if middle.abs() > FAR_DB || median(&spread) > UNEVEN_DB {
            return Err(Unread::UnevenBalance);
        }
        // The last frame can reach past the end of the sound.
        let kept = frames.iter().take_while(|&&i| i < whole).count();
        frames.truncate(kept);
        gaps.truncate(kept);
        Ok(Sung { voice, frames, gaps })
    }

    /// Typical power between `low` and `high` Hz against 240 to 900 Hz. The median frame is usually a vowel, so a few
    /// sharp consonants cannot set it.
    fn tone(&self, frames: &[usize], low: f64, high: f64) -> f64 {
        let share = |bands: &[f32; NB], low: f64, high: f64| -> f64 {
            (0..NB)
                .filter(|&j| (low..high).contains(&T.centers[j]))
                .map(|j| f64::from(bands[j]))
                .sum()
        };
        let level = |&i: &usize| {
            let bands = &self.voice.bands[i];
            db((share(bands, low, high) / share(bands, 240., 900.).max(1e-20)).clamp(1e-9, 1e9))
        };
        median(&frames.iter().map(level).collect::<Vec<_>>())
    }
}

/// Every reading of one passage, in the order of `records::MEASURES`.
pub fn read(v: &Audio, b: &Audio) -> Result<[Option<f64>; 9], Unread> {
    let sung = Sung::of(v, b)?;
    let level = |i: usize| {
        let power: f64 =
            v.0.iter()
                .flat_map(|side| &side[i * HOP..(i + 1) * HOP])
                .map(|&s| f64::from(s).powi(2))
                .sum();
        db(power / (2 * HOP) as f64)
    };
    let (frames, levels): (Vec<usize>, Vec<f64>) = sung.frames.iter().map(|&i| (i, level(i))).filter(|(_, l)| *l >= -65.).unzip();
    if levels.len() < 300 {
        return Err(Unread::LittleSinging);
    }
    let of = |low, high| sung.tone(&frames, low, high);
    let air = of(7900., 14500.);
    let mut values = [
        Some(median(&sung.gaps)),
        Some(percentile(&levels, 85.) - percentile(&levels, 20.)),
        Some(of(110., 240.)),
        Some(of(1200., 2600.)),
        (air >= NO_AIR_DB).then_some(air),
        fall(v),
        steadiness(v),
        sharpness(&sung.voice),
        None,
    ]
    .map(|x| x.map(rounded));
    // Clarity runs from 0 to 1, so it needs a finer step.
    values[8] = clarity(v, b).map(|c| (c * 1000.).round() / 1000.);
    Ok(values)
}

const STEP: usize = SR / 200;

/// Loudness-weighted power of every 5 ms, both channels added so opposite polarity cannot hide a phrase.
fn loudness(x: &Audio) -> Vec<f64> {
    let mut power = vec![0.; x.len() / STEP];
    let sides = if x.0[0] == x.0[1] { &x.0[..1] } else { &x.0[..] };
    for side in sides {
        let mut ear = EAR.map(Filter::new);
        for (p, part) in power.iter_mut().zip(side.chunks_exact(STEP)) {
            // The offset is far below hearing. It keeps the filters out of slow subnormal numbers in silence.
            let sum: f64 = part
                .iter()
                .map(|&s| ear.iter_mut().fold(f64::from(s) + 1e-15, |s, f| f.next(s)).powi(2))
                .sum();
            *p += sum / (STEP * sides.len()) as f64;
        }
    }
    power
}
/// Loudness Dynamic Range (Skovenborg 2012): how far a 25 ms loudness reading jumps above a 3 s one, as the 95th
/// percentile. Less is steadier. It matched what listeners call fine dynamics best of six measures, and Meek's tests
/// found that it follows compression and ignores room, echo and EQ. None with under two seconds of voice.
pub fn steadiness(voice: &Audio) -> Option<f64> {
    let hold = |ms: f64| 1. - (-5. / ms).exp();
    let (quick, slow) = (hold(25.), hold(3000.));
    let (mut fast, mut long) = (0., 0.);
    let pairs: Vec<[f64; 2]> = loudness(voice)
        .into_iter()
        .map(|p| {
            fast += quick * (p - fast);
            long += slow * (p - long);
            [db(fast + 1e-11), db(long + 1e-11)]
        })
        .skip(600)
        .collect();
    if pairs.is_empty() {
        return None;
    }
    let gate = percentile(&pairs.iter().map(|p| p[0]).collect::<Vec<_>>(), 95.) - 25.;
    let jumps: Vec<f64> = pairs.iter().filter(|p| p[0] > gate).map(|p| p[0] - p[1]).collect();
    (jumps.len() > 400).then(|| rounded(percentile(&jumps, 95.)))
}

/// Median drop over 40 ms wherever a band falls from within 20 dB of its loud level. Mean of four bands.
pub fn fall(x: &Audio) -> Option<f64> {
    let pass = |hz: f64, high: bool| {
        let w = std::f64::consts::TAU * hz / SR as f64;
        let (c, alpha) = (w.cos(), w.sin() * std::f64::consts::FRAC_1_SQRT_2);
        let edge = if high { 1. + c } else { 1. - c };
        let b = [edge / 2., if high { -edge } else { edge }, edge / 2.];
        (
            b.map(|v| v / (1. + alpha)),
            [1., -2. * c / (1. + alpha), (1. - alpha) / (1. + alpha)],
        )
    };
    // Add channel power, not samples, so opposite polarity cannot hide a phrase.
    let sides = if x.0[0] == x.0[1] { &x.0[..1] } else { &x.0[..] };
    let speed = &|low: f64| {
        let mut power = vec![0.; x.len() / HOP];
        for side in sides {
            let fresh = || [pass(low, true), pass(low, true), pass(2. * low, false), pass(2. * low, false)].map(Filter::new);
            let mut chain = fresh();
            for (p, hop) in power.iter_mut().zip(side.chunks_exact(HOP)) {
                let sum: f64 = hop
                    .iter()
                    .map(|&s| chain.iter_mut().fold(f64::from(s), |s, f| f.next(s)).powi(2))
                    .sum();
                *p += sum / (HOP * sides.len()) as f64;
                // In silence the filters would decay into subnormal numbers, which run about 100 times slower.
                // Wait for silence in the recording. Resetting under a steady sound would add a click.
                if sum < 1e-28 && hop.iter().all(|&s| s == 0.) {
                    chain = fresh();
                }
            }
        }
        let levels: Vec<f64> = power.into_iter().map(|p| db(p + 1e-10)).collect();
        if levels.is_empty() {
            return None;
        }
        let top = percentile(&levels, 95.);
        let drops: Vec<f64> = levels
            .windows(5)
            .filter(|w| w[0] > top - 20. && w[4] < w[0] - 1.5)
            .map(|w| (w[0] - w[4]) / 0.04)
            .collect();
        (top >= -60. && drops.len() > 20).then(|| median(&drops))
    };
    let bands: Vec<f64> = std::thread::scope(|s| {
        let runs = [300., 600., 1200., 2400.].map(|low| s.spawn(move || speed(low)));
        runs.into_iter().filter_map(|r| r.join().expect("band")).collect()
    });
    (bands.len() >= 2).then(|| rounded(bands.iter().sum::<f64>() / bands.len() as f64))
}

/// How far the loudest S sounds stand out: the 95th percentile of 5 to 10 kHz against the typical voice level.
fn sharpness(t: &Track) -> Option<f64> {
    let levels: Vec<_> = t.k.iter().map(|&k| loud(k)).collect();
    let gate = (levels.iter().copied().fold(f64::NEG_INFINITY, f64::max) - 28.).max(-85.);
    let active: Vec<_> = (0..levels.len()).filter(|&i| levels[i] >= gate).collect();
    if active.len() * HOP < 5 * SR {
        return None;
    }
    let high = |&i: &usize| {
        let bands = T.centers.iter().zip(&t.bands[i]).filter(|(f, _)| (4900. ..10100.).contains(*f));
        db(bands.map(|(_, &p)| f64::from(p)).sum::<f64>().max(1e-20))
    };
    let typical: Vec<_> = active.iter().map(|&i| levels[i]).collect();
    Some(percentile(&active.iter().map(high).collect::<Vec<_>>(), 95.) - median(&typical))
}

/// How much of the voice's movement survives under the backing, from 0 to 1. Short-time objective intelligibility
/// (Taal and others, 2011) for the voice alone against the voice with its backing, only while the voice is active.
/// None with less than five seconds of voice.
pub fn clarity(voice: &Audio, backing: &Audio) -> Option<f64> {
    // 25.6 ms every 12.8 ms, and 384 ms at a time, in 15 bands from 150 Hz up.
    const WINDOW: usize = 1229;
    const STEP: usize = 614;
    const SIZE: usize = 2048;
    const RUN: usize = 30;
    const BANDS: usize = 15;
    let n = voice.len().min(backing.len());
    let mono = |x: &Audio| -> Vec<f64> { (0..n).map(|i| f64::from(x.0[0][i] + x.0[1][i]) / 2.).collect() };
    let alone = mono(voice);
    let both: Vec<f64> = alone.iter().zip(mono(backing)).map(|(v, b)| v + b).collect();
    let starts: Vec<usize> = (0..n.saturating_sub(WINDOW)).step_by(STEP).collect();
    let loud: Vec<f64> = starts
        .iter()
        .map(|&a| db(alone[a..a + WINDOW].iter().map(|x| x * x).sum::<f64>() / WINDOW as f64))
        .collect();
    let gate = percentile(&loud, 99.) - 40.;
    let active: Vec<usize> = starts
        .into_iter()
        .zip(&loud)
        .filter(|&(_, &l)| l > gate && l > -80.)
        .map(|(a, _)| a)
        .collect();
    if active.len() * STEP < 5 * SR {
        return None;
    }
    let window: Vec<f64> = (1..=WINDOW)
        .map(|i| 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / (WINDOW + 1) as f64).cos())
        .collect();
    let edge = |i: f64| (150. * 2f64.powf(i / 3. - 1. / 6.) * SIZE as f64 / SR as f64).round() as usize;
    let edges: Vec<[usize; 2]> = (0..BANDS)
        .map(|i| [edge(i as f64), edge(i as f64 + 1.).max(edge(i as f64) + 1)])
        .collect();
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(SIZE);
    let bands = |x: &[f64]| -> Vec<[f64; BANDS]> {
        let (mut frame, mut out) = (fft.make_input_vec(), fft.make_output_vec());
        let of = |&a: &usize| {
            frame.fill(0.);
            for (f, (x, w)) in frame.iter_mut().zip(x[a..a + WINDOW].iter().zip(&window)) {
                *f = x * w;
            }
            fft.process(&mut frame, &mut out).expect("clarity fft");
            std::array::from_fn(|j| out[edges[j][0]..edges[j][1]].iter().map(|c| c.norm_sqr()).sum::<f64>().sqrt())
        };
        active.iter().map(of).collect()
    };
    let (clean, heard) = (bands(&alone), bands(&both));
    let (mut sum, mut count) = (0., 0);
    for end in (RUN..=clean.len()).step_by(5) {
        for j in 0..BANDS {
            let x: [f64; RUN] = std::array::from_fn(|i| clean[end - RUN + i][j]);
            let y: [f64; RUN] = std::array::from_fn(|i| heard[end - RUN + i][j]);
            let energy = |v: &[f64]| v.iter().map(|v| v * v).sum::<f64>();
            if energy(&x) < 1e-16 {
                continue;
            }
            let scale = (energy(&x) / (energy(&y) + 1e-20)).sqrt();
            let y: [f64; RUN] = std::array::from_fn(|i| (y[i] * scale).min(x[i] * (1. + 10f64.powf(0.75))));
            let mean = |v: &[f64]| v.iter().sum::<f64>() / RUN as f64;
            let (mx, my) = (mean(&x), mean(&y));
            let (mut xy, mut xx, mut yy) = (0., 0., 0.);
            for (x, y) in x.iter().zip(&y) {
                xy += (x - mx) * (y - my);
                xx += (x - mx).powi(2);
                yy += (y - my).powi(2);
            }
            if xx * yy > 0. {
                sum += xy / (xx * yy).sqrt();
                count += 1;
            }
        }
    }
    (count > 0).then(|| sum / f64::from(count))
}
