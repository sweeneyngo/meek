use super::{Audio, MixPlan, SR, Source, plan};
use meek_core::{dsp::HOP, prepare::Ride};

// Each interval is [start, end) in 10 ms hops. Fixed levels make the expected
// gain independent of pitch analysis and any session, file or device state.
fn passage(hops: usize, level: f64, changes: &[(usize, usize, f32)]) -> Audio {
    let mut audio = Audio::zeros(hops * HOP);
    for ch in &mut audio.0 {
        for (i, sample) in ch.iter_mut().enumerate() {
            *sample = (level * (std::f64::consts::TAU * 250. * i as f64 / SR as f64).sin()) as f32;
        }
        for &(a, z, gain) in changes {
            for sample in &mut ch[a * HOP..z * HOP] {
                *sample *= gain;
            }
        }
    }
    audio
}

fn twice(vocal: &Audio, bed: &Audio, neutral: bool) -> MixPlan {
    let source = |a: &Audio| Source {
        rate: SR,
        channels: 2,
        frames: a.len(),
    };
    let run = || plan(vocal, bed, source(vocal), source(bed), neutral).unwrap();
    let p = run();
    assert_eq!(p, run());
    p.validate().unwrap();
    p
}

fn unchanged(p: &MixPlan) {
    assert_eq!((p.vocal_db, p.instrumental_db), (0., 0.));
    assert!(p.rides.is_empty(), "{:?}", p.rides);
}

#[test]
fn repeated_chorus_lifts_leave_the_following_good_passage_intact() {
    let bed = passage(600, 0.08, &[]);
    let vocal = passage(600, 0.08, &[(80, 160, 3.), (300, 380, 3.)]);
    let p = twice(&vocal, &bed, false);
    unchanged(&p);
    assert_eq!(p.phrases, [[0, 600 * HOP]]);
}

#[test]
fn matched_short_accents_are_not_isolated_vocal_faults() {
    let accents = [(60, 80, 3.), (160, 180, 3.), (260, 280, 3.)];
    let vocal = passage(320, 0.08, &accents);
    let bed = passage(320, 0.075, &accents);
    let shared = twice(&vocal, &bed, false);
    unchanged(&shared);
    assert_eq!(shared.reasons.iter().filter(|s| s.contains("relative to the backing")).count(), 3);

    let quiet = passage(320, 0.075, &[(60, 80, 0.), (160, 180, 0.), (260, 280, 0.)]);
    let uncertain = twice(&vocal, &quiet, false);
    unchanged(&uncertain);
    assert!(uncertain.reasons.iter().any(|s| s.contains("Too little paired audio")));

    // A genuine outlier between two shared accents must still be corrected.
    let missing_middle = passage(320, 0.075, &[accents[0], accents[2]]);
    let p = twice(&vocal, &missing_middle, false);
    assert_eq!(
        p.rides,
        [Ride {
            start: 160 * HOP,
            end: 181 * HOP,
            gain_db: -3.
        }]
    );
}

#[test]
fn one_jump_is_local_and_independent_of_the_backing_fader() {
    let clean = passage(300, 0.08, &[]);
    let vocal = passage(300, 0.08, &[(120, 140, 3.)]);
    let louder_bed = passage(300, 0.16, &[]);
    let baseline = twice(&clean, &clean, false);
    unchanged(&baseline);
    assert!(!baseline.neutral);
    let p = twice(&vocal, &clean, false);
    assert_eq!((p.vocal_db, p.instrumental_db), (0., 0.));
    assert_eq!(p.phrases, baseline.phrases);
    // The centered analysis window includes the hop at the falling edge.
    assert_eq!(
        p.rides,
        [Ride {
            start: 120 * HOP,
            end: 141 * HOP,
            gain_db: -3.
        }]
    );
    let adjusted = twice(&vocal, &louder_bed, false);
    assert_eq!((adjusted.vocal_db, adjusted.instrumental_db), (6., 0.));
    assert_eq!(adjusted.rides, p.rides);

    let bypass = twice(&vocal, &louder_bed, true);
    assert!(bypass.neutral && bypass.phrases.is_empty());
    unchanged(&bypass);
    let actions = serde_json::to_value(&bypass.actions).unwrap();
    let actions = actions.as_array().unwrap();
    assert_eq!(actions.len(), 2);
    assert!(actions.iter().all(|a| a["bypass"] == true && a["reason"] == "neutral"));
}

