//! Vocal brightness against a range measured on finished records. An optional audition, never a verdict on the voice.
use super::{Audio, HOP, MixPlan, Serialize, T, db, foundation::hop_rms, median, rounded, track};
use crate::compare::{Band, Kind, response};
use crate::dsp::NB;

/// Dark edge (25th percentile) on finished records. The typical one is about 2 dB brighter.
const EDGE_DB: f64 = -10.5;
const SHELF_HZ: f64 = 3500.;
/// Every step also raises consonants. On measured mixes, 6 dB kept S sounds below finished records with singers
/// of similar pitch. More gain brought few further voices into their range.
const MOST_DB: f64 = 6.;

/// Typical power relative to 250-800 Hz in paired active frames, before rides, inserts and faders.
#[derive(Debug, Serialize, PartialEq)]
pub struct Tone {
    pub frames: usize,
    /// 2 to 6.3 kHz. The median frame is usually a vowel, so a few sharp consonants cannot set it.
    pub presence_db: f64,
    pub edge_db: f64,
    pub shelf_hz: f64,
    pub shelf_gain_db: Option<f64>,
}

fn level(bands: &[f64; NB]) -> f64 {
    let share = |low: f64, high: f64| -> f64 { (0..NB).filter(|&j| (low..high).contains(&T.centers[j])).map(|j| bands[j]).sum() };
    db((share(1900., 7000.) / share(240., 900.).max(1e-20)).clamp(1e-9, 1e9))
}

/// None without three seconds of paired activity, or when the file cannot carry the top of the shelf.
pub fn tone(v: &Audio, b: &Audio, p: &MixPlan) -> Option<Tone> {
    if p.neutral || p.vocal.rate < 32000 {
        return None;
    }
    let (vt, bt) = (track(v, false), track(b, false));
    let loud = |k: f32| db(f64::from(k).max(1e-20));
    let gate = (vt.k.iter().map(|&k| loud(k)).fold(f64::NEG_INFINITY, f64::max) - 28.).max(-85.);
    let frames: Vec<[f64; NB]> = p
        .phrases
        .iter()
        .flat_map(|&[a, z]| a / HOP..z / HOP)
        .filter(|&i| {
            i < v.len() / HOP && loud(vt.k[i]) >= gate && bt.k.get(i).is_some_and(|&k| loud(k) > -75.) && hop_rms(v, i * HOP) >= -65.
        })
        .map(|i| vt.bands[i].map(f64::from))
        .collect();
    if frames.len() < 300 {
        return None;
    }
    let presence = |gain: f64| {
        let shape = response(&Band {
            kind: Kind::HighShelf,
            freq: SHELF_HZ,
            gain,
            bw: 1.,
        });
        median(
            &frames
                .iter()
                .map(|f| level(&std::array::from_fn(|j| f[j] * 10f64.powf(shape[j] / 10.))))
                .collect::<Vec<_>>(),
        )
    };
    let before = presence(0.);
    let gain = (before < EDGE_DB).then(|| {
        (2..(2. * MOST_DB) as usize)
            .map(|n| n as f64 / 2.)
            .find(|&gain| presence(gain) >= EDGE_DB)
            .unwrap_or(MOST_DB)
    });
    Some(Tone {
        frames: frames.len(),
        presence_db: rounded(before),
        edge_db: EDGE_DB,
        shelf_hz: SHELF_HZ,
        shelf_gain_db: gain,
    })
}
