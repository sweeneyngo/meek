//! The correction step on generated audio. Real songs are judged outside the repository.
use meek_core::dsp::Audio;
use meek_core::prepare::records::{Targets, read, typical};
use meek_core::prepare::refine::{Goal, MOST_REVERB_LU, refine};
use meek_core::prepare::render::Sends;
use meek_core::prepare::{Source, Tone, gauge, review_with_inserts, tone};

const SR: usize = 48000;

/// Syllables with a hard stop, so nothing but added room can slow their fall.
fn song(seconds: usize) -> [Audio; 2] {
    let mut seed = 7_u32;
    let mut noise = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f64::from(seed) / f64::from(u32::MAX) - 0.5
    };
    let (mut voice, mut bed) = (vec![], vec![]);
    for i in 0..seconds * SR {
        let t = i as f64 / SR as f64;
        let on = if t % 4. < 3.4 && t % 0.4 < 0.25 { 1. } else { 0. };
        let edge = ((t % 0.4) / 0.01).min((0.25 - t % 0.4) / 0.01).clamp(0., 1.);
        let tones: f64 = [(300., 1.), (600., 0.7), (900., 0.5), (2100., 0.1)]
            .iter()
            .map(|(hz, a)| a * (std::f64::consts::TAU * hz * t).sin())
            .sum();
        voice.push((0.08 * on * edge * tones) as f32);
        bed.push((0.06 * noise()) as f32);
    }
    [Audio([voice.clone(), voice]), Audio([bed.clone(), bed])]
}

fn source(x: &Audio) -> Source {
    Source {
        rate: SR,
        frames: x.len(),
        channels: 2,
    }
}

type Run = (meek_core::prepare::refine::Outcome, Option<Tone>, Option<Sends>, f64);

fn run(move_space: bool, room_db: f64) -> Run {
    let [v, b] = song(60);
    let mut r = review_with_inserts(&v, &b, source(&v), source(&b), false, true).unwrap();
    let mut eq = tone(&v, &b, &r.plan);
    let mut sends = Some(Sends {
        room_db,
        echo_db: None,
        delay_ms: 250.,
    });
    let targets = Targets::default();
    let goal = Goal {
        targets: &targets,
        learned: None,
        move_space,
    };
    let done = refine(&v, &b, &mut r.plan, r.foundation.as_ref(), &mut eq, &mut sends, &goal);
    r.plan.validate().unwrap();
    let peak = (0..2)
        .flat_map(|c| {
            done.mix[0].0[c]
                .iter()
                .zip(&done.mix[1].0[c])
                .map(|(a, b)| f64::from((a + b).abs()))
        })
        .fold(0., f64::max);
    (done, eq, sends, peak)
}

#[test]
fn a_dry_voice_gains_room_within_the_limit_and_the_report_matches_the_mix() {
    let (done, eq, sends, peak) = run(true, -30.);
    let r = &done.refinement;
    assert!(r.kept && r.space_change_db > 0. && r.space_change_db <= 6., "{r:?}");
    assert_eq!(sends.unwrap().room_db, -30. + r.space_change_db);
    assert!(r.after.fall_db_per_s < r.before.fall_db_per_s, "{r:?}");
    assert!(r.after.reverb_lu.unwrap() <= MOST_REVERB_LU + 0.1, "{r:?}");
    assert!(r.makeup_db.abs() <= 3. && eq.is_some());
    assert!(peak <= 10f64.powf(-1. / 20.) + 1e-3, "{peak}");
    // Scaling both faders for headroom cannot change what the report says about them.
    let again = typical(&read(&done.mix[0], &done.mix[1])).values[0].unwrap();
    assert!((again - r.after.level_db.unwrap()).abs() < 0.05, "{again} {r:?}");
}

#[test]
fn sends_asked_for_by_number_stay_put() {
    let (done, _, sends, _) = run(false, -30.);
    assert_eq!((done.refinement.space_change_db, sends.unwrap().room_db), (0., -30.));
}

#[test]
fn a_voice_with_enough_reverb_gets_no_more() {
    let (done, _, sends, _) = run(true, -2.);
    assert_eq!(
        (done.refinement.space_change_db, sends.unwrap().room_db),
        (0., -2.),
        "{:?}",
        done.refinement
    );
}

/// Steadiness must follow compression and ignore a plain level change.
#[test]
fn steadiness_follows_jumps_and_ignores_gain() {
    let [even, _] = song(20);
    let scaled = |f: &dyn Fn(usize) -> f32| Audio(even.0.each_ref().map(|c| c.iter().enumerate().map(|(i, x)| x * f(i)).collect()));
    let base = gauge::steadiness(&even).unwrap();
    assert!((gauge::steadiness(&scaled(&|_| 0.25)).unwrap() - base).abs() < 0.05);
    // Every fifth syllable is 8 dB louder.
    let jumpy = scaled(&|i| if (i / (SR * 2 / 5)) % 5 == 0 { 1. } else { 0.4 });
    assert!(gauge::steadiness(&jumpy).unwrap() > base + 2.);
}
