use meek_core::{
    dsp::{Audio, SR},
    prepare::{Foundation, Source, review_with_inserts},
};
use std::f64::consts::TAU;

#[derive(Clone, Copy)]
enum Scene {
    QuietEntry,
    SharedAccent,
    IndependentLift,
    StrongConsonant,
}

// Repeat the same second six times. Only the marked intervals switch to 7 kHz.
fn inspect(scene: Scene, bursts: bool) -> Foundation {
    let src = Source {
        rate: SR,
        frames: 6 * SR,
        channels: 2,
    };
    let mut voice = Audio::zeros(src.frames);
    let mut bed = Audio::zeros(src.frames);
    for i in 0..src.frames {
        let ms = (i % SR) * 1000 / SR;
        let phase = TAU * i as f64 / SR as f64;
        let (event, body, high) = match scene {
            Scene::QuietEntry => (
                (400..460).contains(&ms) || (750..810).contains(&ms),
                if ms < 250 { 0.04 } else { 0.08 },
                0.23,
            ),
            Scene::SharedAccent => ((400..560).contains(&ms), 0.08, 0.23),
            Scene::StrongConsonant => ((700..760).contains(&ms), if (50..450).contains(&ms) { 0.2 } else { 0.08 }, 0.27),
            Scene::IndependentLift => ((700..860).contains(&ms), if (50..450).contains(&ms) { 0.2 } else { 0.08 }, 0.08),
        };
        let backing = if matches!(scene, Scene::SharedAccent) && event {
            0.32
        } else {
            0.08
        };
        let (gain, hz) = if bursts && event { (high, 7000.) } else { (body, 1000.) };
        for ch in &mut voice.0 {
            ch[i] = (gain * (hz * phase).sin()) as f32;
        }
        for ch in &mut bed.0 {
            ch[i] = (backing * (800. * phase).sin()) as f32;
        }
    }
    let report = review_with_inserts(&voice, &bed, src.clone(), src, false, true).unwrap();
    assert!(report.plan.rides.is_empty());
    report.foundation.unwrap()
}

fn only_deess(scene: Scene, events: usize) {
    let f = inspect(scene, true);
    let r = f.response.unwrap();
    assert_eq!((f.sibilant_events, r.deess_spans.len()), (events, events));
    assert_eq!(f.deess_threshold_db, Some(-20.));
    assert_eq!((r.peak_windows, r.active_windows), (0, 6));
    assert_eq!((f.leveling_threshold_db, r.leveling_ratio), (None, None));
    assert!(r.estimated_crest_reduction_db.is_none());
}

#[test]
fn short_consonants_do_not_supply_the_only_leveling_peaks() {
    // The quiet first quarter creates 6 dB of range even without sibilants.
    // Only the two 60 ms bursts could make the 90th percentile exceed the median.
    let control = inspect(Scene::QuietEntry, false);
    assert_eq!(control.active_range_db, 6.02);
    assert_eq!(control.response.unwrap().peak_windows, 0);
    only_deess(Scene::QuietEntry, 12);
}

#[test]
fn shared_consonant_accents_do_not_justify_a_second_compressor() {
    // A simultaneous backing accent prevents a pre-FX ride on this longer burst.
    only_deess(Scene::SharedAccent, 6);
}

#[test]
fn independent_body_peaks_still_support_leveling_in_the_same_second() {
    let control = inspect(Scene::IndependentLift, false);
    let both = inspect(Scene::IndependentLift, true);
    assert_eq!(control.deess_threshold_db, None);
    assert_eq!(both.deess_threshold_db, Some(-29.));
    assert_eq!(control.leveling_threshold_db, Some(-18.));
    assert_eq!(both.leveling_threshold_db, control.leveling_threshold_db);
    let r = both.response.unwrap();
    assert_eq!(r.deess_spans.len(), 6);
    assert_eq!((r.peak_windows, r.active_windows), (6, 6));
    assert_eq!(r.leveling_ratio, control.response.unwrap().leveling_ratio);
    assert_eq!(r.leveling_ratio, Some(1.8));
}

#[test]
fn a_louder_selected_consonant_cannot_replace_the_body_in_a_release_check() {
    let r = inspect(Scene::StrongConsonant, true).response.unwrap();
    assert_eq!(r.deess_spans.len(), 6);
    let cue = r.leveling_check.unwrap();
    assert_eq!(cue.peak, [410 * SR / 1000, 450 * SR / 1000]);
    assert_eq!(cue.recovery, [450 * SR / 1000, 490 * SR / 1000]);
}
