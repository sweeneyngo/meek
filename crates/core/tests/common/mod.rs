#![allow(dead_code)]

use std::f64::consts::PI;
use std::sync::LazyLock;

use meek_core::compare::{Band, Kind, analyse, render, response};
use meek_core::dsp::{Audio, SR, biquad_power};
use meek_core::features::{Profile, Track, profile, track};
use meek_core::stats::db;
use realfft::RealFftPlanner;
use realfft::num_complex::Complex;

pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xD1B5_4A32_D192_ED03)
    }

    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    pub fn uniform(&mut self, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * ((self.next_u64() >> 11) as f64 / (1u64 << 53) as f64)
    }

    pub fn normal(&mut self) -> f64 {
        let (u, v) = (self.uniform(f64::EPSILON, 1.0), self.uniform(0.0, 1.0));
        (-2.0 * u.ln()).sqrt() * (2.0 * PI * v).cos()
    }
}

pub fn filter(x: &[f64], gain_at: impl Fn(f64) -> f64) -> Vec<f64> {
    let n = x.len();
    let mut planner = RealFftPlanner::<f64>::new();
    let (fwd, inv) = (planner.plan_fft_forward(n), planner.plan_fft_inverse(n));
    let mut buf = x.to_vec();
    let mut spec = fwd.make_output_vec();
    fwd.process(&mut buf, &mut spec).expect("fft");
    for (k, s) in spec.iter_mut().enumerate() {
        *s *= gain_at(k as f64 * SR as f64 / n as f64);
    }
    spec[0].im = 0.0;
    if n % 2 == 0 {
        spec[n / 2].im = 0.0;
    }
    let mut out = vec![0.0; n];
    inv.process(&mut spec, &mut out).expect("ifft");
    out.iter().map(|v| v / n as f64).collect()
}

fn per_channel(x: &Audio, f: impl Fn(&[f64]) -> Vec<f64>) -> Audio {
    Audio(std::array::from_fn(|c| {
        f(&x.0[c].iter().map(|&v| f64::from(v)).collect::<Vec<_>>())
            .iter()
            .map(|&v| v as f32)
            .collect()
    }))
}

pub fn eq(x: &Audio, bands: &[Band]) -> Audio {
    per_channel(x, |ch| {
        filter(ch, |f| {
            bands
                .iter()
                .map(|b| {
                    let (num, den) = meek_core::compare::biquad(b);
                    biquad_power(&num, &den, f).sqrt()
                })
                .product()
        })
    })
}

pub fn scale(x: &Audio, gain_db: f64) -> Audio {
    let g = 10f64.powf(gain_db / 20.0) as f32;
    Audio(x.0.clone().map(|ch| ch.iter().map(|v| v * g).collect()))
}

pub fn mix(a: &Audio, b: &Audio) -> Audio {
    Audio(std::array::from_fn(|c| a.0[c].iter().zip(&b.0[c]).map(|(x, y)| x + y).collect()))
}

pub fn compress(x: &Audio, threshold_db: f64, ratio: f64) -> Audio {
    let (attack, release) = (0.005f64, 0.08f64);
    let blk = SR / 1000;
    let n = x.len() / blk;
    let (ka, kr) = ((-1.0 / (attack * 1000.0)).exp(), (-1.0 / (release * 1000.0)).exp());
    let mut g = 0.0;
    let mut gains = Vec::with_capacity(n);
    for j in 0..n {
        let power: f64 = (0..2)
            .flat_map(|c| x.0[c][j * blk..(j + 1) * blk].iter())
            .map(|&v| f64::from(v) * f64::from(v))
            .sum::<f64>()
            / (2 * blk) as f64;
        let target = ((threshold_db - db(power)) * (1.0 - 1.0 / ratio)).min(0.0);
        let k = if target < g { ka } else { kr };
        g = k * g + (1.0 - k) * target;
        gains.push(10f64.powf(g / 20.0));
    }
    let last = gains.last().copied().unwrap_or(1.0);
    Audio(x.0.clone().map(|ch| {
        ch.iter()
            .enumerate()
            .map(|(s, v)| v * gains.get(s / blk).copied().unwrap_or(last) as f32)
            .collect()
    }))
}

