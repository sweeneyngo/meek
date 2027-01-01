//! The correction step on generated audio. Real songs are judged outside the repository.
use meek_core::dsp::Audio;
use meek_core::prepare::records::{Targets, read, typical};
use meek_core::prepare::refine::{CALM_S_DB, Goal, MOST_REVERB_LU, MOST_S_DB, Refinement, refine};
use meek_core::prepare::render::{Sends, consonants};
use meek_core::prepare::{Foundation, Source, Tone, gauge, review_with_inserts, tone};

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
    let done = refine(&v, &b, &mut r.plan, r.foundation.as_mut(), &mut eq, &mut sends, &goal);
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

/// A sung tone with a 120 ms S at the start of every second syllable and a 15 ms T on the others. `loud` sets the S.
fn lisping(seconds: usize, loud: f64) -> [Audio; 2] {
    let [voice, bed] = song(seconds);
    let (mut seed, mut last) = (11_u32, [0_f64; 2]);
    let mut out = voice.0[0].clone();
    for (i, x) in out.iter_mut().enumerate() {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let noise = f64::from(seed) / f64::from(u32::MAX) - 0.5;
        // The second difference of noise is hiss, mostly above 5 kHz.
        let hiss = noise - 2. * last[0] + last[1];
        last = [noise, last[0]];
        let t = i as f64 / SR as f64;
        // A little air, so the high shelf has something to raise.
        *x += *x * (0.05 * (std::f64::consts::TAU * 9000. * t).sin()) as f32;
        let (beat, at) = ((t / 0.4) as usize, t % 0.4);
        let long = if beat % 2 == 0 { 0.12 } else { 0.015 };
        // The gap between syllables, so nothing is sung under it.
        let from = 0.26;
        if t % 4. < 3.2 && (from..from + long).contains(&at) {
            let edge = ((at - from) / 0.003).min((from + long - at) / 0.003).min(1.);
            *x += (loud * edge * hiss) as f32;
        }
    }
    [Audio([out.clone(), out]), bed]
}

#[test]
fn long_hiss_is_marked_and_a_short_click_or_a_vowel_is_not() {
    let [v, _] = lisping(20, 0.35);
    let found = consonants(&v);
    // Eight syllables fit in 3.2 of every 4 seconds, and half of them carry an S.
    assert_eq!(found.len(), 20, "{found:?}");
    for ([a, z], _) in &found {
        let (from, to) = (*a as f64 / SR as f64 % 0.8, *z as f64 / SR as f64 % 0.8);
        assert!((0.24..0.29).contains(&from) && (0.35..0.42).contains(&to), "{from} {to}");
    }
    let [plain, _] = song(20);
    assert_eq!(consonants(&plain), []);
    // The same hiss held for a second is a steady sound, not a consonant.
    let held = Audio(v.0.map(|side| {
        let a = (0.25 * SR as f64) as usize;
        side[a..a + 4800].repeat(10)
    }));
    assert_eq!(consonants(&held), []);
}

fn sharp(loud: f64) -> (Refinement, Foundation, Tone) {
    let [v, b] = lisping(60, loud);
    let mut r = review_with_inserts(&v, &b, source(&v), source(&b), false, true).unwrap();
    let mut eq = tone(&v, &b, &r.plan);
    let targets = Targets::default();
    let goal = Goal {
        targets: &targets,
        learned: None,
        move_space: false,
    };
    let done = refine(&v, &b, &mut r.plan, r.foundation.as_mut(), &mut eq, &mut None, &goal);
    (done.refinement, r.foundation.unwrap(), eq.unwrap())
}

#[test]
fn s_sounds_come_down_only_when_the_finished_voice_is_sharper_than_records() {
    let [soft, loud, harsh] = std::thread::scope(|s| {
        let all = [0.05, 0.15, 0.4].map(|x| s.spawn(move || sharp(x)));
        all.map(|x| x.join().unwrap())
    });
    assert!(soft.0.after.sharp_s_db.unwrap() <= CALM_S_DB, "{:?}", soft.0);
    assert_eq!((soft.0.sharp_s_cut_db, soft.0.shelf_back_db), (0., 0.));
    assert_eq!(soft.1.response.unwrap().deess_cut_db, None);
    for (r, f, _) in [&loud, &harsh] {
        assert!(r.kept && r.sharp_s_cut_db >= 3. && r.sharp_s_cut_db <= 6., "{r:?}");
        assert!(
            r.before.sharp_s_db.unwrap() > MOST_S_DB && r.after.sharp_s_db.unwrap() <= MOST_S_DB,
            "{r:?}"
        );
        assert_eq!(f.response.as_ref().unwrap().deess_cut_db, Some(r.sharp_s_cut_db));
        assert_eq!((f.deess_wet(), f.response.as_ref().unwrap().deess_spans.len()), (1., 60));
    }
    // The first voice would lose too much range at 6 dB, so AA keeps the 3 dB that fits.
    assert_eq!(loud.0.sharp_s_cut_db, 3., "{:?}", loud.0);
    // The shelf only moves after the de-esser, and never below zero.
    let (r, _, t) = harsh;
    assert!(
        r.sharp_s_cut_db == 6. && (4. ..=6.).contains(&r.shelf_back_db) && t.shelf_gain_db >= 0.,
        "{r:?} {t:?}"
    );
}

/// Words that rise and fall by `swing` dB inside each phrase.
fn swinging(swing: f64) -> (Refinement, Foundation, Foundation) {
    let [mut v, b] = song(60);
    for side in &mut v.0 {
        for (i, x) in side.iter_mut().enumerate() {
            let word = (i as f64 / SR as f64 / 0.4) as usize % 5;
            let db = [0., -1., -0.5, 0.1, -0.8][word] * swing;
            *x *= 10_f64.powf(db / 20.) as f32;
        }
    }
    let mut r = review_with_inserts(&v, &b, source(&v), source(&b), false, true).unwrap();
    let held = r.foundation.clone().unwrap();
    let mut eq = tone(&v, &b, &r.plan);
    let targets = Targets::default();
    let goal = Goal {
        targets: &targets,
        learned: None,
        move_space: false,
    };
    let done = refine(&v, &b, &mut r.plan, r.foundation.as_mut(), &mut eq, &mut None, &goal);
    (done.refinement, held, r.foundation.unwrap())
}

#[test]
fn leveling_starts_earlier_only_when_the_finished_voice_swings_more_than_records() {
    let [even, wide] = std::thread::scope(|s| {
        let all = [8., 10.].map(|x| s.spawn(move || swinging(x)));
        all.map(|x| x.join().unwrap())
    });
    assert_eq!(even.0.leveling_deeper_db, 0., "{:?}", even.0);
    assert_eq!(even.1.leveling_threshold_db, even.2.leveling_threshold_db);
    let (r, held, now) = wide;
    assert!(r.kept && [3., 6.].contains(&r.leveling_deeper_db), "{r:?}");
    assert!(r.after.range_db.unwrap() < r.before.range_db.unwrap(), "{r:?}");
    let moved = held.leveling_threshold_db.unwrap() - now.leveling_threshold_db.unwrap();
    assert!((moved - r.leveling_deeper_db).abs() < 1e-6, "{moved}");
    // The listening cue belonged to the old threshold.
    assert!(now.response.unwrap().leveling_check.is_none());
}
