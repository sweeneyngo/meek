use meek_core::{
    dsp::{Audio, SR},
    prepare::{Source, Tone, review_inputs, tone},
};
use std::f64::consts::TAU;

// Eight seconds of a steady vowel at 400 Hz. Only its 1.6 kHz and 10 kHz parts and one loud high consonant per second vary.
fn read(mid_db: f64, air_db: f64, burst: f64, level: f64, rate: usize) -> Option<Tone> {
    let frames = 8 * SR;
    let (mut v, mut b) = (Audio::zeros(frames), Audio::zeros(frames));
    for i in 0..frames {
        let sine = |hz: f64| (TAU * hz * i as f64 / SR as f64).sin();
        let voice = if burst > 0. && i % SR < SR / 10 {
            burst * sine(8000.)
        } else {
            0.1 * (sine(400.) + 10f64.powf(mid_db / 20.) * sine(1600.) + 10f64.powf(air_db / 20.) * sine(10000.))
        };
        for c in 0..2 {
            v.0[c][i] = (level * voice) as f32;
            b.0[c][i] = (0.1 * sine(700.)) as f32;
        }
    }
    let voice = Source {
        rate,
        frames: 8 * rate,
        channels: 2,
    };
    let bed = Source {
        rate: SR,
        frames,
        channels: 2,
    };
    let plan = review_inputs(&v, &b, voice, bed, false).unwrap().plan;
    tone(&v, &b, &plan)
}

#[test]
fn each_band_is_raised_only_when_it_is_below_records() {
    let gains = |mid, air| {
        let t = read(mid, air, 0., 1., SR).unwrap();
        (t.bell_gain_db, t.shelf_gain_db)
    };
    let bright = read(-5., -18., 0., 1., SR).unwrap();
    assert!((bright.mid_db + 5.).abs() < 0.2 && (bright.air_db + 18.).abs() < 0.2, "{bright:?}");
    assert_eq!((bright.bell_gain_db, bright.shelf_gain_db, bright.trim_db), (0., 0., 0.));
    let (bell, shelf) = gains(-9., -18.);
    assert!((1.0..6.0).contains(&bell) && shelf == 0., "{bell} {shelf}");
    let (bell, shelf) = gains(-5., -25.);
    assert!(bell == 0. && (3.0..8.0).contains(&shelf), "{bell} {shelf}");
    assert_eq!(gains(-30., -45.), (6., 12.));
}

#[test]
fn only_a_boomy_voice_loses_low_end() {
    // The same vowel with a 160 Hz part.
    let boomy = |low_db: f64| {
        let tone_of = |i: usize, hz: f64| (TAU * hz * i as f64 / SR as f64).sin();
        let mut v = Audio::zeros(8 * SR);
        let mut b = Audio::zeros(8 * SR);
        for i in 0..8 * SR {
            let voice =
                tone_of(i, 400.) + 10f64.powf(low_db / 20.) * tone_of(i, 160.) + 0.6 * tone_of(i, 1600.) + 0.15 * tone_of(i, 10000.);
            for c in 0..2 {
                v.0[c][i] = (0.05 * voice) as f32;
                b.0[c][i] = (0.1 * tone_of(i, 700.)) as f32;
            }
        }
        let src = Source {
            rate: SR,
            frames: 8 * SR,
            channels: 2,
        };
        let plan = review_inputs(&v, &b, src.clone(), src, false).unwrap().plan;
        tone(&v, &b, &plan).unwrap()
    };
    assert_eq!(boomy(-12.).low_gain_db, 0.);
    let some = boomy(-4.);
    assert!(
        (-6.0..=-1.0).contains(&some.low_gain_db) && some.low_db > some.most_low_db,
        "{some:?}"
    );
    let most = boomy(6.);
    assert!(most.low_gain_db == -9. && most.trim_db > 0., "{most:?}");
}

#[test]
fn neither_consonants_nor_export_level_set_the_tone() {
    let dull = read(-10., -26., 0., 1., SR).unwrap();
    let sharp = read(-10., -26., 0.2, 1., SR).unwrap();
    assert!((dull.air_db - sharp.air_db).abs() < 0.3, "{dull:?} {sharp:?}");
    assert_eq!((dull.bell_gain_db, dull.shelf_gain_db), (sharp.bell_gain_db, sharp.shelf_gain_db));
    let quiet = read(-10., -26., 0., 0.25, SR).unwrap();
    assert_eq!(
        (dull.mid_db, dull.air_db, dull.trim_db),
        (quiet.mid_db, quiet.air_db, quiet.trim_db)
    );
}

#[test]
fn the_trim_takes_back_what_the_eq_adds() {
    // Much of this voice sits at 1.6 kHz, so the bell alone makes it louder.
    let lifted = read(-7.5, -45., 0., 1., SR).unwrap();
    assert!((-4.0..-0.3).contains(&lifted.trim_db), "{lifted:?}");
}

#[test]
fn a_file_without_a_top_cannot_ask_for_one() {
    assert_eq!(read(-30., -30., 0., 1., 22050), None);
    let cut = read(-10., -90., 0., 1., SR).unwrap();
    assert!(cut.air_db < -50. && cut.shelf_gain_db == 0. && cut.bell_gain_db > 0., "{cut:?}");
}