pub fn reverb(x: &Audio, rt60: f64, wet_db: f64, seed: u64, highs_db: f64) -> Audio {
    let mut rng = Rng::new(seed);
    let len = (SR as f64 * (3.0 * rt60).min(4.0)) as usize;
    let mono: Vec<f64> = (0..x.len()).map(|s| (f64::from(x.0[0][s]) + f64::from(x.0[1][s])) / 2.0).collect();
    let size = (mono.len() + len).next_power_of_two();
    let mut planner = RealFftPlanner::<f64>::new();
    let (fwd, inv) = (planner.plan_fft_forward(size), planner.plan_fft_inverse(size));
    let spectrum = |v: &[f64]| {
        let mut buf = vec![0.0; size];
        buf[..v.len()].copy_from_slice(v);
        let mut out = fwd.make_output_vec();
        fwd.process(&mut buf, &mut out).expect("fft");
        out
    };
    let dry = spectrum(&mono);
    let wet: [Vec<f64>; 2] = std::array::from_fn(|_| {
        let mut ir: Vec<f64> = (0..len)
            .map(|i| rng.normal() * (-6.91 * i as f64 / SR as f64 / rt60).exp())
            .collect();
        ir[..(0.02 * SR as f64) as usize].fill(0.0);
        let norm = ir.iter().map(|v| v * v).sum::<f64>().sqrt();
        ir.iter_mut().for_each(|v| *v /= norm);
        let mut prod: Vec<Complex<f64>> = dry.iter().zip(spectrum(&ir)).map(|(a, b)| a * b).collect();
        prod[0].im = 0.0;
        prod[size / 2].im = 0.0;
        let mut out = vec![0.0; size];
        inv.process(&mut prod, &mut out).expect("ifft");
        let wet: Vec<f64> = out[..mono.len()].iter().map(|v| v / size as f64).collect();
        if highs_db == 0.0 {
            return wet;
        }
        let (b, a) = meek_core::compare::biquad(&Band {
            kind: Kind::HighShelf,
            freq: 3000.0,
            gain: highs_db,
            bw: 1.0,
        });
        filter(&wet, |f| biquad_power(&b, &a, f).sqrt())
    });
    let g = 10f64.powf(wet_db / 20.0);
    Audio(std::array::from_fn(|c| {
        x.0[c].iter().zip(&wet[c]).map(|(&d, &w)| (f64::from(d) + g * w) as f32).collect()
    }))
}

pub fn delay(x: &Audio, seconds: f64, level_db: f64, feedback_db: f64) -> Audio {
    let step = (seconds * SR as f64) as usize;
    Audio(std::array::from_fn(|c| {
        let ch = &x.0[c];
        let mut out: Vec<f64> = ch.iter().map(|&v| f64::from(v)).collect();
        for k in (1..=6).take_while(|k| k * step < ch.len()) {
            let g = 10f64.powf((level_db + (k - 1) as f64 * feedback_db) / 20.0);
            for s in k * step..ch.len() {
                out[s] += f64::from(ch[s - k * step]) * g;
            }
        }
        out.iter().map(|&v| v as f32).collect()
    }))
}

pub fn shaped_noise(rng: &mut Rng, seconds: f64, tilt: f64, rms: f64) -> Audio {
    let n = (seconds * SR as f64) as usize;
    let ch: [Vec<f64>; 2] = std::array::from_fn(|_| {
        let noise: Vec<f64> = (0..n).map(|_| rng.normal()).collect();
        filter(&noise, |f| 1.0 / f.max(30.0).powf(tilt))
    });
    let sd = (ch.iter().flatten().map(|v| v * v).sum::<f64>() / (2 * n) as f64).sqrt();
    Audio(ch.map(|c| c.iter().map(|v| (v / sd * rms) as f32).collect()))
}

/// The noise of the breath. No song may have the same: its voice would be partly its own backing.
const BREATH: u64 = 11;

/// Breath that follows a voice, so it has sound above its harmonics like a real one.
pub fn breath(voice: &Audio) -> Audio {
    let noise = shaped_noise(&mut Rng::new(BREATH), voice.len() as f64 / SR as f64, 0.3, 0.2);
    let mut level = 0.0f32;
    let envelope: Vec<f32> = voice.0[0]
        .iter()
        .map(|v| {
            level += (v.abs() - level) / (SR / 100) as f32;
            level
        })
        .collect();
    Audio(std::array::from_fn(|_| {
        noise.0[0].iter().zip(&envelope).map(|(n, e)| n * e).collect()
    }))
}

pub fn synth_song(seconds: f64, seed: u64) -> (Audio, Audio, Vec<(f64, f64)>) {
    synth_song_moved(seconds, seed, 0.0)
}

