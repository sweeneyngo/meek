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

// Without a trustworthy balance the faders stay at unity. A matched voice
// only steps back to where finished records keep it.
fn unchanged(p: &MixPlan) {
    let matched = p.reasons.iter().any(|r| r.contains("under a matched balance"));
    assert_eq!((p.vocal_db, p.instrumental_db), (if matched { -1.5 } else { 0. }, 0.));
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
    assert_eq!((p.vocal_db, p.instrumental_db), (-1.5, 0.));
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
    assert_eq!((adjusted.vocal_db, adjusted.instrumental_db), (4.52, 0.));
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

#[test]
fn clean_performances_allow_global_balance_but_no_local_or_native_changes() {
    use meek_core::prepare::review_with_inserts;
    use std::f64::consts::TAU;

    fn synth(mut sample: impl FnMut(f64) -> f64) -> Audio {
        let mut x = Audio::zeros(4 * SR);
        for i in 0..x.len() {
            let y = sample(i as f64 / SR as f64) as f32;
            x.0[0][i] = y;
            x.0[1][i] = y;
        }
        x
    }
    // A louder, spectrally separate backing leaves room for a global adjustment.
    let bed = synth(|t| 0.15 * (TAU * 1000. * t).sin());
    let vowel = |t: f64| 0.075 * (TAU * 200. * t).sin();
    let mut seed = 147_u32;
    let ending = synth(|t| {
        if t < 3.1 {
            vowel(t)
        } else if t < 3.25 {
            3. * vowel(t)
        } else if t < 3.3 {
            vowel(t) // Only 50 ms of context after an emphatic last syllable.
        } else if t < 3.6 {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            0.0003 * (f64::from(seed) / f64::from(u32::MAX) - 0.5)
        } else {
            0.
        }
    });
    for (name, voice) in [
        ("bright", synth(|t| 0.3 * vowel(t) + 0.075 * (TAU * 3200. * t).sin())),
        ("swell", synth(|t| vowel(t) * (1. - 0.5 * (TAU * t / 4.).cos()))),
        ("glide", synth(|t| 0.075 * (TAU * (180. * t + 65. * t * t)).sin())),
        ("ending", ending),
        ("silence", Audio::zeros(4 * SR)),
    ] {
        let src = Source {
            rate: SR,
            channels: 2,
            frames: voice.len(),
        };
        let review = |neutral| review_with_inserts(&voice, &bed, src.clone(), src.clone(), neutral, true).unwrap();
        let bypass = review(true);
        unchanged(&bypass.plan);
        assert!(bypass.plan.neutral && bypass.foundation.is_none() && bypass.observations.is_empty());
        let report = review(false);
        let p = &report.plan;
        // Every frame is intentional. Count the full support of any ride, including ramps.
        let changed: usize = p.rides.iter().map(|r| r.end - r.start).sum();
        eprintln!("{name}: fader {:+.2} dB, {changed} locally changed frames", p.vocal_db);
        assert_eq!(changed, 0, "{name}");
        if name == "silence" {
            unchanged(p);
            assert!(p.phrases.is_empty() && report.foundation.is_none());
            continue;
        }
        assert!(p.vocal_db > 1. && p.vocal_db <= 6., "{name}");
        assert!(p.instrumental_db == 0. || p.vocal_db == 6., "{name}");
        let fx = report.foundation.unwrap();
        assert_eq!(
            (fx.eq_gain_db, fx.leveling_threshold_db, fx.deess_threshold_db),
            (None, None, None),
            "{name}"
        );
        assert_eq!(fx.sibilant_events, 0);
        if name == "bright" {
            assert!(report.observations.iter().any(|n| n.kind == "sustained_brightness"));
        } else if name == "ending" {
            assert_eq!(p.phrases.len(), 1);
            assert!(p.phrases[0][1].abs_diff(330 * HOP) <= 2 * HOP);
            assert!(report.observations.iter().all(|n| n.kind != "short_peak"));
        }
    }
}
