use super::{Audio, MixPlan, SR, Source, plan};
use meek_core::dsp::HOP;

fn inspect(voice: &Audio, bed: &Audio) -> MixPlan {
    let source = |a: &Audio| Source {
        frames: a.len(),
        channels: 2,
        rate: SR,
    };
    plan(voice, bed, source(voice), source(bed), false).unwrap()
}

fn stereo(n: usize, levels: [f64; 2]) -> Audio {
    let mut a = Audio::zeros(n);
    for (channel, level) in a.0.iter_mut().zip(levels) {
        for (i, x) in channel.iter_mut().enumerate() {
            *x = (level * (std::f64::consts::TAU * 300. * i as f64 / SR as f64).sin()) as f32;
        }
    }
    a
}

#[test]
fn consonant_gap_rest_sparse_entry_and_partial_last_frame() {
    let n = 300 * HOP + 137;
    let bed = stereo(n, [0.08; 2]);
    let mut voice = bed.clone();
    for ch in &mut voice.0 {
        ch[..20 * HOP].fill(0.);
        ch[60 * HOP..66 * HOP].fill(0.);
        ch[110 * HOP..160 * HOP].fill(0.);
        // A 40 ms isolated entry falls short of the sustained phrase requirement.
        ch[164 * HOP..190 * HOP].fill(0.);
    }
    let p = inspect(&voice, &bed);
    // A centered Hann window crosses the gate one hop before each tone and one
    // hop past its stop. The exclusive final boundary must clamp to the source.
    assert_eq!(p.phrases, [[19 * HOP, 112 * HOP], [189 * HOP, n]]);
    assert!(p.rides.is_empty());
}

fn assert_no_balance(p: &MixPlan) {
    assert_eq!((p.vocal_db, p.instrumental_db), (0., 0.));
    assert!(p.rides.is_empty());
    assert!(p.reasons.iter().any(|s| s.contains("Insufficient sustained overlap")));
}

#[test]
fn bridging_a_gap_does_not_supply_extra_balance_evidence() {
    let bed = stereo(SR, [0.1; 2]);
    let mut voice = stereo(SR, [0.06; 2]);
    for ch in &mut voice.0 {
        ch[..10 * HOP].fill(0.);
        ch[58 * HOP..].fill(0.);
        // Low-level broadband noise stands in for a quiet breath.
        let mut seed = 1_u32;
        for x in &mut ch[30 * HOP..38 * HOP] {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            *x = (seed as i32 as f32 / i32::MAX as f32) * 0.0001;
        }
    }
    let p = inspect(&voice, &bed);
    // 51 hops in the bridged phrase, but fewer than 50 active paired hops.
    assert_eq!(p.phrases, [[9 * HOP, 60 * HOP]]);
    assert_no_balance(&p);
}

#[test]
fn asymmetric_stereo_compensation_and_summed_sample_headroom() {
    for (v, b) in [(0.036, 0.046), (0.36, 0.46)] {
        for side in [0, 1] {
            let channels = |peak| if side == 0 { [peak, peak * 0.25] } else { [peak * 0.25, peak] };
            let bed = stereo(SR, channels(b));
            let check = |gain| {
                let voice = stereo(SR, channels(v * gain));
                let p = inspect(&voice, &bed);
                assert!(p.rides.is_empty());
                let amp = |db: f64| 10f64.powf(db / 20.);
                let (vg, bg) = (amp(p.vocal_db), amp(p.instrumental_db));
                // Reconstruct every output sample using the two faders alone.
                let peak = voice
                    .0
                    .iter()
                    .flatten()
                    .zip(bed.0.iter().flatten())
                    .map(|(&x, &y)| (f64::from(x) * vg + f64::from(y) * bg).abs())
                    .fold(0., f64::max);
                assert!(peak <= amp(-1.));
                if b > 0.4 {
                    assert!(p.instrumental_db < 0. && peak >= amp(-1.02));
                } else {
                    assert_eq!(p.instrumental_db, 0.);
                }
                p.vocal_db - p.instrumental_db
            };
            let trim = check(1.);
            let raised = check(10f64.powf(6. / 20.));
            // Allow one 0.01 dB reporting increment per plan.
            assert!((trim - 20. * (b / v).log10()).abs() <= 0.01);
            assert!((trim - raised - 6.).abs() <= 0.02);
        }
    }
}

#[test]
fn silent_or_brief_backing_leaves_the_balance_alone() {
    let voice = stereo(SR, [0.1, 0.025]);
    let silence = Audio::zeros(SR);
    assert_no_balance(&inspect(&silence, &voice));
    assert_no_balance(&inspect(&voice, &silence));
    let bed = stereo(SR / 4, [0.06, 0.015]);
    let p = inspect(&voice, &bed);
    assert_eq!(p.phrases, [[0, SR]]);
    assert_no_balance(&p);

    // An unmatched hot tail still requires a shared trim, never a relative move.
    let mut tail = voice.clone();
    tail.0[1][SR - 1] = -0.98;
    let p = inspect(&tail, &bed);
    assert_eq!(p.vocal_db, p.instrumental_db);
    assert!(p.vocal_db < 0. && p.rides.is_empty());
    assert!(p.reasons.iter().any(|s| s.contains("Insufficient sustained overlap")));
    assert!(p.reasons.iter().any(|s| s.contains("headroom")));
    assert!(0.98 * 10f64.powf(p.vocal_db / 20.) <= 10f64.powf(-1. / 20.));
}

#[test]
fn gradual_trim_preserves_neutral_and_full_gain_on_both_sides() {
    for level in [0.08, 0.6] {
        let voice = stereo(SR, [level; 2]);
        for sign in [-1., 1.] {
            for (gap, expected) in [
                (0.99, 0.),
                (1., 0.),
                (1.01, 0.03),
                (1.25, 0.75),
                (1.49, 1.47),
                (1.5, 1.5),
                (1.51, 1.51),
                (2., 2.),
                (2.01, 2.01),
                (7., 6.),
            ] {
                let backing = level * 10f64.powf(sign * gap / 20.);
                if backing >= 1. {
                    continue;
                }
                let p = inspect(&voice, &stereo(SR, [backing; 2]));
                let trim = p.vocal_db - p.instrumental_db;
                assert!((trim - sign * expected).abs() < 0.001, "{sign} {gap} {trim}");
                let peak = level * 10f64.powf(trim / 20.) + backing;
                assert_eq!(p.instrumental_db < 0., peak > 10f64.powf(-1. / 20.));
                assert!(peak * 10f64.powf(p.instrumental_db / 20.) <= 10f64.powf(-1. / 20.));
                assert!(p.rides.is_empty());
                if gap > 1. && gap < 1.5 {
                    assert!(p.reasons.iter().any(|r| r.contains("three times the excess")));
                }
            }
        }
    }
}