/// The same with a voice that sings so many half tones higher than the music.
pub fn synth_song_moved(seconds: f64, seed: u64, half_tones: f64) -> (Audio, Audio, Vec<(f64, f64)>) {
    assert_ne!(seed, BREATH);
    let mut rng = Rng::new(seed);
    let n = (seconds * SR as f64) as usize;
    let t = |s: usize| s as f64 / SR as f64;
    let mut inst = shaped_noise(&mut rng, seconds, 0.5, 0.1);
    for ch in &mut inst.0 {
        for (s, v) in ch.iter_mut().enumerate() {
            *v += (0.05 * (2.0 * PI * 110.0 * t(s)).sin() * (1.0 + 0.5 * (2.0 * PI * 2.0 * t(s)).sin())) as f32;
        }
    }
    let mut vocal = vec![0f32; n];
    let mut phrases = Vec::new();
    let mut at = 2.0;
    while at + 3.0 < seconds - 2.0 {
        let dur = rng.uniform(2.0, 3.5);
        let f0 = rng.uniform(180.0, 330.0) * 2f64.powf(half_tones / 12.0);
        let (start, end) = ((at * SR as f64).ceil() as usize, (((at + dur) * SR as f64).ceil() as usize).min(n));
        let mut phase = 0.0;
        for (s, sample) in vocal.iter_mut().enumerate().take(end).skip(start) {
            let tt = t(s) - at;
            phase += 2.0 * PI * f0 * (1.0 + 0.01 * (2.0 * PI * 5.5 * tt).sin()) / SR as f64;
            let env = (tt / 0.05).min(1.0) * ((dur - tt) / 0.08).min(1.0) * (0.7 + 0.3 * (2.0 * PI * 1.3 * tt).sin().powi(2));
            let tone: f64 = (1..40)
                .filter(|&h| f64::from(h) * f0 < 16000.0)
                .map(|h| {
                    let h = f64::from(h);
                    let partial = (h * phase).sin() / h;
                    partial * (-((h * f0 - 2800.0).powi(2)) / 2e6).exp() * 3.0 + partial
                })
                .sum();
            *sample = (0.08 * env * tone) as f32;
        }
        phrases.push((at, at + dur));
        at += dur + rng.uniform(1.0, 1.6);
    }
    (inst, Audio([vocal.clone(), vocal]), phrases)
}

/// Sung notes on a 120 bpm grid (`step` s long or twice that, sounding for `len` of it), 3 s phrases, 1 s rests.
pub fn rhythm(seed: u64, step: f64, len: f64) -> Audio {
    let mut rng = Rng::new(seed);
    let mut x = vec![0f32; 40 * SR];
    let mut at = 2.0;
    while at + 3.0 < 38.0 {
        let mut start = at;
        while start < at + 2.9 {
            let dur = if rng.uniform(0.0, 1.0) < 0.3 { 2.0 * step } else { step };
            let (f0, gain) = (rng.uniform(180.0, 330.0), rng.uniform(0.5, 1.0));
            let (a, b) = (
                (start * SR as f64) as usize,
                ((start + dur * len).min(at + 3.0) * SR as f64) as usize,
            );
            for (s, v) in x.iter_mut().enumerate().take(b).skip(a) {
                let t = (s - a) as f64 / SR as f64;
                let env = (t / 0.01).min(1.0) * ((b - s) as f64 / SR as f64 / 0.03).min(1.0);
                let tone: f64 = (1..20).map(|h| (2.0 * PI * f64::from(h) * f0 * t).sin() / f64::from(h)).sum();
                *v = (0.08 * gain * env * tone) as f32;
            }
            start += dur;
        }
        at += 4.0;
    }
    Audio([x.clone(), x])
}

/// Words 0.3 to 0.6 s apart for 40 s, with no rest among them that is long enough to listen in. When they are sung is the same for every
/// `singer`, and how high and how loud is not. `ends` is how long a word takes to fade by 60 dB, in seconds.
pub fn close_words(singer: u64, ends: f64) -> Audio {
    let (mut when, mut how) = (Rng::new(77), Rng::new(singer));
    let mut x = vec![0f32; 40 * SR];
    let mut at = 1.0;
    while at < 39.4 {
        let (long, rest) = (when.uniform(0.25, 0.6), when.uniform(0.3, 0.6));
        let (f0, gain) = (how.uniform(180.0, 330.0), how.uniform(0.5, 1.0));
        let start = (at * SR as f64) as usize;
        for (s, v) in x[start..].iter_mut().enumerate().take(((long + ends) * SR as f64) as usize) {
            let t = s as f64 / SR as f64;
            let fades = 10f64.powf(-3.0 * (t - long).max(0.0) / ends);
            let tone: f64 = (1..20).map(|h| (2.0 * PI * f64::from(h) * f0 * t).sin() / f64::from(h)).sum();
            *v += (0.08 * gain * (t / 0.02).min(1.0) * fades * tone) as f32;
        }
        at += long + rest;
    }
    Audio([x.clone(), x])
}

