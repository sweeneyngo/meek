//! Vocal tone against finished records. An optional audition, never a verdict on the voice.
use super::{Audio, HOP, MixPlan, Serialize, T, Targets, db, foundation::hop_rms, median, rounded, track};
use crate::compare::{Band, Kind, response};
use crate::dsp::{BINS, NB, SR};

/// The boomiest quarter of finished records with low singers starts here. Higher voices read far lower.
const MOST_LOW_DB: f64 = -6.9;
const LOW_HZ: f64 = 200.;
const MOST_CUT_DB: f64 = 9.;
/// Dry voices lack 1.6 to 2 kHz and everything above 8 kHz. One shelf cannot fill both.
const BELL_HZ: f64 = 2200.;
const BELL_OCTAVES: f64 = 2.;
const MOST_BELL_DB: f64 = 6.;
const SHELF_HZ: f64 = 4500.;
/// ReaEQ's bandwidth for both shelves. The formula was checked against REAPER's own response at 7 and 10 dB.
pub const SHELF_WIDTH: f64 = 0.8;
/// On measured mixes this much brought S sounds up to finished records with singers of similar pitch, not past them.
pub(super) const MOST_SHELF_DB: f64 = 12.;
/// Nothing but noise or an old lossy export reads this low, so there is no top to raise.
pub(super) const NO_AIR_DB: f64 = -50.;

/// Typical power relative to 250-800 Hz in paired active frames, in the voice this EQ receives. In a finished plan that
/// voice already has its rides, compression, de-essing, room and echo.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Tone {
    pub frames: usize,
    /// 1.25 to 2.5 kHz. The median frame is usually a vowel, so a few sharp consonants cannot set it.
    pub mid_db: f64,
    pub typical_mid_db: f64,
    /// 8 to 14 kHz.
    pub air_db: f64,
    pub typical_air_db: f64,
    /// 110 to 240 Hz.
    pub low_db: f64,
    pub most_low_db: f64,
    pub low_hz: f64,
    pub low_gain_db: f64,
    pub bell_hz: f64,
    pub bell_octaves: f64,
    pub bell_gain_db: f64,
    pub shelf_hz: f64,
    pub shelf_gain_db: f64,
    /// Undoes the loudness change from the EQ and the effects before it, so the planned level still holds.
    pub trim_db: f64,
}

type Bands = [f64; NB];

fn plus(a: &Bands, b: &Bands) -> Bands {
    std::array::from_fn(|j| a[j] + b[j])
}

fn share(bands: &Bands, shape: &Bands, low: f64, high: f64) -> f64 {
    (0..NB)
        .filter(|&j| (low..high).contains(&T.centers[j]))
        .map(|j| bands[j] * 10f64.powf(shape[j] / 10.))
        .sum()
}

fn against_low_mids(frames: &[Bands], shape: &Bands, low: f64, high: f64) -> f64 {
    let level = |f: &Bands| db((share(f, shape, low, high) / share(f, shape, 240., 900.).max(1e-20)).clamp(1e-9, 1e9));
    median(&frames.iter().map(level).collect::<Vec<_>>())
}

/// The smallest half-decibel step from 1 dB that reaches the target, or the most allowed.
fn step(before: f64, target: f64, most: f64, after: impl Fn(f64) -> f64) -> f64 {
    if before >= target {
        return 0.;
    }
    (2..(2. * most) as usize)
        .map(|n| n as f64 / 2.)
        .find(|&gain| after(gain) >= target)
        .unwrap_or(most)
}

/// None without three seconds of paired activity, or when the file cannot carry the top of the shelf.
pub fn tone(v: &Audio, b: &Audio, p: &MixPlan) -> Option<Tone> {
    tone_toward(v, b, p, &Targets::default())
}

/// The same with targets that added records have moved.
pub fn tone_toward(v: &Audio, b: &Audio, p: &MixPlan, targets: &Targets) -> Option<Tone> {
    if p.neutral || p.vocal.rate < 32000 {
        return None;
    }
    let (vt, bt) = (track(v, false), track(b, false));
    let loud = |k: f32| db(f64::from(k).max(1e-20));
    let gate = (vt.k.iter().map(|&k| loud(k)).fold(f64::NEG_INFINITY, f64::max) - 28.).max(-85.);
    let frames: Vec<Bands> = p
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
    let shape = |kind, freq, bw| move |gain| response(&Band { kind, freq, gain, bw });
    let (bell, shelf) = (
        shape(Kind::Bell, BELL_HZ, BELL_OCTAVES),
        shape(Kind::HighShelf, SHELF_HZ, SHELF_WIDTH),
    );
    let mid = |shape: &Bands| against_low_mids(&frames, shape, 1200., 2600.);
    let air = |shape: &Bands| against_low_mids(&frames, shape, 7900., 14500.);
    let low = |shape: &Bands| against_low_mids(&frames, shape, 110., 240.);
    let flat = [0.; NB];
    let (low_db, mid_db, air_db) = (low(&flat), mid(&flat), air(&flat));
    let bass = shape(Kind::LowShelf, LOW_HZ, SHELF_WIDTH);
    let low_gain = -step(-low_db, -MOST_LOW_DB, MOST_CUT_DB, |g| -low(&bass(-g)));
    let bass = bass(low_gain);
    let bell_gain = step(mid(&bass), targets.mid_db, MOST_BELL_DB, |g| mid(&plus(&bass, &bell(g))));
    let shelf_gain = if air_db < NO_AIR_DB {
        0.
    } else {
        step(air(&bass), targets.air_db, MOST_SHELF_DB, |g| air(&plus(&bass, &shelf(g))))
    };
    let all = plus(&bass, &plus(&bell(bell_gain), &shelf(shelf_gain)));
    let weight: Bands = std::array::from_fn(|j| {
        let bin = (T.centers[j] * 2. * (BINS - 1) as f64 / SR as f64).round() as usize;
        f64::from(T.k_weight[bin])
    });
    let louder = |f: &Bands| {
        let power = |shape: &dyn Fn(usize) -> f64| (0..NB).map(|j| f[j] * weight[j] * shape(j)).sum::<f64>().max(1e-20);
        db(power(&|j| 10f64.powf(all[j] / 10.)) / power(&|_| 1.))
    };
    Some(Tone {
        frames: frames.len(),
        mid_db: rounded(mid_db),
        typical_mid_db: targets.mid_db,
        air_db: rounded(air_db),
        typical_air_db: targets.air_db,
        low_db: rounded(low_db),
        most_low_db: MOST_LOW_DB,
        low_hz: LOW_HZ,
        low_gain_db: low_gain,
        bell_hz: BELL_HZ,
        bell_octaves: BELL_OCTAVES,
        bell_gain_db: bell_gain,
        shelf_hz: SHELF_HZ,
        shelf_gain_db: shelf_gain,
        trim_db: 0. - (median(&frames.iter().map(louder).collect::<Vec<_>>()) * 10.).round() / 10.,
    })
}
