use meek_core::{
    dsp::{Audio, SR},
    prepare::{MixPlan, Source, plan},
};
use std::{f64::consts::TAU, ops::Range};

// recovery-v1. Seed the phase of stable tones so only the planted gain varies.
// Swapping stereo channels gives the bed equal energy without a second analysis.
const SEED: u32 = 0x154a_2026;
const FRAMES: usize = 3 * SR;

fn fixture(region: Range<usize>, db: f64) -> (Audio, Audio, MixPlan) {
    let phase = TAU * f64::from(SEED) / f64::from(u32::MAX);
    let mut clean = Audio::zeros(FRAMES);
    for (channel, (level, hz)) in clean.0.iter_mut().zip([(0.08, 300.), (0.05, 400.)]) {
        for (i, sample) in channel.iter_mut().enumerate() {
            *sample = (level * (TAU * hz * i as f64 / SR as f64 + phase).sin()) as f32;
        }
    }
    let mut bed = clean.clone();
    bed.0.swap(0, 1);
    let mut damaged = clean.clone();
    let scale = 10_f64.powf(db / 20.) as f32;
    for channel in &mut damaged.0 {
        for sample in &mut channel[region.clone()] {
            *sample *= scale;
        }
    }
    let src = Source {
        rate: SR,
        frames: FRAMES,
        channels: 2,
    };
    let p = plan(&damaged, &bed, src.clone(), src, false).unwrap();
    p.validate().unwrap();
    (clean, damaged, p)
}

// Score flat parts of the proposed controls against pristine samples. Neither
// AA's loudness estimate nor its detected boundaries define the target.
fn score(clean: &Audio, damaged: &Audio, region: Range<usize>, planted: f64, correction: f64) -> f64 {
    let energy = |audio: &Audio| {
        audio
            .0
            .iter()
            .flat_map(|ch| &ch[region.clone()])
            .map(|&x| f64::from(x).powi(2))
            .sum::<f64>()
    };
    let before = 10. * (energy(damaged) / energy(clean)).log10();
    let after = before + correction;
    eprintln!("recovery-v1 seed={SEED:#x} {region:?}: {before:.3} -> {after:.3} dB");
    assert!((before - planted).abs() < 0.001);
    assert!(before * correction < 0., "wrong sign: {before} + {correction} dB");
    assert!(after.abs() < before.abs());
    after
}

#[test]
fn global_gain_recovers_in_both_directions() {
    // Interior of the fader range, with ample headroom for the louder case.
    for db in [-4.5, 4.5] {
        let (clean, damaged, p) = fixture(0..FRAMES, db);
        assert!(p.rides.is_empty());
        assert_eq!(p.instrumental_db, 0.);
        assert!(score(&clean, &damaged, 0..FRAMES, db, p.vocal_db + 1.5).abs() <= 0.02);
    }
}

#[test]
fn isolated_jump_improves_without_moving_the_phrase() {
    let event = 6 * SR / 5..7 * SR / 5;
    let (clean, damaged, p) = fixture(event.clone(), 9.);
    assert_eq!((p.vocal_db, p.instrumental_db), (-1.5, 0.));
    assert_eq!(p.rides.len(), 1);
    let ride = &p.rides[0];
    // Leave 40 ms either side to exclude the 20 ms ramps and timing uncertainty.
    let ramp = SR / 50;
    let plateau = event.start + 2 * ramp..event.end - 2 * ramp;
    assert!(ride.start + ramp <= plateau.start && ride.end >= plateau.end + ramp);
    let residual = score(&clean, &damaged, plateau, 9., ride.gain_db);
    assert!((residual - 6.).abs() <= 0.02, "expected a cautious 3 dB cut");

    // Outside the fault the original error is zero. Charge even the ramps at
    // full depth to bound mean absolute dB error without guessing REAPER's curve.
    let early = event.start.saturating_sub(ride.start);
    let late = ride.end.saturating_sub(event.end);
    assert!(early.max(late) <= ramp);
    let bound = ride.gain_db.abs() * (early + late) as f64 / (FRAMES - event.len()) as f64;
    eprintln!("outside event: 0 -> at most {bound:.4} dB mean absolute error");
    assert!(bound <= 0.05);
}
