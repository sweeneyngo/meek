use meek_core::{
    dsp::{Audio, SR},
    prepare::{MixPlan, Source, ambience, review_with_inserts},
};
use std::f64::consts::TAU;

fn source(x: &Audio) -> Source {
    Source {
        rate: SR,
        frames: x.len(),
        channels: 2,
    }
}

fn tone(seconds: usize) -> Audio {
    let mut x = Audio::zeros(seconds * SR);
    for i in 0..x.len() {
        let s = (0.04 * (TAU * 1000. * i as f64 / SR as f64).sin()) as f32;
        x.0[0][i] = s;
        x.0[1][i] = s;
    }
    x
}

fn warnings(p: &MixPlan) -> Vec<&str> {
    p.reasons
        .iter()
        .map(String::as_str)
        .filter(|s| s.contains("cancels in mono"))
        .collect()
}

#[test]
fn first_cancelled_phrase_has_one_timed_warning_and_no_changed_decisions() {
    let bed = tone(6);
    let mut centered = bed.clone();
    for ch in &mut centered.0 {
        for second in ch.chunks_exact_mut(SR) {
            second[7 * SR / 10..].fill(0.);
        }
    }
    let mut opposed = centered.clone();
    for sample in &mut opposed.0[1][SR..] {
        *sample = -*sample;
    }
    let inspect = |x: &Audio| review_with_inserts(x, &bed, source(x), source(&bed), false, true).unwrap();
    let reference = inspect(&centered);
    let mut actual = inspect(&opposed);
    assert_eq!(actual.plan.phrases.len(), 6);
    let [start, end] = actual.plan.phrases[1];
    assert!(start < end && end <= opposed.len());
    assert_eq!(actual.plan.mono_cancellation, Some([start, end]));
    let marked = serde_json::to_value(&actual.plan).unwrap();
    assert_eq!(marked["mono_cancellation"], serde_json::json!([start, end]));
    let clean = serde_json::to_value(&reference.plan).unwrap();
    assert!(clean.get("mono_cancellation").is_none());
    assert_eq!(serde_json::from_value::<MixPlan>(clean).unwrap(), reference.plan);
    let time = format!("{:.3}-{:.3} s", start as f64 / SR as f64, end as f64 / SR as f64);
    let cues = warnings(&actual.plan);
    assert_eq!(cues.len(), 1);
    assert!(cues[0].starts_with(&time) && cues[0].contains("polarity"));
    assert!(actual.foundation.is_some());
    assert_eq!(actual.foundation, reference.foundation);
    let before = ambience(&centered, &bed, &reference.plan, &reference.observations, 250.);
    let after = ambience(&opposed, &bed, &actual.plan, &actual.observations, 250.);
    assert!(before.echo_db.is_some());
    assert_eq!(after, before);
    actual.plan.mono_cancellation = Some([start, end - 1]);
    assert!(actual.plan.validate().is_err());
    actual.plan.mono_cancellation = None;
    actual.plan.reasons.retain(|s| !s.contains("cancels in mono"));
    assert_eq!(actual.plan, reference.plan);
}

#[test]
fn only_near_total_cancellation_of_an_active_stereo_phrase_warns() {
    let centered = tone(1);
    let silent = Audio::zeros(SR);
    let count = |x: &Audio, channels, neutral| {
        let vocal = Source { channels, ..source(x) };
        let result = review_with_inserts(x, &silent, vocal, source(&silent), neutral, false).unwrap();
        assert_eq!(result.plan.mono_cancellation.is_some(), !warnings(&result.plan).is_empty());
        warnings(&result.plan).len()
    };
    // The dry check needs no backing activity. Scaling just one channel
    // distinguishes near-total loss from negative correlation alone.
    for (gain, expected) in [(-1., 1), (-0.999, 1), (-0.99, 0), (0., 0), (0.1, 0), (1., 0)] {
        let mut x = centered.clone();
        for s in &mut x.0[1] {
            *s *= gain;
        }
        assert_eq!(count(&x, 2, false), expected, "right gain {gain}");
    }
    let mut wide = centered.clone();
    wide.0[1].rotate_left(8); // 60 degrees at 1 kHz
    assert_eq!(count(&wide, 2, false), 0);
    assert_eq!(count(&silent, 2, false), 0);
    assert_eq!(count(&centered, 1, false), 0);
    let mut brief = centered.clone();
    for s in &mut brief.0[1][SR / 2..SR / 2 + SR / 20] {
        *s = -*s;
    }
    assert_eq!(count(&brief, 2, false), 0);

    let mut short = centered.clone();
    for s in &mut short.0[1] {
        *s = -*s;
    }
    assert_eq!(count(&short, 2, true), 0);
    for ch in &mut short.0 {
        ch[SR / 10..].fill(0.);
    }
    assert_eq!(count(&short, 2, false), 0);
}

#[test]
fn quiet_centered_sound_in_a_bridged_gap_does_not_hide_cancellation() {
    let mut vocal = tone(1);
    let bed = Audio::zeros(SR);
    for i in 0..SR {
        let ms = i * 1000 / SR;
        if (460..540).contains(&ms) {
            vocal.0[0][i] *= if (490..510).contains(&ms) { 0.02 } else { 0. };
            vocal.0[1][i] = vocal.0[0][i];
        } else {
            vocal.0[1][i] = -vocal.0[0][i];
        }
    }
    let result = review_with_inserts(&vocal, &bed, source(&vocal), source(&bed), false, false).unwrap();
    assert_eq!(result.plan.phrases.len(), 1);
    assert_eq!(warnings(&result.plan).len(), 1);
}
