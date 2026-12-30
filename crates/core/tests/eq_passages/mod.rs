use meek_core::{
    dsp::{Audio, HOP, SR},
    prepare::{Review, Source, review_with_inserts},
};
use std::f64::consts::TAU;

#[derive(Clone, Copy, PartialEq)]
enum Scene {
    Busy,
    Clear,
    ThinVowel,
    Solo,
    Rest,
}
use Scene::*;

// Six seconds at 48 kHz. The two backing choices have equal RMS over each
// 50 ms period. Only the busy one has a component in the vocal's low mids.
fn inspect(scene: impl Fn(usize) -> Scene, responsive: bool) -> Review {
    inspect_scaled(scene, responsive, 1., 1.)
}

fn inspect_scaled(scene: impl Fn(usize) -> Scene, responsive: bool, common: f64, busy_bed: f64) -> Review {
    let src = Source {
        rate: SR,
        frames: 6 * SR,
        channels: 2,
    };
    let mut vocal = Audio::zeros(src.frames);
    let mut bed = Audio::zeros(src.frames);
    for i in 0..src.frames {
        let passage = scene(i);
        let sine = |hz: f64| (TAU * hz * i as f64 / SR as f64).sin();
        let v = match passage {
            Rest => 0.,
            ThinVowel => 0.08 * sine(1200.),
            _ => 0.08 * sine(350.) + 0.01 * (sine(200.) + sine(600.) + sine(2000.)),
        };
        let b = match passage {
            Busy | Rest => busy_bed * (0.064 * sine(380.) + 0.048 * sine(1000.)),
            Clear | ThinVowel => 0.08 * sine(1000.),
            Solo => 0.,
        };
        for ch in &mut vocal.0 {
            ch[i] = (common * v) as f32;
        }
        for ch in &mut bed.0 {
            ch[i] = (common * b) as f32;
        }
    }
    review_with_inserts(&vocal, &bed, src.clone(), src, false, responsive).unwrap()
}

fn inside([a, z]: [usize; 2], start: usize, end: usize) {
    // Centered 2048-sample Hann frames may straddle a transition by a few hops.
    assert!(a + SR / 2 <= z && z <= 6 * SR);
    assert!(a + 3 * HOP >= start && z <= end + 3 * HOP, "{a}..{z} outside {start}..{end}");
}

#[test]
fn a_static_low_mid_cut_has_busy_and_clear_auditions_without_gain_automation() {
    for busy_first in [true, false] {
        let split = if busy_first { 4 * SR } else { 2 * SR };
        let scene = |i| if (i < split) == busy_first { Busy } else { Clear };
        let fixed = inspect(scene, false);
        let responsive = inspect(scene, true);
        assert_eq!(fixed.plan, responsive.plan);
        assert!(fixed.plan.rides.is_empty());
        assert_eq!((fixed.plan.vocal_db, fixed.plan.instrumental_db), (-1.5, 0.));
        for (report, gain) in [(fixed, -1.), (responsive, -1.5)] {
            let f = report.foundation.unwrap();
            assert!(serde_json::to_value(&f).unwrap().get("eq_control_candidate").is_none());
            assert_eq!(f.eq_gain_db, Some(gain));
            assert_eq!((f.leveling_threshold_db, f.deess_threshold_db), (None, None));
            let cue = f.eq_audition.unwrap();
            let (early, late) = if busy_first {
                (cue.overlap, cue.control.unwrap())
            } else {
                (cue.control.unwrap(), cue.overlap)
            };
            inside(early, 0, split);
            inside(late, split, 6 * SR);
            assert!(early[1] <= late[0]);
        }
    }
}

#[test]
fn a_quiet_backing_under_a_strong_vowel_does_not_justify_a_static_cut() {
    // Four clear seconds anchor the faders. Attenuating just the first two
    // backing seconds by 40 dB leaves their low-mid fraction unchanged.
    let scene = |i| if i < 2 * SR { Busy } else { Clear };
    for responsive in [false, true] {
        let quiet = inspect_scaled(scene, responsive, 1., 0.01);
        assert_eq!((quiet.plan.vocal_db, quiet.plan.instrumental_db), (-1.5, 0.));
        let f = quiet.foundation.unwrap();
        assert!(f.paired_frames >= 590);
        assert!(f.low_mid_overlap_percent < 1.);
        assert!(f.eq_gain_db.is_none() && f.eq_audition.is_none());

        // Equal attenuation of both sources preserves the overlap.
        for common in [1., 0.1] {
            let matched = inspect_scaled(scene, responsive, common, 1.).foundation.unwrap();
            assert_eq!(matched.paired_frames, f.paired_frames);
            assert!((32.0..35.0).contains(&matched.low_mid_overlap_percent));
            assert_eq!(matched.eq_gain_db, Some(-1.));
            let cue = matched.eq_audition.unwrap();
            inside(cue.overlap, 0, 2 * SR);
            inside(cue.control.unwrap(), 2 * SR, 6 * SR);
        }
    }
}

#[test]
fn no_control_without_active_backing_and_a_low_mid_vowel() {
    for tail in [Solo, ThinVowel, Busy] {
        let f = inspect(|i| if i < 4 * SR { Busy } else { tail }, true).foundation.unwrap();
        let cue = f.eq_audition.unwrap();
        inside(cue.overlap, 0, if tail == Busy { 6 * SR } else { 4 * SR });
        assert_eq!(cue.control, None);
    }
}

#[test]
fn scattered_overlap_cannot_supply_a_sustained_example_or_create_a_new_cut() {
    // 300 ms on / 200 ms off passes the aggregate EQ threshold but supplies
    // no continuous 500 ms example, even when only the backing goes silent.
    for gap in [Clear, Solo, Rest] {
        let f = inspect(|i| if i % (SR / 2) < 3 * SR / 10 { Busy } else { gap }, true)
            .foundation
            .unwrap();
        assert!(f.eq_gain_db.is_some());
        assert!(f.eq_audition.is_none());
        assert!(f.eq_control_candidate.is_none());
    }
    // A 600 ms example in six seconds is long enough to hear but below 15%.
    for busy_frames in [0, 3 * SR / 5] {
        let f = inspect(|i| if i < busy_frames { Busy } else { Clear }, false).foundation.unwrap();
        assert!(f.eq_gain_db.is_none() && f.eq_audition.is_none());
        assert!(f.eq_control_candidate.is_none());
    }
}

#[test]
fn scattered_overlap_can_leave_a_dry_control_for_a_later_wet_comparison() {
    let scene = |i| if i < 3 * SR && i % (SR / 2) < 3 * SR / 10 { Busy } else { Clear };
    for responsive in [false, true] {
        let f = inspect(scene, responsive).foundation.unwrap();
        let json = serde_json::to_value(&f).unwrap();
        assert!(f.eq_gain_db.is_some());
        assert!(json.get("eq_audition").is_none());
        let control = f.eq_control_candidate.unwrap();
        assert_eq!(json["eq_control_candidate"], serde_json::json!(control));
        inside(control, 3 * SR, 6 * SR);
        assert_eq!(control[1] - control[0], 2 * SR);
    }
}
