//! Each fault is planted in a voice that reads like itself otherwise, and only the measure that stands for it may move.
use meek_core::{
    dsp::{Audio, SR},
    records::{MEASURES, read},
    voice::{self, Unread},
};
use std::f64::consts::TAU;

const SECONDS: usize = 12;

fn noise(seed: u32) -> impl FnMut() -> f64 {
    let mut seed = seed;
    move || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f64::from(seed >> 8) / f64::from(1 << 24) * 2. - 1.
    }
}

/// How a voice is made: its harmonics at 200, 500, 1800 and 12000 Hz, its swing in loudness, and its S sounds.
#[derive(Clone, Copy)]
struct Made {
    parts: [f64; 4],
    swing_db: f64,
    hiss: f64,
    gain_db: f64,
}

const PLAIN: Made = Made {
    parts: [0.3, 1., 0.5, 0.1],
    swing_db: 4.,
    hiss: 0.1,
    gain_db: 0.,
};

fn amp(db: f64) -> f64 {
    10f64.powf(db / 20.)
}

fn sing(made: Made) -> Audio {
    let mut hiss = noise(3);
    let mut last = 0.;
    let one = |i: usize| {
        let t = i as f64 / SR as f64;
        let tones: f64 = [200., 500., 1800., 12000.]
            .iter()
            .zip(made.parts)
            .map(|(f, a)| a * (TAU * f * t).sin())
            .sum();
        let white = hiss();
        let bright = white - last;
        last = white;
        // Three seconds loud, then nine soft, so the loud quarter has to be found. Every half second a syllable fades, and a short S begins every second one.
        let soft = if t >= 3. { amp(-made.swing_db) } else { 1. };
        let beat = t % 0.5;
        let syllable = (beat / 0.02).min(1.) * ((0.45 - beat) / 0.05).clamp(0., 1.);
        let s = if t % 1. < 0.12 { made.hiss * bright } else { 0. };
        (0.05 * amp(made.gain_db) * soft * (tones * syllable + s)) as f32
    };
    let side: Vec<f32> = (0..SECONDS * SR).map(one).collect();
    Audio([side.clone(), side])
}

fn bed() -> Audio {
    let (mut white, mut low) = (noise(9), 0.);
    let side: Vec<f32> = (0..SECONDS * SR)
        .map(|_| {
            low += 0.2 * (white() - low);
            (0.06 * low) as f32
        })
        .collect();
    Audio([side.clone(), side])
}

fn values(voice: &Audio) -> [f64; 9] {
    voice::read(voice, &bed()).expect("a reading").map(|x| x.unwrap_or(f64::NAN))
}

fn at(measure: &str) -> usize {
    MEASURES.iter().position(|m| *m == measure).unwrap()
}

#[test]
fn a_planted_fault_moves_its_own_measure_by_as_much() {
    let plain = values(&sing(PLAIN));
    assert!(plain.iter().all(|x| x.is_finite()), "{plain:?}");
    let with = |n: usize, db: f64| {
        let mut parts = PLAIN.parts;
        parts[n] *= amp(db);
        Made { parts, ..PLAIN }
    };
    for (measure, made, by) in [
        ("level_db", Made { gain_db: 4., ..PLAIN }, 4.),
        ("range_db", Made { swing_db: 8., ..PLAIN }, 4.),
        ("low_db", with(0, 6.), 6.),
        ("mid_db", with(2, -6.), -6.),
        ("air_db", with(3, -6.), -6.),
    ] {
        let now = values(&sing(made));
        let m = at(measure);
        assert!((now[m] - plain[m] - by).abs() < 0.8, "{measure}: {} then {}", plain[m], now[m]);
        for other in ["low_db", "mid_db", "air_db"].map(at).into_iter().filter(|&other| other != m) {
            assert!((now[other] - plain[other]).abs() < 0.5, "{measure} also moved {}", MEASURES[other]);
        }
    }
}

#[test]
fn sharp_s_and_buried_words_are_told_from_a_voice_without_them() {
    let (plain, hissing, buried) = (
        values(&sing(PLAIN)),
        values(&sing(Made { hiss: 1., ..PLAIN })),
        values(&sing(Made { gain_db: -10., ..PLAIN })),
    );
    let (s, clear) = (at("sharp_s_db"), at("clarity"));
    assert!(hissing[s] > plain[s] + 5., "{} then {}", plain[s], hissing[s]);
    assert!(buried[clear] < plain[clear] - 0.05, "{} then {}", plain[clear], buried[clear]);
    // Turning a voice down makes it no sharper.
    assert!((buried[s] - plain[s]).abs() < 0.5);
}

#[test]
fn what_cannot_be_read_says_why() {
    let silent = Audio([vec![0.; SECONDS * SR], vec![0.; SECONDS * SR]]);
    assert_eq!(voice::read(&silent, &bed()), Err(Unread::LittleSinging));
    let far = sing(Made { gain_db: 45., ..PLAIN });
    assert_eq!(voice::read(&far, &bed()), Err(Unread::UnevenBalance));
    // The backing drops by 20 dB halfway, so the voice is at two levels against it and has no typical one.
    let half = SECONDS * SR / 2;
    let dropped = Audio(bed().0.map(|mut side| {
        side[half..].iter_mut().for_each(|x| *x *= 0.1);
        side
    }));
    assert_eq!(voice::read(&sing(PLAIN), &dropped), Err(Unread::UnevenBalance));
    // Thirty-six seconds are one passage, and what is left at the end is named.
    let long = |x: Audio| Audio(x.0.map(|side| side.repeat(3)));
    let song = read(&long(sing(PLAIN)), &long(bed()));
    assert_eq!((song.read.len(), song.until(0)), (1, 30 * SR));
    assert_eq!(song.unread, [(30 * SR, Unread::Short)]);
    assert_eq!(song.until(30 * SR), 36 * SR);
}
