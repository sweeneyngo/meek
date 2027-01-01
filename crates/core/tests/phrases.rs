//! Loud and soft phrases on the clip.
use meek_core::{
    dsp::{Audio, SR},
    prepare::{
        MixPlan, Source,
        phrases::{Level, points},
        review_with_inserts,
        watch::planned,
    },
};

/// Sung phrases of 2.5 s with a pause after each, over a steady backing. One level in dB per phrase.
fn song(levels: &[f64]) -> [Audio; 2] {
    let mut seed = 7_u32;
    let n = levels.len() * 3 * SR;
    let (mut voice, mut bed) = (vec![0_f32; n], vec![0_f32; n]);
    for i in 0..n {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        bed[i] = 0.02 * ((seed >> 16) as f32 / 32768. - 1.);
        let (phrase, t) = (i / (3 * SR), (i % (3 * SR)) as f32 / SR as f32);
        if t < 2.5 {
            let tone = |f: f32| (std::f32::consts::TAU * f * t).sin();
            voice[i] = 10_f32.powf(levels[phrase] as f32 / 20.) * 0.05 * (tone(300.) + 0.6 * tone(900.) + 0.4 * tone(2100.));
        }
    }
    [Audio([voice.clone(), voice]), Audio([bed.clone(), bed])]
}

fn plan([v, b]: &[Audio; 2], neutral: bool) -> MixPlan {
    let source = |x: &Audio| Source {
        rate: SR,
        frames: x.len(),
        channels: 2,
    };
    review_with_inserts(v, b, source(v), source(b), neutral, false).unwrap().plan
}

fn loudness(x: &Audio, phrase: usize) -> f64 {
    let at = 3 * SR * phrase + SR / 2;
    let sum: f64 = x.0[0][at..at + 3 * SR / 2].iter().map(|&s| f64::from(s).powi(2)).sum();
    10. * (sum / (1.5 * SR as f64)).log10()
}

const UNEVEN: [f64; 16] = [0., 0., 3., 0., -3., 0., 0., 3., 0., 0., -3., 0., 0., 3., 0., 0.];

#[test]
fn loud_phrases_come_down_and_soft_ones_up_by_the_engineers_share() {
    let audio = song(&UNEVEN);
    let p = plan(&audio, false);
    assert!(p.rides.is_empty(), "{:?}", p.rides);
    let gains: Vec<_> = p.phrase_levels.iter().map(|l| l.gain_db).collect();
    let expected: Vec<_> = UNEVEN.iter().map(|x| (x * -3.).round() / 10.).collect();
    assert_eq!(gains.len(), 16, "{gains:?}");
    for (found, wanted) in gains.iter().zip(&expected) {
        assert!((found - wanted).abs() <= 0.1001, "{gains:?}");
    }
    // The predicted voice carries the same moves, apart from the fader.
    let mix = planned(&audio[0], &audio[1], &p, None);
    let moved = |phrase| loudness(&mix[0], phrase) - loudness(&audio[0], phrase) - p.vocal_db;
    for (i, gain) in gains.iter().enumerate() {
        assert!((moved(i) - gain).abs() < 0.02, "phrase {i}: {} {gain}", moved(i));
    }
    // A saved plan reads back the same, and a changed one is refused.
    let mut saved = serde_json::to_value(&p).unwrap();
    assert_eq!(serde_json::from_value::<MixPlan>(saved.clone()).unwrap(), p);
    assert_eq!(saved["actions"][0]["id"], "vocal.phrase_levels");
    saved["phrase_levels"][0]["gain_db"] = serde_json::json!(4.1);
    assert!(serde_json::from_value::<MixPlan>(saved).unwrap().validate().is_err());
}

#[test]
fn an_even_voice_a_short_clip_and_a_neutral_plan_stay_put() {
    for (levels, neutral) in [(&[0.; 16][..], false), (&UNEVEN[..8], false), (&UNEVEN[..], true)] {
        let p = plan(&song(levels), neutral);
        assert!(p.phrase_levels.is_empty(), "{:?}", p.phrase_levels);
        assert!(serde_json::to_value(&p).unwrap().get("phrase_levels").is_none());
    }
}

#[test]
fn a_long_stretch_splits_at_a_dip_and_never_inside_a_held_note() {
    let mut audio = song(&UNEVEN);
    // Fill every pause, so the whole song is one unbroken note with steps in level.
    for side in &mut audio[0].0 {
        for (i, s) in side.iter_mut().enumerate() {
            let t = i as f32 / SR as f32;
            let level = 10_f32.powf(UNEVEN[i / (3 * SR)] as f32 / 20.);
            *s = 0.05 * level * (std::f32::consts::TAU * 300. * t).sin();
        }
    }
    assert!(plan(&audio, false).phrase_levels.is_empty());
    // A 100 ms dip after every third second is too short for a pause, but enough to split at.
    for side in &mut audio[0].0 {
        for (i, s) in side.iter_mut().enumerate() {
            if i % (3 * SR) >= 29 * SR / 10 {
                *s *= 0.1;
            }
        }
    }
    let p = plan(&audio, false);
    assert!(p.phrase_levels.len() >= 8, "{:?}", p.phrase_levels);
    for l in &p.phrase_levels[1..] {
        let at = l.start % (3 * SR);
        assert!(at >= 29 * SR / 10 - 960 || at <= 960, "{l:?}");
    }
}

#[test]
fn a_level_holds_through_its_phrase_and_moves_in_the_pause() {
    let level = |start, end, gain_db| Level { start, end, gain_db };
    assert!(points(&[]).is_empty());
    let found = points(&[
        level(48_000, 96_000, -2.),
        level(144_000, 240_000, 1.),
        level(240_000, 300_000, 0.),
        level(304_800, 400_000, 3.),
    ]);
    // A long pause takes 300 ms. No pause takes 100 ms, around the quietest moment.
    let expected = [
        (0, -2.),
        (112_800, -2.),
        (127_200, 1.),
        (237_600, 1.),
        (242_400, 0.),
        (300_000, 0.),
        (304_800, 3.),
    ];
    assert_eq!(found, expected);
}