#[test]
fn rest_protects_the_last_and_first_syllables() {
    let bed = passage(300, 0.08, &[]);
    let vocal = passage(300, 0.08, &[(108, 120, 3.), (120, 180, 0.), (180, 192, 3.)]);
    let p = twice(&vocal, &bed, false);
    assert_eq!(p.phrases, [[0, 122 * HOP], [179 * HOP, 300 * HOP]]);
    unchanged(&p);
    let silent = twice(&Audio::zeros(300 * HOP), &bed, false);
    unchanged(&silent);
    assert!(silent.phrases.is_empty());
}

#[test]
fn weak_or_conflicting_levels_never_enable_native_processing() {
    use meek_core::prepare::review_with_inserts;
    let voice = passage(300, 0.08, &[]);
    // Silence, extreme mismatch and three equally long incompatible balances.
    for (bed, why) in [
        (Audio::zeros(300 * HOP), "Insufficient sustained overlap"),
        (passage(300, 0.005, &[]), "Inconsistent or extreme"),
        (passage(300, 0.08, &[(0, 100, 0.25), (200, 300, 4.)]), "Inconsistent or extreme"),
    ] {
        let reference = twice(&voice, &bed, false);
        unchanged(&reference);
        assert!(reference.reasons.iter().any(|s| s.contains(why)));
        for responsive in [false, true] {
            let src = Source {
                rate: SR,
                frames: voice.len(),
                channels: 2,
            };
            let report = review_with_inserts(&voice, &bed, src.clone(), src, false, responsive).unwrap();
            assert_eq!(report.plan, reference);
            assert!(report.sections.is_empty() && report.foundation.is_none());
            assert!(
                report
                    .plan
                    .actions
                    .iter()
                    .all(|a| serde_json::to_value(a).unwrap()["reason"] == "unity")
            );
        }
    }
}

#[test]
fn backing_level_cannot_move_quiet_vowel_or_bridge_a_long_rest() {
    let mut voice = passage(300, 0.08, &[(0, 30, 0.), (90, 175, 0.), (175, 245, 0.1), (245, 300, 0.)]);
    // Single 40 ms consonant proxy and a quiet noise-only breath in the rest.
    for ch in &mut voice.0 {
        let mut seed = 318_u32;
        for i in [115..119, 137..163] {
            let amp = if i.start == 115 { 0.03 } else { 0.0001 };
            for sample in &mut ch[i.start * HOP..i.end * HOP] {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                *sample = amp * (seed as f32 / u32::MAX as f32 - 0.5);
            }
        }
    }
    let reference = twice(&voice, &passage(300, 0.04, &[]), false);
    assert_eq!(reference.phrases.len(), 2);
    assert!(reference.reasons.iter().any(|s| s.contains("Estimated activity")));
    for (&[a, z], (start, end)) in reference.phrases.iter().zip([(30, 90), (175, 245)]) {
        eprintln!(
            "onset error {} frames, end error {} frames",
            a.abs_diff(start * HOP),
            z.abs_diff(end * HOP)
        );
        assert!(a.abs_diff(start * HOP) <= 2 * HOP && z.abs_diff(end * HOP) <= 2 * HOP);
    }
    for gain in [0., 0.16] {
        let other = twice(&voice, &passage(300, gain, &[]), false);
        assert_eq!(other.phrases, reference.phrases);
    }
}
