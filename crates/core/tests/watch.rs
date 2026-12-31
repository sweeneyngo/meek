use meek_core::{
    dsp::{Audio, SR},
    prepare::{
        MixPlan, Ride, Source, review_with_inserts, tone,
        watch::{LEAST_CLARITY, checks, clarity, make_room, passages, planned},
    },
};

fn both(side: Vec<f32>) -> Audio {
    Audio([side.clone(), side])
}

fn noise(seconds: usize, level: f32) -> Audio {
    let mut seed = 7_u32;
    let one = |_| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        level * ((seed >> 16) as f32 / 32768. - 1.)
    };
    both((0..seconds * SR).map(one).collect())
}

/// Syllables with a rest every few seconds.
fn voice(seconds: usize, level: impl Fn(f32) -> f32) -> Audio {
    let one = |i: usize| {
        let t = i as f32 / SR as f32;
        let tone = |f: f32| (std::f32::consts::TAU * f * t).sin();
        let beat = (0.5 + 0.5 * (std::f32::consts::TAU * 3.1 * t).sin()).powi(2);
        let on = if t % 4. < 3.4 { 1. } else { 0. };
        level(t) * on * beat * (tone(300.) + 0.6 * tone(900.) + 0.4 * tone(2100.) + 0.1 * tone(9000.))
    };
    both((0..seconds * SR).map(one).collect())
}

fn source(x: &Audio) -> Source {
    Source {
        rate: SR,
        frames: x.len(),
        channels: 2,
    }
}

#[test]
fn clarity_is_whole_alone_and_falls_as_the_backing_rises() {
    let v = voice(10, |_| 0.1);
    let read = |level| clarity(&v, &noise(10, level)).unwrap();
    assert!(read(0.) > 0.999);
    let falls = [0.01, 0.1, 1.].map(read);
    assert!(falls.is_sorted_by(|a, b| a > b), "{falls:?}");
    // Loudness alone does not change what gets through.
    let half = |x: &Audio| Audio(x.0.each_ref().map(|c| c.iter().map(|s| s / 2.).collect()));
    let (a, b) = (read(0.1), clarity(&half(&v), &half(&noise(10, 0.1))).unwrap());
    assert!((a - b).abs() < 1e-6);
    assert!(clarity(&voice(10, |t| if t < 3. { 0.1 } else { 0. }), &noise(10, 0.1)).is_none());
}

#[test]
fn only_the_buried_passage_is_named() {
    let bed = noise(90, 0.02);
    let find = |v: &Audio| {
        let review = review_with_inserts(v, &bed, source(v), source(&bed), false, true).unwrap();
        checks(v, &bed, &review, None, None)
    };
    let hard = |v: &Audio| find(v).into_iter().filter(|c| c.kind == "hard_to_hear").collect::<Vec<_>>();
    assert_eq!(hard(&voice(90, |_| 0.1)), []);
    // Too far down for AA to lift, as a missing take would be.
    let found = hard(&voice(90, |t| if (30. ..60.).contains(&t) { 0.004 } else { 0.1 }));
    assert_eq!(found.len(), 1);
    assert_eq!((found[0].start, found[0].end), (Some(30 * SR), Some(60 * SR)));
    assert!(found[0].value < LEAST_CLARITY);
}

#[test]
fn a_neutral_plan_has_nothing_to_check() {
    let (v, b) = (voice(10, |_| 0.1), noise(10, 0.1));
    let review = review_with_inserts(&v, &b, source(&v), source(&b), true, false).unwrap();
    assert_eq!(checks(&v, &b, &review, None, None), []);
}

#[test]
fn the_prediction_applies_faders_and_ride_ramps() {
    let (v, b) = (both(vec![0.1; 10 * SR]), both(vec![0.1; 12 * SR]));
    let mut plan: MixPlan = review_with_inserts(&v, &b, source(&v), source(&b), true, false).unwrap().plan;
    (plan.vocal_db, plan.instrumental_db) = (-6., -12.);
    plan.rides = vec![Ride {
        start: 2 * SR,
        end: 8 * SR,
        gain_db: 6.,
    }];
    let [voice, bed] = planned(&v, &b, &plan, None);
    let db = |x: f32| 20. * (x / 0.1).log10();
    for (second, want) in [(1, -6.), (5, 0.), (9, -6.)] {
        assert!((db(voice.0[0][second * SR]) - want).abs() < 0.01);
    }
    let ramp = voice.0[0][2 * SR + SR * 3 / 10];
    assert!(ramp > voice.0[0][SR] && ramp < voice.0[0][5 * SR]);
    assert!((db(bed.0[1][SR]) + 12.).abs() < 0.01);
    assert_eq!(passages(&[voice, bed]).len(), 1);
}

#[test]
fn peaks_from_the_tone_eq_get_headroom_without_moving_the_balance() {
    let (v, b) = (voice(20, |_| 0.35), noise(20, 0.3));
    let mut plan = review_with_inserts(&v, &b, source(&v), source(&b), false, true).unwrap().plan;
    let mut eq = tone(&v, &b, &plan).unwrap();
    (eq.bell_gain_db, eq.shelf_gain_db, eq.trim_db) = (6., 12., 0.);
    let peak = |plan: &MixPlan| {
        let [x, y] = planned(&v, &b, plan, Some(&eq));
        let sum = |c: usize| x.0[c].iter().zip(&y.0[c]).map(|(a, b)| (a + b).abs()).fold(0., f32::max);
        20. * sum(0).max(sum(1)).log10()
    };
    let gap = plan.vocal_db - plan.instrumental_db;
    assert!(peak(&plan) > -0.9, "{}", peak(&plan));
    make_room(&v, &b, &mut plan, &eq);
    assert!((-1.05..=-0.99).contains(&peak(&plan)), "{}", peak(&plan));
    assert!((plan.vocal_db - plan.instrumental_db - gap).abs() < 0.011);
    // Room once made is enough.
    let (before, reasons) = (plan.vocal_db, plan.reasons.len());
    make_room(&v, &b, &mut plan, &eq);
    assert_eq!((plan.vocal_db, plan.reasons.len()), (before, reasons));
}
