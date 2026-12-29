// Standalone investigation. No song store, reference, host, or audio files.
use meek_core::{
    dsp::{Audio, FPS, SR},
    features::track,
    stats::{db, median},
};

fn signal(hz: f64, gain: f64, start: usize, end: usize) -> Audio {
    let mut x = Audio::zeros(3 * SR);
    for i in start..end {
        let sample = (gain * (i as f64 * hz * std::f64::consts::TAU / SR as f64).sin()) as f32;
        x.0[0][i] = sample;
        x.0[1][i] = sample;
    }
    x
}

#[derive(Debug, PartialEq)]
struct Reading {
    active: Vec<usize>,
    delta: f64,
    gain: f64,
}

fn estimate(dry: &Audio, backing: &Audio) -> Option<Reading> {
    let vocal = track(dry, false).k;
    let bed = track(backing, false).k;
    let peak = vocal.iter().copied().fold(0.0f32, f32::max);
    // The gate and equality target are probe assumptions, not a mix preset.
    let active: Vec<_> = vocal
        .iter()
        .enumerate()
        .filter_map(|(i, &p)| (p > 1e-10 && p > 0.01 * peak).then_some(i))
        .collect();
    let mut offsets = Vec::new();
    for &i in &active {
        if let Some(&b) = bed.get(i).filter(|&&b| b > 1e-10) {
            offsets.push(db(vocal[i] as f64) - db(b as f64));
        }
    }
    if offsets.len() < 10 {
        return None;
    }
    let delta = median(&offsets);
    Some(Reading {
        active,
        delta,
        gain: (-delta).clamp(-6.0, 6.0),
    })
}

fn main() {
    let bed = signal(500.0, 0.1, 0, 3 * SR);
    let voice = |change: f64| signal(250.0, 0.08 * 10f64.powf(change / 20.0), SR, 2 * SR);
    let read = |change| estimate(&voice(change), &bed).unwrap();
    let base = read(0.0);
    let louder = read(6.0);
    for (change, result) in [(0.0, &base), (6.0, &louder)] {
        let start = result.active[0] as f64 / FPS;
        let end = (*result.active.last().unwrap() + 1) as f64 / FPS;
        println!(
            "voice {change:+.1} dB | active [{start:.3}, {end:.3}) s | {} frames | voice minus bed {:+.4} dB | suggested gain {:+.4} dB",
            result.active.len(),
            result.delta,
            result.gain
        );
        assert!((start - 1.0).abs() < 0.04 && (end - 2.0).abs() < 0.04);
    }
    assert_eq!(base.active, louder.active);
    assert!(base.gain > 0.0 && louder.gain < 0.0);
    assert!((louder.gain - base.gain + 6.0).abs() < 0.01);
    assert_eq!(read(-25.0).gain, 6.0);
    assert_eq!(read(15.0).gain, -6.0);
    let silent = Audio::zeros(3 * SR);
    assert_eq!(estimate(&silent, &bed), None);
    assert_eq!(estimate(&voice(0.0), &silent), None);
    assert_eq!(estimate(&voice(0.0), &signal(500.0, 0.1, 0, SR / 2)), None);
    let hot = signal(500.0, 0.5, 0, 3 * SR);
    assert_eq!(estimate(&voice(0.0), &hot).unwrap().active, base.active);
    assert_eq!(base, read(0.0));
    println!("PASS: sign, scaling, bounds, silence, no overlap, bed independence, repeatability");
}
