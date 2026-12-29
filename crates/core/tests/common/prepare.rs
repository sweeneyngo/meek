//! Shared synthetic input for the planner and the two-file command.
//! All ranges are half-open on the 48 kHz plan clock, including the mono lead's labels.
use std::{f64::consts::TAU, ops::Range};

pub const RATE: usize = 48_000;
pub const VOCAL_RATE: usize = 44_100;
const SEED: u32 = 0x5eed_0132;

#[derive(Debug, PartialEq)]
pub struct Truth {
    pub silence: Range<usize>,
    pub breaths: [Range<usize>; 2],
    pub steady: Range<usize>,
    pub jump: Range<usize>,
    pub jump_db: f64,
    pub chorus: Range<usize>,
    pub chorus_db: f64,
    pub impulses: [usize; 2],
    // Interior controls, separated from the jump by more than an analysis window.
    pub untouched: [Range<usize>; 3],
}

#[derive(Debug, PartialEq)]
pub struct Fixture {
    pub vocal: Vec<f32>,
    pub instrumental: Vec<[f32; 2]>,
    // The same events synthesized on the plan clock. This is not a resampling oracle.
    pub vocal_48k: Vec<f32>,
    pub truth: Truth,
}

fn tone(frame: usize, rate: usize, hz: usize) -> f32 {
    let phase = (frame * hz % rate) as f64 / rate as f64;
    // Quantize the cycle so roundoff near zero does not create spurious onsets.
    ((TAU * phase).sin() * 32767.).round() as f32 / 32768.
}

fn lead(rate: usize) -> Vec<f32> {
    let mut seed = SEED;
    (0..10 * rate)
        .map(|frame| {
            let ms = frame * 1000 / rate;
            let peak = match ms {
                600..750 | 5000..5150 => {
                    // Quiet seeded noise represents a breath, not a voiced level reference.
                    seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    return (seed as i32 as f32 / i32::MAX as f32) * 0.0001;
                }
                2000..2200 => 0.24,
                6000..9000 => 0.16,
                1000..2000 | 2200..4500 | 5500..6000 | 9000..9500 => 0.08,
                _ => return 0.,
            };
            peak * tone(frame, rate, 300)
        })
        .collect()
}

pub fn example() -> Fixture {
    let mut instrumental = vec![[0.; 2]; 11 * RATE];
    for (frame, channels) in instrumental.iter_mut().enumerate().take(10 * RATE).skip(RATE) {
        let gain = if (6 * RATE..9 * RATE).contains(&frame) { 2. } else { 1. };
        *channels = [gain * 0.10 * tone(frame, RATE, 400), gain * 0.06 * tone(frame, RATE, 600)];
    }
    // Two independent alignment markers after the mono file ends.
    instrumental[10 * RATE + RATE / 4][0] = 0.25;
    instrumental[10 * RATE + 3 * RATE / 4][1] = -0.125;

    // Fixed answers, independent of generated samples, estimator thresholds and FFT hops.
    let truth = Truth {
        silence: 0..24_000,
        breaths: [28_800..36_000, 240_000..247_200],
        steady: 48_000..96_000,
        jump: 96_000..105_600,
        jump_db: 9.542_425,
        chorus: 288_000..432_000,
        chorus_db: 6.020_600,
        impulses: [492_000, 516_000],
        untouched: [60_000..84_000, 120_000..192_000, 288_000..432_000],
    };
    Fixture {
        vocal: lead(VOCAL_RATE),
        instrumental,
        vocal_48k: lead(RATE),
        truth,
    }
}

#[test]
fn repeatable_stereo_markers_and_unequal_tails() {
    let a = example();
    assert!(a == example());
    assert_eq!(a.vocal.len(), 441_000);
    assert_eq!(a.vocal_48k.len(), 480_000);
    assert_eq!(a.instrumental.len(), 528_000);
    assert!(a.instrumental[a.truth.silence.clone()].iter().all(|&sample| sample == [0.; 2]));
    let markers: Vec<_> = a
        .instrumental
        .iter()
        .copied()
        .enumerate()
        .skip(a.vocal_48k.len())
        .filter(|(_, frame)| *frame != [0.; 2])
        .collect();
    let [left, right] = a.truth.impulses;
    assert_eq!(markers, [(left, [0.25, 0.]), (right, [0., -0.125])]);
}

#[test]
fn labels_match_both_lead_clocks_and_shared_gain_step() {
    let a = example();
    let t = &a.truth;
    let check_gain = |base: f64, level: f64, expected: f64| {
        assert!((10. * (level / base).log10() - expected).abs() < 0.001);
    };
    for (signal, rate) in [(&a.vocal, VOCAL_RATE), (&a.vocal_48k, RATE)] {
        let samples = |r: &Range<usize>| &signal[r.start * rate / RATE..r.end * rate / RATE];
        let power = |r: &Range<usize>| {
            let x = samples(r);
            x.iter().map(|&v| f64::from(v).powi(2)).sum::<f64>() / x.len() as f64
        };
        assert_eq!(power(&t.silence), 0.);
        for breath in &t.breaths {
            assert!((1e-10..1e-8).contains(&power(breath)));
        }
        let base = power(&t.steady);
        check_gain(base, power(&t.jump), t.jump_db);
        check_gain(base, power(&t.chorus), t.chorus_db);
        for (control, gain) in t.untouched.iter().zip([0., 0., t.chorus_db]) {
            check_gain(base, power(control), gain);
        }
    }
    for side in [0, 1] {
        let power = |r: &Range<usize>| a.instrumental[r.clone()].iter().map(|v| f64::from(v[side]).powi(2)).sum::<f64>() / r.len() as f64;
        let base = power(&t.steady);
        check_gain(base, power(&t.jump), 0.);
        check_gain(base, power(&t.chorus), t.chorus_db);
    }
}
