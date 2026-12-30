use super::{Audio, MixPlan, SR, Source, plan};
use meek_core::dsp::HOP;

fn inspect(voice: &Audio, bed: &Audio) -> MixPlan {
    inspect_mode(voice, bed, false)
}

fn inspect_mode(voice: &Audio, bed: &Audio, neutral: bool) -> MixPlan {
    let source = |a: &Audio| Source {
        frames: a.len(),
        channels: 2,
        rate: SR,
    };
    plan(voice, bed, source(voice), source(bed), neutral).unwrap()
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
fn balance_sensitivity_reports_influence_without_moving_the_fader() {
    let voice = stereo(20 * SR, [0.06; 2]);
    let backing = |levels: [f64; 3]| {
        let mut bed = voice.clone();
        for ch in &mut bed.0 {
            for ((start, end), db) in [(0, 8), (8, 12), (12, 20)].into_iter().zip(levels) {
                let gain = 10f64.powf(db / 20.) as f32;
                for sample in &mut ch[start * SR..end * SR] {
                    *sample *= gain;
                }
            }
        }
        bed
    };
    let sensitive = |p: &MixPlan| p.reasons.iter().any(|s| s.contains("Balance sensitivity"));
    // The middle four seconds set the median. Omitting either outer eight
    // seconds moves it to the opposite end, exactly 1 dB away after rounding.
    for sign in [-1., 1.] {
        let bed = backing([2.002 * sign, 3. * sign, 3.998 * sign]);
        let p = inspect(&voice, &bed);
        assert_eq!((p.vocal_db, p.instrumental_db), (3. * sign - 1.5, 0.));
        assert!(p.rides.is_empty() && sensitive(&p));
        assert!(p.reasons.iter().any(|r| r.contains("Without 0-8 s")));
    }
    assert!(!sensitive(&inspect(&voice, &backing([2.01, 3., 3.99]))));
    let bed = backing([0., 2., 4.]);
    assert!(!sensitive(&inspect(&bed, &bed)));
    assert!(!sensitive(&inspect_mode(&voice, &bed, true)));
    // A wide gap stays sensitive too. The lead fader stops at +6 dB.
    let wide = inspect(&voice, &backing([7., 9., 11.]));
    assert_eq!((wide.vocal_db, wide.instrumental_db), (6., -1.5));
    assert!(sensitive(&wide));

    // Neither remaining side supplies eight paired seconds once the
    // opposite side is omitted. Silence must not count as evidence.
    let mut sparse = bed;
    for ch in &mut sparse.0 {
        ch[..5 * SR].fill(0.);
        ch[9 * SR..11 * SR].fill(0.);
        ch[15 * SR..].fill(0.);
    }
    let p = inspect(&voice, &sparse);
    assert_eq!(p.vocal_db, 0.5);
    assert!(!sensitive(&p));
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
    for (v, b) in [(0.036, 0.046), (0.4, 0.51)] {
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
            assert!((trim + 1.5 - 20. * (b / v).log10()).abs() <= 0.01);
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
fn wide_gaps_between_a_dry_lead_and_a_mastered_backing_are_corrected_in_full() {
    let amp = |db: f64| 10f64.powf(db / 20.);
    // A quiet dry export under a loud backing, and the reverse.
    for (lead, bed) in [(0.03, 0.8), (0.8, 0.03), (0.02, 0.2), (0.2, 0.02)] {
        for gap in [7., 13., 20., 23.9] {
            let (lead, bed) = if lead < bed {
                (bed / amp(gap), bed)
            } else {
                (lead, lead / amp(gap))
            };
            let sign = if lead < bed { 1. } else { -1. };
            let p = inspect(&stereo(SR, [lead; 2]), &stereo(SR, [bed; 2]));
            let relative = p.vocal_db - p.instrumental_db + 1.5;
            assert!((relative - sign * gap).abs() <= 0.011, "{lead} {bed} {gap} {relative}");
            assert!(p.vocal_db <= 6. && p.instrumental_db <= 0. && p.rides.is_empty());
            assert!(lead * amp(p.vocal_db) + bed * amp(p.instrumental_db) <= amp(-1.));
            p.validate().unwrap();
        }
    }
    // With room to spare, hold the lead at +6 dB and lower the backing instead.
    let p = inspect(&stereo(SR, [0.01; 2]), &stereo(SR, [0.04; 2]));
    assert_eq!((p.vocal_db, p.instrumental_db), (6., -4.54));
    // A gap this large more likely means a wrong or damaged file.
    for (lead, bed) in [(0.02, 0.4), (0.4, 0.02)] {
        let p = inspect(&stereo(SR, [lead; 2]), &stereo(SR, [bed; 2]));
        assert_eq!(p.vocal_db, p.instrumental_db);
        assert!(p.reasons.iter().any(|r| r.contains("extreme balance")));
    }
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
            ] {
                let backing = level * 10f64.powf(sign * gap / 20.);
                if backing >= 1. {
                    continue;
                }
                let p = inspect(&voice, &stereo(SR, [backing; 2]));
                let trim = p.vocal_db - p.instrumental_db;
                assert!((trim + 1.5 - sign * expected).abs() < 0.001, "{sign} {gap} {trim}");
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