/// Four chords going round every 2 s, and a voice an octave over each chord's root, in lines of 2.5 s with 1.5 s between
/// them. So much of the voice is in step with the music that it bends a gain fitted over all of the song.
pub fn looped(seconds: usize) -> (Audio, Audio) {
    const CHORDS: [[f64; 3]; 4] = [
        [220.0, 277.18, 329.63],
        [246.94, 311.13, 369.99],
        [196.0, 246.94, 293.66],
        [220.0, 261.63, 329.63],
    ];
    let mut rng = Rng::new(5);
    let hiss = shaped_noise(&mut rng, 2.0, 0.0, 0.005);
    let air = shaped_noise(&mut rng, seconds as f64, 0.0, 0.02);
    let tone = |f: f64, s: usize, harmonics: i32| -> f64 {
        let t = (s % (2 * SR)) as f64 / SR as f64;
        (1..=harmonics)
            .map(|h| (2.0 * PI * f * f64::from(h) * t).sin() / f64::from(h))
            .sum()
    };
    let chord = |s: usize| CHORDS[s % (2 * SR) / (SR / 2)];
    let round: Vec<f32> = (0..2 * SR)
        .map(|s| (0.03 * chord(s).iter().map(|&f| tone(f, s, 8)).sum::<f64>()) as f32)
        .collect();
    let inst = Audio(std::array::from_fn(|c| {
        (0..seconds * SR).map(|s| round[s % (2 * SR)] + hiss.0[c][s % (2 * SR)]).collect()
    }));
    let voice: Vec<f32> = (0..seconds * SR)
        .map(|s| {
            if s % (4 * SR) < 5 * SR / 2 {
                (0.02 * tone(2.0 * chord(s)[0], s, 12)) as f32 + air.0[0][s]
            } else {
                0.0
            }
        })
        .collect();
    (inst, Audio([voice.clone(), voice]))
}

/// Nothing at all above `top_hz`, like a voicebank recorded at a low sample rate.
pub fn lowpass(x: &Audio, top_hz: f64) -> Audio {
    per_channel(x, |ch| filter(ch, |f| if f < top_hz { 1.0 } else { 0.0 }))
}

/// Breath noise under each phrase, so the vocal has something in every band.
pub fn airy(x: &Audio, phrases: &[(f64, f64)]) -> Audio {
    let noise = shaped_noise(&mut Rng::new(9), x.len() as f64 / SR as f64, 0.5, 0.003);
    let mut out = x.clone();
    for &(a, b) in phrases {
        let range = (a * SR as f64) as usize..(b * SR as f64) as usize;
        for (o, n) in out.0.iter_mut().zip(&noise.0) {
            o[range.clone()].iter_mut().zip(&n[range.clone()]).for_each(|(v, n)| *v += n);
        }
    }
    out
}

pub struct Song {
    pub inst: Audio,
    pub vocal: Audio,
    pub phrases: Vec<(f64, f64)>,
    pub it: Track,
    pub reference: Profile,
}

pub static SONG: LazyLock<Song> = LazyLock::new(|| {
    let (inst, vocal, phrases) = synth_song(40.0, 0);
    let it = track(&inst, false);
    let reference = measure(&vocal, &it);
    Song {
        inst,
        vocal,
        phrases,
        it,
        reference,
    }
});

pub fn measure(vocal: &Audio, it: &Track) -> Profile {
    profile(&track(vocal, true), it, -120.0, None, None).expect("profile")
}

pub fn check_against(user: &Audio, reference: &Profile) -> (Profile, String) {
    let prof = profile(&track(user, true), &SONG.it, -120.0, None, Some(reference)).expect("profile");
    let text = render("test", &analyse(reference, &prof, None, 0, 0.0, 1.0));
    (prof, text)
}

pub fn check(user: &Audio) -> (Profile, String) {
    check_against(user, &SONG.reference)
}

pub fn row(text: &str, label: &str) -> String {
    text.lines()
        .map(str::trim)
        .find(|l| l.starts_with(label))
        .unwrap_or_else(|| panic!("no row {label} in\n{text}"))
        .to_string()
}

pub fn table_rows(text: &str) -> Vec<String> {
    let body = text
        .split("Level and dynamics")
        .nth(1)
        .and_then(|b| b.split("Delay:").next())
        .unwrap_or_default();
    body.lines()
        .filter(|l| l.starts_with("  ") && !l.trim_end().ends_with("action"))
        .map(|l| l.trim().to_string())
        .collect()
}

pub fn band_response(kind: Kind, freq: f64, gain: f64, bw: f64) -> [f64; 24] {
    response(&Band { kind, freq, gain, bw })
}
