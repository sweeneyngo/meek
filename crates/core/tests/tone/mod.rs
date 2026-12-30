use meek_core::{
    dsp::{Audio, SR},
    prepare::{Source, Tone, review_inputs, tone},
};
use std::f64::consts::TAU;

// Eight seconds of a steady vowel. Only the 3 kHz part and one loud high consonant per second vary.
fn read(presence_db: f64, burst: f64, level: f64, rate: usize) -> Option<Tone> {
    let frames = 8 * SR;
    let (mut v, mut b) = (Audio::zeros(frames), Audio::zeros(frames));
    for i in 0..frames {
        let sine = |hz: f64| (TAU * hz * i as f64 / SR as f64).sin();
        let voice = if burst > 0. && i % SR < SR / 10 {
            burst * sine(5000.)
        } else {
            0.1 * (sine(400.) + 10f64.powf(presence_db / 20.) * sine(3200.))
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
fn only_a_dark_voice_gets_a_bounded_shelf() {
    let bright = read(-6., 0., 1., SR).unwrap();
    assert!((bright.presence_db + 6.).abs() < 0.2, "{bright:?}");
    assert_eq!(bright.shelf_gain_db, None);
    let slight = read(-10.8, 0., 1., SR).unwrap().shelf_gain_db.unwrap();
    assert!((1.0..2.5).contains(&slight), "{slight}");
    assert_eq!(read(-30., 0., 1., SR).unwrap().shelf_gain_db, Some(2.5));
}

#[test]
fn neither_consonants_nor_export_level_set_the_shelf() {
    let dull = read(-14., 0., 1., SR).unwrap();
    let sharp = read(-14., 0.2, 1., SR).unwrap();
    assert!((dull.presence_db - sharp.presence_db).abs() < 0.3, "{dull:?} {sharp:?}");
    assert_eq!(dull.shelf_gain_db, sharp.shelf_gain_db);
    assert_eq!(dull.presence_db, read(-14., 0., 0.25, SR).unwrap().presence_db);
}

#[test]
fn a_narrow_file_cannot_ask_for_brightness() {
    assert_eq!(read(-30., 0., 1., 22050), None);
}
