use std::f64::consts::{FRAC_1_SQRT_2, LN_2, PI};
use std::sync::LazyLock;

use serde::{Deserialize, Serialize};

use crate::dsp::{NB, SR, T, biquad_power};
use crate::features::{NO_BLEED, Profile, SCALARS};
use crate::fmt::{g3, num, signed, stamp};
use crate::gaps::{Repeat, Whole};
use crate::heard::{By, Heard as Who, MANY};
use crate::parts::{Odd, odd};
use crate::sections::Section;
use crate::space::{ECHO_RESTS, FLOOR, Space, echoing, note_name};
use crate::stats::{db, mean, median, percentile, pymax};
use crate::tone::{Gap, Once, does};

const SECTION_MIN: f64 = 1.0;
pub(crate) const DELAY_TIME_TOL: f64 = 0.05;
const DELAY_LEVEL_TOL: f64 = 4.0;
const DELAY_FEEDBACK_TOL: f64 = 3.0;
const RIDE_MIN: f64 = 1.5;
const MISSING: f64 = 20.0;
/// How far a reverb has to be over the music left over for its tone, and to say that there is no delay in it.
const TAIL_ROOM: f64 = 12.0;
/// The same for its decay, which is followed to 6 dB over the music and needs 10 dB of fall until then, and for its width,
/// which what is left of the music changes the most.
pub(crate) const DECAY_ROOM: f64 = 16.0;
/// How far a reverb has to be over the music left over to be one at all.
pub(crate) const REVERB_ROOM: f64 = 6.0;
/// What is left of the music hardly falls from one repeat to the next, and most echoes fall by more than this.
const ECHO_FALL: f64 = 6.0;
/// Music alone stays as loud from one beat to the next. No echo falls by as little as this.
const MUSIC_FALL: f64 = 1.0;
const SIGNAL_RANGE: f64 = 60.0;
const SHELVES: [(Kind, &[f64]); 2] = [
    (Kind::LowShelf, &[200.0, 300.0, 400.0]),
    (Kind::HighShelf, &[3000.0, 5000.0, 8000.0, 10000.0]),
];
const BELL_WIDTHS: [f64; 3] = [0.5, 1.0, 2.0];

/// How far off a reverb may be that the gaps between the words are heard by: its level in dB, and its length as a share, but never
/// less than what counts in the rests. Two renders of the same reverb come to this in 2 of 26 songs.
const SENT_TOL: f64 = 4.0;
const LASTS_TOL: f64 = 0.35;
/// A reverb this far under the dry voice, in dB, is as good as none.
const UNHEARD: f64 = -30.0;
/// An echo whose repeats fall by this much and more, in dB, has only one.
const ONCE: f64 = -15.0;
/// An echo is clear in a song when it explains each of its drops this much better than a reverb alone, on average.
const CLEAR_LEAD: f64 = 0.2;
/// How far off that fall may be where the gaps read it, in dB: they only know it in steps of 3.
const HEARD_FALL_TOL: f64 = 3.5;

fn tol(key: &str) -> f64 {
    match key {
        "level" | "micro" => 1.0,
        "spread" => 1.5,
        "presence_p10" | "sib_peak" | "tail_highs" | "tail_lows" => 2.0,
        "tail_rt60" => 0.3,
        _ => 3.0,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum Kind {
    #[serde(rename = "bell")]
    Bell,
    #[serde(rename = "low shelf")]
    LowShelf,
    #[serde(rename = "high shelf")]
    HighShelf,
    /// Takes away everything under its corner, 12 dB an octave. It has no gain and no width.
    #[serde(rename = "low cut")]
    LowCut,
    /// The same for everything over it.
    #[serde(rename = "high cut")]
    HighCut,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Bell => "bell",
            Kind::LowShelf => "low shelf",
            Kind::HighShelf => "high shelf",
            Kind::LowCut => "low cut",
            Kind::HighCut => "high cut",
        }
    }

    pub fn cuts(self) -> bool {
        matches!(self, Kind::LowCut | Kind::HighCut)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Band {
    pub kind: Kind,
    pub freq: f64,
    pub gain: f64,
    pub bw: f64,
}

pub fn biquad(band: &Band) -> ([f64; 3], [f64; 3]) {
    let a_ = 10f64.powf(band.gain / 40.0);
    let w = 2.0 * PI * band.freq / SR as f64;
    let cw = w.cos();
    if band.kind.cuts() {
        // 3 dB down at the corner, and flat before it.
        let alpha = w.sin() * FRAC_1_SQRT_2;
        let side = if band.kind == Kind::LowCut { 1.0 } else { -1.0 };
        let b = (1.0 + side * cw) / 2.0;
        return ([b, -2.0 * side * b, b], [1.0 + alpha, -2.0 * cw, 1.0 - alpha]);
    }
    if band.kind == Kind::Bell {
        let alpha = w.sin() * (LN_2 / 2.0 * band.bw * w / w.sin()).sinh();
        return (
            [1.0 + alpha * a_, -2.0 * cw, 1.0 - alpha * a_],
            [1.0 + alpha / a_, -2.0 * cw, 1.0 - alpha / a_],
        );
    }
    let s = (2.0 * a_).sqrt() * w.sin();
    let sign = if band.kind == Kind::HighShelf { 1.0 } else { -1.0 };
    let b = [
        a_ * ((a_ + 1.0) + sign * (a_ - 1.0) * cw + s),
        a_ * (-2.0 * sign * ((a_ - 1.0) + sign * (a_ + 1.0) * cw)),
        a_ * ((a_ + 1.0) + sign * (a_ - 1.0) * cw - s),
    ];
    let a = [
        (a_ + 1.0) - sign * (a_ - 1.0) * cw + s,
        2.0 * sign * ((a_ - 1.0) - sign * (a_ + 1.0) * cw),
        (a_ + 1.0) - sign * (a_ - 1.0) * cw - s,
    ];
    (b, a)
}

pub fn response(band: &Band) -> [f64; NB] {
    let (b, a) = biquad(band);
    T.centers.map(|f| db(biquad_power(&b, &a, f)))
}

pub(crate) fn round1(x: f64) -> f64 {
    format!("{x:.1}").parse().unwrap_or(x)
}

pub(crate) fn rms(r: &[f64]) -> f64 {
    if r.is_empty() {
        0.0
    } else {
        (r.iter().map(|v| v * v).sum::<f64>() / r.len() as f64).sqrt()
    }
}

/// A band, and what it does to each third of an octave.
type Shape = (Band, [f64; NB]);

/// Every band that an EQ may be fitted with, and what a dB of it does. The page asks for this at every turn of a knob.
static CANDIDATES: LazyLock<Vec<Shape>> = LazyLock::new(|| {
    let bells = T.centers.iter().flat_map(|&freq| BELL_WIDTHS.map(|bw| (Kind::Bell, freq, bw)));
    let shelves = SHELVES
        .iter()
        .flat_map(|(kind, freqs)| freqs.iter().map(|&freq| (*kind, freq, 1.0)));
    let per_db = |band: &Band| response(&Band { gain: 6.0, ..band.clone() }).map(|v| v / 6.0);
    bells
        .chain(shelves)
        .map(|(kind, freq, bw)| Band { kind, freq, gain: 0.0, bw })
        .map(|band| (band.clone(), per_db(&band)))
        .collect()
});

/// The least a band has to do for the check to ask for it, in dB: its gain, and how much closer it brings the tone.
pub const WORTH: [f64; 2] = [1.0, 0.25];

pub fn fit_eq(target: &[f64], mask: &[bool], floor_hz: f64, worth: [f64; 2]) -> (Vec<Band>, f64, f64) {
    fit_most(target, mask, floor_hz, worth, 4)
}

pub(crate) fn fit_most(target: &[f64], mask: &[bool], floor_hz: f64, worth: [f64; 2], most: usize) -> (Vec<Band>, f64, f64) {
    let kept_hz = || (0..NB).filter(|&b| mask[b]).map(|b| T.centers[b]);
    // A shelf with no kept band on its far side would only move a slope nobody is compared on.
    let usable = |c: &Band| match c.kind {
        Kind::Bell => kept_hz().any(|hz| hz == c.freq),
        Kind::HighShelf => c.freq >= floor_hz && kept_hz().any(|hz| hz >= c.freq),
        Kind::LowShelf => c.freq >= floor_hz && kept_hz().any(|hz| hz <= c.freq),
        Kind::LowCut | Kind::HighCut => false,
    };
    let centered = |r: &[f64]| -> Vec<f64> {
        let kept: Vec<f64> = (0..NB).filter(|&b| mask[b]).map(|b| r[b]).collect();
        let m = mean(&kept);
        kept.iter().map(|v| v - m).collect()
    };
    let (candidates, units): (Vec<&Band>, Vec<Vec<f64>>) = CANDIDATES
        .iter()
        .filter(|(c, _)| usable(c))
        .map(|(c, per_db)| (c, centered(per_db)))
        .unzip();
    let mut residual = centered(target);
    let (start, mut bands) = (rms(&residual), Vec::<Band>::new());
    for _ in 0..most {
        // One band of a kind per frequency: a second would only get round the 12 dB limit.
        let free = |c: &Band| !bands.iter().any(|b| b.kind == c.kind && b.freq == c.freq);
        let scored = candidates.iter().copied().zip(&units).filter(|(c, _)| free(c)).map(|(c, u)| {
            let uu: f64 = u.iter().map(|v| v * v).sum();
            let g = (residual.iter().zip(u).map(|(a, b)| a * b).sum::<f64>() / uu.max(1e-9)).clamp(-12.0, 12.0);
            (rms(&residual.iter().zip(u).map(|(r, v)| r - g * v).collect::<Vec<_>>()), g, c)
        });
        let Some((err, gain, best)) = scored.fold(None, |acc: Option<(f64, f64, &Band)>, s| match acc {
            Some(a) if a.0 <= s.0 => Some(a),
            _ => Some(s),
        }) else {
            break;
        };
        if gain.abs() < worth[0] || rms(&residual) - err < worth[1] {
            break;
        }
        let band = Band {
            gain: round1(gain),
            ..best.clone()
        };
        residual = residual.iter().zip(centered(&response(&band))).map(|(r, v)| r - v).collect();
        bands.push(band);
    }
    let after = rms(&residual);
    (bands, start, after)
}

/// More than half of all frequencies are over this one. So the level of a frame is mostly theirs, and so is what
/// `Profile::left` says about it.
const TREBLE: f64 = 9000.0;

/// How much of the music may be left in each band, in dB under the music.
fn left_over(p: &Profile) -> [f64; NB] {
    std::array::from_fn(|b| {
        if T.centers[b] > TREBLE {
            pymax(p.bleed_bands[b], p.left)
        } else {
            p.bleed_bands[b]
        }
    })
}

/// Per band, whether the voice has something there an EQ could work on: clear of the music left over, and not so far
/// under its own loudest band that there is nothing to boost. The quietest seconds don't show all of what is left while
/// someone sings: an encoder leaves up to 5 dB more then.
pub(crate) fn has_signal(p: &Profile) -> [bool; NB] {
    let loudest = p.band_power.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let left = left_over(p);
    std::array::from_fn(|b| p.band_snr[b] - left[b] >= 8.0 && p.band_power[b] >= loudest - SIGNAL_RANGE)
}

/// The gaps between two voices that say that the highs of the first were cut off. Held against 40 real singers, each beside
/// every other, these find a cut that isn't there in 3 of 1560 pairs. No test notices if `SEMITONES`, `EDGE`, `OWN_FALL` or
/// the music left over in `high_cut` goes: the made-up voice of the tests can't show them, only those singers do.
mod gone {
    /// So far under yours a band is missing, in dB, once both voices are as loud in the bands below.
    pub const UNDER: f64 = 15.0;
    /// So many in a row have to be, up to the highest that can be compared.
    pub const BANDS: usize = 3;
    /// A gap falls on like a cut, and not like a shelf: so far over the lowest three of them. And the original itself has to,
    /// from the band before them, or yours is only airier. A whisper beside a sung line is.
    pub const FALLS: f64 = 8.0;
    pub const OWN_FALL: f64 = 21.0;
    /// How far the gap may be from what a cut makes, in dB rms.
    pub const FITS: f64 = 5.0;
    /// Yours has nothing worth a cut so far under its loudest band.
    pub const QUIET: f64 = 45.0;
    /// A step this large from one band to the next, over 9 kHz, is the end of a file or of a microphone.
    pub const EDGE: f64 = 20.0;
    /// Lows are only held against each other where both sing about the same notes, up to this frequency.
    pub const SEMITONES: f64 = 3.0;
    pub const MIDDLE: f64 = 2300.0;
    pub const FITS_LOWS: f64 = 3.0;
}

/// Every corner that a cut is tried at, twelve an octave, and what it does: up to 8.5 kHz for the highs, and to 800 Hz for
/// the lows.
static CUTS: LazyLock<[Vec<Shape>; 2]> = LazyLock::new(|| {
    let every = |kind: Kind, from: f64, count: i32| {
        let band = |n: i32| Band {
            kind,
            freq: from * 2f64.powf(f64::from(n) / 12.0),
            gain: 0.0,
            bw: 1.0,
        };
        (0..count).map(band).map(|band| (band.clone(), response(&band))).collect()
    };
    [every(Kind::HighCut, 1414.0, 32), every(Kind::LowCut, 200.0, 25)]
});

/// Each band of a voice in dB under its loudest one.
pub(crate) fn under_loudest(p: &Profile) -> [f64; NB] {
    let loudest = p.band_power.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    std::array::from_fn(|b| p.band_power[b] - loudest)
}

/// The high cut that the original has and yours hasn't, if that is clear. `yours` is as `under_loudest` has it.
pub(crate) fn high_cut(r: &Profile, yours: &[f64; NB], floor_hz: f64) -> Option<Band> {
    let mut orig = under_loudest(r);
    let ends = |x: &[f64]| (1..NB).find(|&b| T.centers[b] > TREBLE && x[b] < x[b - 1] - gone::EDGE);
    let end = ends(&orig).into_iter().chain(ends(yours)).min().unwrap_or(NB);
    // What the music left over may hide is there, for all anyone knows.
    let left = left_over(r);
    for b in 0..NB {
        orig[b] = orig[b].max(orig[b] - r.band_snr[b] + left[b]);
    }
    let bands: Vec<usize> = (0..end).filter(|&b| T.centers[b] >= floor_hz && yours[b] >= -gone::QUIET).collect();
    let nothing = |b: usize| orig[b] < -SIGNAL_RANGE;
    let gap = |b: usize| orig[b] - yours[b];
    let tried = CUTS[0].iter().filter_map(|(cut, does)| {
        let level = level_of(&bands, |b| T.centers[b] <= cut.freq / 1.25, |b| gap(b) - does[b])?;
        // Where the original has nothing, it only has to be quiet enough.
        let miss = |&b: &usize| {
            if nothing(b) {
                (yours[b] + level + does[b] + gone::QUIET).max(0.0)
            } else {
                gap(b) - level - does[b]
            }
        };
        Some((rms(&bands.iter().map(miss).collect::<Vec<_>>()), level, cut))
    });
    let (miss, level, cut) = tried.min_by(|a, b| a.0.total_cmp(&b.0))?;
    let is_gone = |b: usize| nothing(b) || gap(b) - level <= -gone::UNDER;
    let missing = bands.iter().rev().take_while(|&&b| is_gone(b)).count();
    let lowest = &bands[bands.len() - missing..];
    if missing < gone::BANDS || T.centers[lowest[0]] > TREBLE {
        return None;
    }
    let (first, third) = (lowest[0], lowest[gone::BANDS - 1]);
    let falls = gap(first) - gap(third) >= gone::FALLS && orig[first - 1] - orig[third] >= gone::OWN_FALL;
    let clear = lowest[..gone::BANDS].iter().all(|&b| nothing(b)) || (miss <= gone::FITS && (nothing(third) || falls));
    clear.then(|| cut.clone())
}

/// The low cut beside a high one, as in a phone voice. By itself nobody could tell it: a singer who whispers has no lows
/// either, and neither has one who sings an octave higher, or a microphone far away.
pub(crate) fn low_cut(r: &Profile, u: &Profile) -> Option<Band> {
    if (12.0 * (u.f0[1] / r.f0[1]).log2()).abs() > gone::SEMITONES {
        return None;
    }
    let (orig, yours) = (under_loudest(r), under_loudest(u));
    // From the lowest note that both sing. Under it is only what the microphone picked up.
    let lowest = pymax(r.f0[0], u.f0[0]) * 2f64.powf(-1.0 / 6.0);
    let bands: Vec<usize> = (0..NB).filter(|&b| (lowest..gone::MIDDLE).contains(&T.centers[b])).collect();
    let gap = |b: usize| orig[b] - yours[b];
    let tried = CUTS[1].iter().filter_map(|(cut, does)| {
        let level = level_of(&bands, |b| T.centers[b] >= cut.freq * 1.25, |b| gap(b) - does[b])?;
        let miss: Vec<f64> = bands.iter().map(|&b| gap(b) - level - does[b]).collect();
        Some((rms(&miss), level, cut))
    });
    let (miss, level, cut) = tried.min_by(|a, b| a.0.total_cmp(&b.0))?;
    let first: Vec<f64> = bands.iter().take(gone::BANDS).map(|&b| gap(b) - level).collect();
    let falls = first[0] <= -gone::UNDER && first.windows(2).all(|x| x[0] < x[1]) && first[gone::BANDS - 1] < 0.0;
    (miss <= gone::FITS_LOWS && falls).then(|| cut.clone())
}

/// The mean of `of` over the bands that a cut leaves alone, if there are enough of them.
fn level_of(bands: &[usize], alone: impl Fn(usize) -> bool, of: impl Fn(usize) -> f64) -> Option<f64> {
    let kept: Vec<f64> = bands.iter().filter(|&&b| alone(b)).map(|&b| of(b)).collect();
    (kept.len() >= gone::BANDS).then(|| mean(&kept))
}

pub fn eq_level_change(bands: &[Band], band_power: &[f64]) -> f64 {
    let weighted: Vec<f64> = (0..NB).map(|b| 10f64.powf(band_power[b] / 10.0) * T.k_band[b]).collect();
    db(weighted.iter().zip(does(bands)).map(|(w, g)| w * 10f64.powf(g / 10.0)).sum()) - db(weighted.iter().sum())
}

pub fn median_interval(x: &[f64]) -> (f64, f64) {
    if x.is_empty() {
        return (f64::NAN, f64::NAN);
    }
    let mut s = x.to_vec();
    s.sort_by(f64::total_cmp);
    let n = s.len();
    let (mut pmf, mut cdf) = (0.5f64.powi(n as i32), Vec::with_capacity(n + 1));
    for i in 0..=n {
        let prev = cdf.last().copied();
        cdf.push(prev.map_or(pmf, |c| c + pmf));
        pmf *= (n - i) as f64 / (i + 1) as f64;
    }
    let k = cdf.iter().filter(|&&c| c <= 0.025).count().max(1);
    (s[k - 1], s[n - k])
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Ok,
    Fix,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Why {
    Fine,
    Mono,
    Unmeasured,
    Bleedy,
    BothDry,
    Dry,
    Echoing,
    Repeats,
}

/// Whether an echo fills the rests whose time can't be read. With enough rests it would have been found, so what is narrower
/// than the voice then is a narrow reverb.
pub(crate) fn repeats_fill(p: &Profile) -> bool {
    p.rests < ECHO_RESTS && p.space.delay.is_nan() && echoing(p.space.tail_early, p.space.tail_width, p.width)
}

/// How loud the sides of the rests are, against the voice.
pub(crate) fn sides(tail_early: f64, tail_width: f64) -> f64 {
    tail_early + tail_width.min(0.0)
}

/// Whether the sides of the rests are as clear of the music left over as a reverb has to be. What is left of the music is
/// mostly wide, so it drowns the sides of a narrow reverb first, and that reads wider than it is.
pub(crate) fn sides_clear(s: &Space) -> bool {
    sides(s.tail_early, s.tail_width) >= s.tail_floor + REVERB_ROOM
}

fn state(key: &str, r: &Profile, u: &Profile) -> Why {
    let at_floor = |p: &Profile, k: &str| p.get(k) <= FLOOR + 0.5;
    if key == "width" {
        return if at_floor(u, "width") && !at_floor(r, "width") {
            Why::Mono
        } else {
            Why::Fine
        };
    }
    // Such lines have the echoes in them, so their syllables seem to swing far more than they do.
    if (key == "micro" || key.starts_with("tail")) && repeats_fill(r) {
        return Why::Repeats;
    }
    if !key.starts_with("tail") {
        return Why::Fine;
    }
    let (rs, us) = (&r.space, &u.space);
    if !(rs.tail_early.is_finite() && us.tail_early.is_finite()) {
        return Why::Unmeasured;
    }
    let room = match key {
        "tail_early" => REVERB_ROOM,
        "tail_rt60" | "tail_width" => DECAY_ROOM,
        _ => TAIL_ROOM,
    };
    // A dry original has no reverb whose sides could drown.
    let blurred = key == "tail_width" && !sides_clear(rs) && !at_floor(r, "tail_early");
    if rs.tail_early < rs.tail_floor + room || blurred {
        return Why::Bleedy;
    }
    if at_floor(u, "tail_early") {
        return if at_floor(r, "tail_early") { Why::BothDry } else { Why::Dry };
    }
    if key == "tail_rt60" && (rs.delay.is_finite() || us.delay.is_finite()) {
        return Why::Echoing;
    }
    if r.get(key).is_finite() && u.get(key).is_finite() {
        Why::Fine
    } else if key != "tail_rt60" && r.get(key).is_nan() && r.bleed > NO_BLEED {
        Why::Bleedy
    } else {
        Why::Unmeasured
    }
}

fn advise(key: &str, d: f64, r: f64, ratio: f64, why: Why) -> (Status, String) {
    match why {
        Why::Unmeasured => return (Status::Unknown, "can't measure (too few clean phrase gaps)".into()),
        Why::BothDry => return (Status::Ok, "ok (both dry)".into()),
        Why::Bleedy => return (Status::Unknown, "reference too bleedy or noisy to judge this".into()),
        Why::Dry if key == "tail_early" => {
            return (
                Status::Fix,
                format!("yours is dry: add reverb until the tail sits ~{} dB under the phrase", num(-r, 0)),
            );
        }
        Why::Dry => return (Status::Unknown, "n/a until there's a tail".into()),
        Why::Echoing => return (Status::Unknown, "can't measure (the echoes hide how the reverb fades)".into()),
        Why::Repeats => return (Status::Unknown, "can't measure (an echo seems to fill the rests)".into()),
        Why::Mono => {
            return (
                Status::Fix,
                format!("yours is mono: add stereo returns (original side/mid {} dB)", num(r, 0)),
            );
        }
        Why::Fine => {}
    }
    if d.abs() < tol(key) {
        return (Status::Ok, "ok".into());
    }
    let up = d > 0.0;
    let pick = |a: &str, b: &str| if up { a.to_string() } else { b.to_string() };
    let advice = match key {
        "level" => format!("{} the vocal {} dB", pick("lower", "raise"), num(d.abs(), 1)),
        "spread" => pick(
            "phrase levels swing more than the original: ride the phrases below",
            "phrase levels are flatter than the original: ease the leveling",
        ),
        "micro" => {
            if up {
                format!(
                    "compress harder: ~{}x your current ratio, or ~{} dB more gain reduction on peaks",
                    num(ratio, 1),
                    num(d, 0)
                )
            } else {
                "more compressed than the original: ease ratio or threshold".into()
            }
        }
        "presence_p10" => pick(
            "pokes out of 1-5 kHz more than the original",
            "buried in 1-5 kHz at its quietest moments: apply the EQ, then duck the inst's 1-5 kHz under the vocal",
        ),
        "sib_peak" => {
            if up {
                format!("esses {} dB hotter than the original: de-ess more", num(d, 1))
            } else {
                "esses duller than the original: ease the de-esser or add air".into()
            }
        }
        "tail_early" => format!("{} reverb sends ~{} dB", pick("lower", "raise"), num(d.abs(), 0)),
        "tail_rt60" => format!("{} reverb decay to ~{} s", pick("shorten", "lengthen"), num(r, 1)),
        "tail_highs" => format!(
            "returns are {} dB {} above 4 kHz: {}",
            num(d.abs(), 0),
            pick("brighter", "darker"),
            pick("high-cut or shelf them down", "open up the high-cut")
        ),
        "tail_lows" => format!(
            "returns are {} dB {} below 400 Hz: {}",
            num(d.abs(), 0),
            pick("muddier", "thinner"),
            pick("raise the low-cut on the returns", "lower the low-cut on the returns")
        ),
        "tail_width" => pick(
            "reverb tail is wider than the original's",
            "reverb tail is narrower than the original's: use stereo/wider returns",
        ),
        _ => pick(
            "wider than the original: narrow the returns",
            "narrower than the original: wider/stereo returns or doubles",
        ),
    };
    (if d.is_nan() { Status::Unknown } else { Status::Fix }, advice)
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Echo {
    pub ms: f64,
    pub note: String,
    pub level: f64,
    pub feedback: f64,
}

impl Echo {
    fn of(x: &Repeat, tempo: f64) -> Echo {
        Echo {
            ms: 1000.0 * x.time,
            note: note_name(x.time, tempo),
            level: x.level,
            feedback: x.fall,
        }
    }

    fn describe(&self) -> String {
        // Where the rests are too short, only the time can be read.
        let read = |x: f64, before: &str, after: &str| {
            if x.is_nan() {
                String::new()
            } else {
                format!(", {before} {} dB {after}", num(x, 0))
            }
        };
        format!(
            "every {} ms ({}){}{}",
            num(self.ms, 0),
            self.note,
            read(self.level, "first echo", "under the phrase"),
            read(self.feedback, "repeats", "each")
        )
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Delay {
    pub orig: Option<Echo>,
    pub yours: Option<Echo>,
    pub status: Status,
    /// Which part of the two is furthest over its limit: `time`, `level` or `feedback`. Only where both have a delay.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub off: Option<&'static str>,
    pub advice: String,
}

impl Delay {
    /// How many times its limit the part of the two that is furthest off is over it. Where only one has a delay, that is as far
    /// as it gets.
    pub(crate) fn far(&self) -> f64 {
        let (Some(o), Some(y)) = (&self.orig, &self.yours) else {
            return f64::INFINITY;
        };
        let over = [
            (y.ms / o.ms - 1.0) / DELAY_TIME_TOL,
            (y.level - o.level) / DELAY_LEVEL_TOL,
            (y.feedback - o.feedback) / DELAY_FEEDBACK_TOL,
        ];
        over.iter().map(|x| x.abs()).fold(0.0, f64::max)
    }
}

/// Whether what repeats in the rests may be the music that is left over in them.
pub(crate) fn is_music(p: &Profile) -> bool {
    let s = &p.space;
    // Either may have no number: the tail without a clean rest, and the fall where the rests are too short for two repeats.
    let crowded = s.tail_early.is_nan() || s.tail_early < s.tail_floor + REVERB_ROOM;
    let falls = s.delay_feedback <= -ECHO_FALL;
    p.bleed > NO_BLEED && (s.delay_feedback > -MUSIC_FALL || (crowded && !falls))
}

/// The original's echo beside yours. Yours counts as the same one if either way hears it at that time. But how loud it is and how it
/// falls is only held against what was read the same way, and where both ways hear both, the one counts that finds them nearer.
fn echoes_beside(r: &Profile, u: &Profile) -> [Option<Repeat>; 2] {
    let Some(orig) = r.repeats() else {
        // Your rests alone may seem to echo, and that isn't enough to call yours different.
        let alone = u.heard().is_some_and(|who| who.echo == Some(By::Rests));
        return [None, u.repeats().filter(|_| !alone)];
    };
    let same = |x: Option<Repeat>| x.filter(|x| x.is_at(&orig));
    let by_gaps = [r, u].map(|p| same(p.space.whole.as_ref().and_then(Whole::repeats)));
    let by_rests = [same(r.clearly_in_the_rests()), same(u.in_the_rests())];
    let apart = |[orig, yours]: [Repeat; 2]| {
        let [level, fall] = [yours.level - orig.level, yours.fall.max(ONCE) - orig.fall.max(ONCE)].map(f64::abs);
        (level / DELAY_LEVEL_TOL).max(fall / HEARD_FALL_TOL)
    };
    let both = [by_gaps, by_rests].map(|[orig, yours]| orig.zip(yours).map(|(orig, yours)| [orig, yours]));
    let nearest = both.into_iter().flatten().min_by(|a, b| apart(*a).total_cmp(&apart(*b)));
    let (level, fall) = (f64::NAN, f64::NAN);
    let there = || by_gaps[1].or(by_rests[1]).map(|x| Repeat { level, fall, ..x });
    nearest.map_or_else(|| [Some(orig), there().or_else(|| u.repeats())], |both| both.map(Some))
}

/// Whether yours may have the original's echo though nobody hears it: the original's own was hardly heard, and as much rings after
/// your lines as after the original's.
fn may_echo(r: &Profile, u: &Profile) -> bool {
    let by_gaps = r.space.whole.as_ref().filter(|x| x.repeats().is_some());
    // One that only the sides hear is soft beside the reverb.
    let is_clear = |x: &Whole| !x.by_sides().echo_alone && x.lead >= CLEAR_LEAD * x.drops as f64;
    if by_gaps.map_or(r.rests >= MANY, is_clear) {
        return false;
    }
    if u.space.whole.as_ref().is_some_and(|x| x.sure && x.none) {
        return false;
    }
    if r.heard().is_some_and(|who| who.level == Some(By::Rests)) {
        return sent_apart(r.space.tail_early, u.space.tail_early) > -tol("tail_early");
    }
    let both = r.space.whole.as_ref().zip(u.space.whole.as_ref());
    both.is_some_and(|(r, u)| !r.none && !u.none && u.send >= r.send - SENT_TOL)
}

pub(crate) fn delay(r: &Profile, u: &Profile) -> Delay {
    let (rs, us) = (&r.space, &u.space);
    let who = r.heard();
    let heard = who.is_some();
    let [theirs, mine] = if heard {
        echoes_beside(r, u)
    } else {
        [r, u].map(Profile::in_the_rests)
    };
    let [orig, yours] = [theirs, mine].map(|x| x.map(|x| Echo::of(&x, r.tempo)));
    let music = !heard && is_music(r);
    let dry = us.tail_early <= FLOOR + 0.5;
    let mut off = None;
    let (status, advice) = match (&orig, &yours) {
        (None, _) if who.is_some_and(|who| who.echo.is_none()) => {
            let time = r
                .space
                .whole
                .as_ref()
                .and_then(|x| x.repeats())
                .map_or(f64::NAN, |x| 1000.0 * x.time);
            let maybe = format!(
                "the original may have an echo every {} ms, too faint to be sure; set the delay by ear",
                num(time, 0)
            );
            (Status::Unknown, maybe)
        }
        (None, _) if !heard && repeats_fill(r) => (
            Status::Unknown,
            "an echo seems to fill the original's rests, but its time can't be read; set the delay by ear".into(),
        ),
        (None, _) if !heard && (rs.tail_early.is_nan() || r.rests < ECHO_RESTS) => (
            Status::Unknown,
            "can't measure (too few clean phrase gaps); set the delay by ear".into(),
        ),
        (None, _) if !heard && rs.tail_early < rs.tail_floor + TAIL_ROOM => (
            Status::Unknown,
            format!("the original's tail is within {TAIL_ROOM:.0} dB of the bleed, too close to hear echoes in; set the delay by ear"),
        ),
        (None, None) => (Status::Ok, "neither has audible echoes in the phrase gaps: ok".into()),
        (None, Some(y)) => (
            Status::Fix,
            format!("the original has no audible echoes; yours echoes {}", y.describe()),
        ),
        (Some(_), _) if music => (
            Status::Unknown,
            "what repeats in the original's rests may be the music left over; set the delay by ear".into(),
        ),
        // Only some of the lines are sung, and yours has a tail in too few rests to tell what it is.
        (Some(_), None) if u.sung.contains(&false) && u.rests < ECHO_RESTS && !dry && u.heard().is_none() => (
            Status::Unknown,
            "can't measure yours (too few lines sung before a rest); set the delay by ear".into(),
        ),
        (Some(_), None) if heard && may_echo(r, u) => (
            Status::Unknown,
            "the original echoes, and nobody can tell whether yours does: as much rings after your lines; set the delay by ear".into(),
        ),
        (Some(o), None) => (
            Status::Fix,
            format!("the original echoes {}; yours has none: add a delay send", o.describe()),
        ),
        (Some(o), Some(y)) => {
            let mut fixes = Vec::new();
            // The gaps are heard in steps of 10 ms, which is more than that of a short echo.
            let same = heard && theirs.zip(mine).is_some_and(|(theirs, mine)| mine.is_at(&theirs));
            let time_gap = if same { 0.0 } else { y.ms / o.ms - 1.0 };
            if time_gap.abs() > DELAY_TIME_TOL {
                fixes.push(format!("set time to {} ms", num(o.ms, 0)));
            }
            let level_gap = y.level - o.level;
            if level_gap.abs() >= DELAY_LEVEL_TOL {
                fixes.push(format!(
                    "{} the delay send ~{} dB",
                    if level_gap > 0.0 { "lower" } else { "raise" },
                    num(level_gap.abs(), 0)
                ));
            }
            let least = if heard { ONCE } else { f64::NEG_INFINITY };
            // A few rests say too little about how an echo falls, once there is something else to go by.
            let limit = match who {
                Some(Who { echo: Some(By::Rests), .. }) if r.rests < MANY => f64::INFINITY,
                Some(_) => HEARD_FALL_TOL,
                None => DELAY_FEEDBACK_TOL,
            };
            let fall = |x: &Echo| if x.feedback < least { least } else { x.feedback };
            let fb_gap = fall(y) - fall(o);
            if fb_gap.abs() >= limit {
                fixes.push(format!("{} feedback", if fb_gap > 0.0 { "less" } else { "more" }));
            }
            if fixes.is_empty() {
                (Status::Ok, "ok".into())
            } else {
                let over = [
                    ("time", time_gap / DELAY_TIME_TOL),
                    ("level", level_gap / DELAY_LEVEL_TOL),
                    ("feedback", fb_gap / DELAY_FEEDBACK_TOL),
                ];
                // A part that can't be read is no part that is off.
                let by = |x: f64| x.abs().max(0.0);
                off = over.iter().max_by(|a, b| by(a.1).total_cmp(&by(b.1))).map(|x| x.0);
                (Status::Fix, fixes.join("; "))
            }
        }
    };
    Delay {
        orig,
        yours,
        status,
        off,
        advice,
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Row {
    pub key: &'static str,
    pub label: &'static str,
    pub orig: f64,
    pub yours: f64,
    pub house: f64,
    pub diff: f64,
    /// How far off still counts as the same.
    pub tol: f64,
    pub status: Status,
    pub advice: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SectionRow {
    pub start: f64,
    pub end: f64,
    pub name: String,
    pub inst: f64,
    pub orig: f64,
    pub yours: f64,
    pub diff: f64,
    pub status: Status,
    pub advice: String,
}

type Pair = ([f64; 3], [f64; 3]);

fn section_rows(sections: &[Section], pairs: &[Pair], level_d: f64) -> Vec<SectionRow> {
    sections
        .iter()
        .map(|Section(a, b, name, inst)| {
            let inside: Vec<(f64, f64)> = pairs
                .iter()
                .filter(|(u, _)| *a <= (u[0] + u[1]) / 2.0 && (u[0] + u[1]) / 2.0 < *b)
                .map(|(u, r)| (u[2], r[2]))
                .collect();
            let row = |orig: f64, yours: f64, diff: f64, status: Status, advice: String| SectionRow {
                start: *a,
                end: *b,
                name: name.clone(),
                inst: *inst,
                orig,
                yours,
                diff,
                status,
                advice,
            };
            if inside.is_empty() {
                return row(f64::NAN, f64::NAN, f64::NAN, Status::Unknown, "no vocal".into());
            }
            let orig = median(&inside.iter().map(|p| p.1).collect::<Vec<_>>());
            let yours = median(&inside.iter().map(|p| p.0).collect::<Vec<_>>()) - level_d;
            let d = yours - orig;
            if d.abs() < SECTION_MIN {
                row(orig, yours, d, Status::Ok, "ok".into())
            } else {
                let advice = format!("{} this section {} dB", if d > 0.0 { "lower" } else { "raise" }, num(d.abs(), 1));
                row(orig, yours, d, Status::Fix, advice)
            }
        })
        .collect()
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Fit {
    pub top_hz: f64,
    pub before: f64,
    pub after: f64,
    /// What is still missing. Empty once an EQ is where meek would have it, though the tone may differ.
    pub bands: Vec<Band>,
    pub by_band: Vec<[f64; 2]>,
    /// Whether the take has meek's own EQ in it already.
    pub has_eq: bool,
    /// Where the take, as it was sung, is further off than voices are. A match doesn't change it.
    pub off: Option<Gap>,
    /// Where the tone still differs most once `bands` are on. meek leaves that on purpose.
    pub left: Option<Gap>,
    /// Both of these in words, if there is something to say.
    pub says: Option<String>,
}

impl Fit {
    /// The bands it asks for, in one line.
    pub(crate) fn asks(&self) -> String {
        let band = |b: &Band| {
            let gain = if b.kind.cuts() {
                String::new()
            } else {
                format!(" {} dB", signed(b.gain, 1))
            };
            format!("{} {} Hz{gain}", b.kind.name(), num(b.freq, 0))
        };
        self.bands.iter().map(band).collect::<Vec<_>>().join(", ")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Tone {
    pub pitched: bool,
    pub floor_hz: f64,
    pub fit: Option<Fit>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Voice {
    pub orig: [f64; 3],
    pub yours: [f64; 3],
    pub semis: f64,
    pub highpass: Option<f64>,
    pub sub_bass: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Ride {
    pub start: f64,
    pub end: f64,
    pub db: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Phrase {
    pub start: f64,
    pub end: f64,
    pub orig: f64,
    pub yours: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Report {
    pub lag_ms: f64,
    pub corr: f64,
    pub total: usize,
    pub missing: Vec<[f64; 2]>,
    /// The original was measured by an older meek, so the lines that yours is missing still count in it.
    pub stale: bool,
    pub bleed: f64,
    pub level: f64,
    pub interval: [f64; 2],
    pub dynamics: Vec<Row>,
    pub space: Vec<Row>,
    pub delay: Delay,
    pub house_n: Option<usize>,
    pub sections: Vec<SectionRow>,
    /// What is off in only one part.
    pub odd: Vec<Odd>,
    pub tone: Tone,
    pub voice: Voice,
    pub rides: Vec<Ride>,
    pub phrases: Vec<Phrase>,
}

pub type House = [f64; SCALARS.len()];

fn swing(offs: &[f64]) -> f64 {
    percentile(offs, 90.0) - percentile(offs, 10.0)
}

/// One row of a report, from the original's number and yours. `diff` is for where they aren't simply set side by side.
pub(crate) fn measured(
    key: &'static str,
    label: &'static str,
    [orig, yours]: [f64; 2],
    diff: Option<f64>,
    (r, u): (&Profile, &Profile),
) -> Row {
    let diff = diff.unwrap_or(yours - orig);
    let ratio = u.micro / pymax(r.micro, 0.1);
    let (status, advice) = advise(key, diff, orig, ratio, state(key, r, u));
    Row {
        key,
        label,
        orig,
        yours,
        house: f64::NAN,
        diff,
        tol: tol(key),
        status,
        advice,
    }
}

/// How much louder one reverb is than another, in dB. Nobody hears one that is under `UNHEARD`.
fn sent_apart(orig: f64, yours: f64) -> f64 {
    yours.max(UNHEARD) - orig.max(UNHEARD)
}

fn lasts_tol(orig: f64, yours: f64) -> f64 {
    let share = if yours > orig { LASTS_TOL } else { LASTS_TOL / (1.0 + LASTS_TOL) };
    (share * orig).max(tol("tail_rt60"))
}

/// What the level of a reverb is called that the gaps say.
pub(crate) const SENT: &str = "Reverb level vs the dry voice (dB)";

/// A row about the reverb, by whoever hears it best in the original: the rests, or the gaps between the words. Yours is read the same
/// way, and called another one only if both are sure.
fn of_reverb(key: &'static str, label: &'static str, r: &Profile, u: &Profile) -> Row {
    let row = measured(key, label, [r.get(key), u.get(key)], None, (r, u));
    let Some(who) = r.heard() else { return row };
    let unknown = |row: Row, advice: &str| Row {
        status: Status::Unknown,
        advice: advice.into(),
        ..row
    };
    let (orig, yours) = (r.sent(), u.sent());
    let sure = |p: &Profile| p.space.whole.as_ref().is_some_and(|x| x.sure);
    // By how much the reverbs differ, if the gaps are sure of both.
    let apart = orig.zip(yours).filter(|_| sure(r) && sure(u)).map(|(r, u)| sent_apart(r, u));
    // A singer who lets the ends of words fade can sound like a reverb in the rests, where nobody can tell the two apart. While lines
    // are missing, the gaps of yours are of only some of the song.
    let fades = who.level == Some(By::Rests)
        && !u.sung.contains(&false)
        && r.repeats().or(u.repeats()).is_none()
        && sent_apart(r.space.tail_early, u.space.tail_early).abs() < tol("tail_early")
        && apart.is_some_and(|x| x.abs() >= 2.0 * SENT_TOL);
    let level = if fades { Some(By::Gaps) } else { who.level };
    let dry = level == Some(By::Gaps) && orig == Some(FLOOR);
    match (key, level, who.length) {
        // Neither has a reverb that could be long, dark or wide.
        _ if key != "tail_early" && dry && yours == Some(FLOOR) => Row {
            status: Status::Ok,
            advice: "ok (both dry)".into(),
            ..row
        },
        ("tail_early", Some(By::Gaps), _) => {
            let (orig, yours) = (orig.unwrap_or(f64::NAN), yours.unwrap_or(f64::NAN));
            let more = sent_apart(orig, yours);
            let row = Row {
                label: SENT,
                orig,
                yours,
                diff: yours - orig,
                tol: SENT_TOL,
                ..row
            };
            let (status, advice) = if yours.is_nan() {
                return unknown(row, "can't tell how much reverb yours has; set it by ear");
            } else if more.abs() < SENT_TOL {
                (Status::Ok, if dry { "ok (both dry)".into() } else { "ok".into() })
            } else if yours <= FLOOR {
                (
                    Status::Fix,
                    format!("yours is dry: add reverb ~{} dB under the voice", num(-orig, 0)),
                )
            } else if dry {
                (Status::Fix, "the original is dry: take the reverb off".into())
            } else {
                advise(key, more, orig, 1.0, Why::Fine)
            };
            Row { status, advice, ..row }
        }
        ("tail_rt60", Some(level), Some(By::Gaps)) if level == By::Gaps || r.space.tail_early > FLOOR => {
            let (orig, yours) = (r.lasts().unwrap_or(f64::NAN), u.lasts().unwrap_or(f64::NAN));
            let tol = lasts_tol(orig, yours);
            let row = Row {
                orig,
                yours,
                diff: yours - orig,
                tol,
                ..row
            };
            if u.sent() == Some(FLOOR) {
                return unknown(row, "n/a until there's a tail");
            }
            if yours.is_nan() {
                return unknown(row, "can't tell how long yours is; set it by ear");
            }
            let (status, advice) = if row.diff.abs() < tol {
                (Status::Ok, "ok".into())
            } else {
                advise(key, row.diff, orig, 1.0, Why::Fine)
            };
            Row { status, advice, ..row }
        }
        ("tail_early", None, _) if row.status != Status::Unknown => {
            unknown(row, "an echo may be what rings after the original's lines; set the reverb by ear")
        }
        ("tail_rt60", _, None) if row.status != Status::Unknown && !dry && r.space.tail_early > FLOOR => {
            let echoes = r.space.whole.as_ref().is_some_and(|x| x.echo.is_some());
            let why = if echoes {
                "can't measure (an echo may hide how the reverb fades)"
            } else {
                "the original's rests and the gaps between its words say different lengths; set it by ear"
            };
            unknown(row, why)
        }
        // How much rings after a line hangs on how the line ends too, and against the voice both have the same.
        ("tail_early", ..) if row.status == Status::Fix && apart.is_some_and(|x| x.abs() < SENT_TOL / 2.0) => Row {
            status: Status::Ok,
            advice: "ok".into(),
            ..row
        },
        // What rings after a line is mostly the echo then, and how much of it depends on how the line ends.
        ("tail_early", ..) if row.status == Status::Fix && r.repeats().is_some() && yours != Some(FLOOR) => match apart {
            Some(apart) if apart.abs() < SENT_TOL => Row {
                status: Status::Ok,
                advice: "ok".into(),
                ..row
            },
            Some(_) => row,
            None => unknown(row, "can't tell how much of it is the echo; set the reverb by ear"),
        },
        // What rings that softly after a line is as good as nothing, however much softer the other is. Unless the gaps know better.
        ("tail_early", ..)
            if row.status == Status::Fix
                && row.yours > FLOOR
                && !u.sung.contains(&false)
                && sent_apart(row.orig, row.yours).abs() < row.tol
                && apart.is_none_or(|x| x.abs() < SENT_TOL) =>
        {
            Row {
                status: Status::Ok,
                advice: "ok".into(),
                ..row
            }
        }
        _ => row,
    }
}

/// Which lines count, given how far yours are from the original's and which of them you sing.
pub(crate) fn counted(offs: &[f64], sung: &[bool]) -> Vec<bool> {
    let there = |p: usize| sung.get(p).is_none_or(|&sung| sung);
    let sung: Vec<f64> = (0..offs.len()).filter(|&p| there(p)).map(|p| offs[p]).collect();
    let quiet = percentile(&sung, 90.0).min(0.0) - MISSING;
    (0..offs.len()).map(|p| there(p) && offs[p] >= quiet).collect()
}

/// How the tones of the two voices are read: afresh for a file, which may have meek's EQ in it already, or as worked out
/// before for a rig, whose chain has `done` something since.
pub(crate) enum Heard<'a> {
    File { has: Option<&'a [Band]> },
    Rig { once: &'a Once, done: [f64; NB] },
}

/// Presence and esses are the tone at its worst moments. While the tone differs, nobody can tell a voice's own from a fault,
/// so nothing is asked.
fn excused(row: Row, differs: bool) -> Row {
    if row.status != Status::Fix || !differs {
        return row;
    }
    let advice = "ok, left as it is while the tone differs".into();
    Row {
        status: Status::Ok,
        advice,
        ..row
    }
}

pub fn analyse(r: &Profile, u: &Profile, house: Option<&House>, house_n: usize, lag_ms: f64, corr: f64) -> Report {
    analyse_with(r, u, None, house, house_n, lag_ms, corr)
}

/// The same for a take that `has` meek's own EQ in it, as `known` finds it.
pub fn analyse_with(
    r: &Profile,
    u: &Profile,
    has: Option<&[Band]>,
    house: Option<&House>,
    house_n: usize,
    lag_ms: f64,
    corr: f64,
) -> Report {
    report(r, u, Heard::File { has }, (house, house_n), (lag_ms, corr))
}

pub(crate) fn report(
    r: &Profile,
    u: &Profile,
    heard: Heard,
    (house, house_n): (Option<&House>, usize),
    (lag_ms, corr): (f64, f64),
) -> Report {
    let all: Vec<Pair> = u.phrases.iter().copied().zip(r.phrases.iter().copied()).collect();
    let offs: Vec<f64> = all.iter().map(|(a, b)| a[2] - b[2]).collect();
    let counts = counted(&offs, &u.sung);
    // Both voices are read over the same lines. An older meek kept none of the original's to do that with.
    let stale = counts.contains(&false) && r.lines.is_empty() && !r.sung.contains(&false);
    let (r, u) = (&*r.over(&counts), &*u.over(&counts));
    let missing = (0..all.len()).filter(|&p| !counts[p]).map(|p| [all[p].0[0], all[p].0[1]]).collect();
    let pairs: Vec<Pair> = (0..all.len()).filter(|&p| counts[p]).map(|p| all[p]).collect();
    let diffs: Vec<f64> = pairs.iter().map(|(a, b)| a[2] - b[2]).collect();
    let level_d = median(&diffs);
    let ref_offsets: Vec<f64> = pairs.iter().map(|p| p.1[2]).collect();
    let (ref_level, ref_swing) = (median(&ref_offsets), swing(&ref_offsets));

    let odd = odd(r, u, &counts);
    let fresh;
    let (once, done) = match heard {
        Heard::File { has } => {
            fresh = Once::of(r, u, &counts, has);
            (&fresh, [0.0; NB])
        }
        Heard::Rig { once, done } => (once, done),
    };
    // Without its lines yours can't be read over fewer of them, and then the original isn't either.
    let can = r.lines.len() == counts.len() && u.lines.len() == counts.len();
    let lines = if can { &once.lines } else { &counts };
    let (rt, ut) = (&*r.over(lines), &*u.over(lines));
    let level_t = median(&(0..all.len()).filter(|&p| lines[p]).map(|p| offs[p]).collect::<Vec<_>>());
    let tone = once.tone(rt, ut, &done);
    let differs = once.leaves(&tone);
    let asked = tone.fit.as_ref().map_or(&[][..], |f| f.bands.as_slice());
    let level_after_eq = level_d + eq_level_change(asked, &u.band_power);

    let hv = |key: &str| house.map_or(f64::NAN, |h| SCALARS.iter().position(|k| *k == key).map_or(f64::NAN, |i| h[i]));
    let row = |key: &'static str, label: &'static str, orig: f64, yours: f64, diff: Option<f64>| Row {
        house: hv(key),
        ..measured(key, label, [orig, yours], diff, (r, u))
    };
    let stored = |key: &'static str, label: &'static str, diff: Option<f64>| row(key, label, r.get(key), u.get(key), diff);
    let reverb = |key: &'static str, label: &'static str| {
        let row = of_reverb(key, label, r, u);
        // The songs before this one were read in their rests.
        let house = if row.label == label { hv(key) } else { f64::NAN };
        Row { house, ..row }
    };
    let beside = |key: &'static str, label: &'static str| {
        let (orig, yours) = (rt.get(key), ut.get(key));
        excused(row(key, label, orig, yours, Some(yours - orig - level_t)), differs)
    };
    let dynamics = vec![
        row(
            "level",
            "Level vs inst, after the EQ below",
            ref_level,
            ref_level + level_d,
            Some(level_after_eq),
        ),
        row(
            "spread",
            "Phrase-to-phrase swing (p90-p10)",
            ref_swing,
            swing(&pairs.iter().map(|p| p.0[2]).collect::<Vec<_>>()),
            None,
        ),
        stored("micro", "Syllable dynamics (p90-p10)", None),
        beside("presence_p10", "Presence 1-5k, worst 10%, level-matched"),
        beside("sib_peak", "Esses 5-10k vs inst p99, level-matched"),
    ];
    let space = vec![
        reverb("tail_early", "Reverb level 0.1-0.3 s after phrase (dB)"),
        reverb("tail_rt60", "Reverb decay, RT60 (s)"),
        reverb("tail_highs", "Reverb tone: highs vs mids (dB)"),
        reverb("tail_lows", "Reverb tone: lows vs mids (dB)"),
        reverb("tail_width", "Reverb tail width, side/mid (dB)"),
        stored("width", "Vocal width while singing, side/mid (dB)", None),
    ];
    let (lo, hi) = median_interval(&diffs);
    Report {
        lag_ms,
        corr,
        total: r.phrases.len(),
        missing,
        stale,
        bleed: r.bleed,
        level: level_d,
        interval: [lo, hi],
        dynamics,
        space,
        delay: delay(r, u),
        house_n: house.map(|_| house_n),
        sections: section_rows(&r.sections, &pairs, level_d),
        odd,
        voice: Voice {
            orig: r.f0,
            yours: u.f0,
            semis: if tone.pitched {
                12.0 * (u.f0[1] / r.f0[1]).log2()
            } else {
                f64::NAN
            },
            highpass: u.f0[0].is_finite().then(|| 0.8 * u.f0[0]),
            sub_bass: u.sub_bass,
        },
        tone,
        rides: pairs
            .iter()
            .zip(&diffs)
            .filter(|(_, d)| (*d - level_d).abs() >= RIDE_MIN)
            .map(|((u, _), d)| Ride {
                start: u[0],
                end: u[1],
                db: -(d - level_d),
            })
            .collect(),
        phrases: pairs
            .iter()
            .map(|(u, r)| Phrase {
                start: u[0],
                end: u[1],
                orig: r[2],
                yours: u[2] - level_d,
            })
            .collect(),
    }
}

pub fn render(name: &str, rep: &Report) -> String {
    let table = |title: &str, rows: &[Row]| -> Vec<String> {
        let mut out = vec![
            String::new(),
            format!("{title:44} {:>7} {:>7} {:>7} {:>6}  action", "orig", "yours", "house", "diff"),
        ];
        out.extend(rows.iter().map(|m| {
            format!(
                "{:44} {:>7} {:>7} {:>7} {:>6}  {}",
                format!("  {}", m.label),
                num(m.orig, 1),
                num(m.yours, 1),
                num(m.house, 1),
                signed(m.diff, 1),
                m.advice
            )
        }));
        out
    };

    let mut lines = vec![format!("meek: {name}: your vocal vs the original"), String::new()];
    lines.push(format!(
        "alignment: your vocal shifted {} ms (onset match {}); measured over {} of the original's {} phrases",
        signed(rep.lag_ms, 0),
        num(rep.corr, 2),
        rep.phrases.len(),
        rep.total
    ));
    if !rep.missing.is_empty() {
        let mut stamps = rep
            .missing
            .iter()
            .take(8)
            .map(|p| format!("{}-{}", stamp(p[0]), stamp(p[1])))
            .collect::<Vec<_>>()
            .join(", ");
        if rep.missing.len() > 8 {
            stamps.push_str(" ...");
        }
        lines.push(format!(
            "skipped {} phrases where yours is missing or >{MISSING:.0} dB quieter than the original (a line not sung yet, or bleed in the reference): {stamps}",
            rep.missing.len()
        ));
        if rep.stale {
            lines.push(
                "  they still count in the original, because an older meek measured it: run `meek reference` again to leave them out"
                    .into(),
            );
        }
    }
    lines.push(format!("reference bleed: {} dB vs inst (lower is cleaner)", num(rep.bleed, 0)));
    lines.push(format!(
        "level difference before EQ: {} dB (95% interval {} to {})",
        signed(rep.level, 1),
        signed(rep.interval[0], 1),
        signed(rep.interval[1], 1)
    ));
    lines.extend(table("Level and dynamics", &rep.dynamics));
    lines.extend(table("Space", &rep.space));
    let d = &rep.delay;
    lines.push(String::new());
    lines.push(match (&d.orig, &d.yours) {
        (Some(o), Some(y)) => format!(
            "Delay: original {}\n       yours    {}\n       {}",
            o.describe(),
            y.describe(),
            d.advice
        ),
        _ => format!("Delay: {}", d.advice),
    });
    if let Some(n) = rep.house_n {
        lines.push(format!("(house = median of your {n} reference songs)"));
    }

    lines.extend([
        String::new(),
        format!(
            "Sections (same letter = similar instrumental; name them with `reference --sections`). Yours is after the {} dB level change:",
            signed(-rep.level, 1)
        ),
    ]);
    lines.push(format!(
        "  {:14} {:13} {:>6} {:>6} {:>6} {:>6}  action",
        "section", "time", "inst", "orig", "yours", "diff"
    ));
    for s in &rep.sections {
        lines.push(format!(
            "  {:14} {:>6}-{:6} {:>6} {:>6} {:>6} {:>6}  {}",
            s.name.chars().take(14).collect::<String>(),
            stamp(s.start),
            stamp(s.end),
            signed(s.inst, 1),
            num(s.orig, 1),
            num(s.yours, 1),
            signed(s.diff, 1),
            s.advice
        ));
    }
    lines.push("  (inst = section loudness vs the song average; orig/yours = vocal vs inst, dB)".into());
    if !rep.odd.is_empty() {
        lines.extend([
            String::new(),
            "Different from the original in only one part, which no setting for the whole song changes. If that isn't on purpose, change that part by itself in your project:".into(),
        ]);
        lines.extend(
            rep.odd
                .iter()
                .map(|x| format!("  {:14} {}: {}", x.part.chars().take(14).collect::<String>(), x.label, x.advice)),
        );
    }

    let tone = &rep.tone;
    if !tone.pitched {
        lines.extend([
            String::new(),
            "No pitch found in one of the vocals, so the EQ fit starts at a fixed 500 Hz.".into(),
        ]);
    }
    match &tone.fit {
        None => lines.extend([
            String::new(),
            "Tone: no bands where both vocals have something to compare; can't fit an EQ".into(),
        ]),
        Some(fit) => {
            lines.extend([
                String::new(),
                format!(
                    "Tone: EQ towards the original's balance, fitted {} Hz-{} kHz",
                    num(tone.floor_hz, 0),
                    num(fit.top_hz / 1000.0, 1)
                ),
                format!(
                    "  shape mismatch {} dB rms -> {} dB rms with these bands (ReaEQ):",
                    num(fit.before, 1),
                    num(fit.after, 1)
                ),
            ]);
            for b in &fit.bands {
                let width = if b.kind == Kind::Bell {
                    format!("  bandwidth {} oct", num(b.bw, 1))
                } else {
                    String::new()
                };
                let does = if b.kind.cuts() {
                    "12 dB per octave".into()
                } else {
                    format!("{:>5} dB{width}", signed(b.gain, 1))
                };
                lines.push(format!("    {:10} {:>7} Hz  {does}", b.kind.name(), num(b.freq, 0)));
            }
            if fit.bands.is_empty() {
                lines.push("    none needed".into());
            }
            if let Some(why) = &fit.says {
                lines.push(format!("  {why}"));
            }
            let label = |f: f64| if f >= 1000.0 { format!("{}k", g3(f / 1000.0)) } else { num(f, 0) };
            let by_band: Vec<String> = fit
                .by_band
                .iter()
                .map(|[f, v]| format!("{}:{}", label(*f), signed(*v, 0)))
                .collect();
            lines.push(format!("  yours minus original by band (dB): {}", by_band.join(" ")));
        }
    }

    let v = &rep.voice;
    // It takes the lows away by itself, and starts far over your lowest note.
    let has_low_cut = tone.fit.iter().flat_map(|f| &f.bands).any(|b| b.kind == Kind::LowCut);
    let below = if has_low_cut {
        "only the low cut is matched there"
    } else {
        "it isn't matched"
    };
    lines.extend([
        String::new(),
        format!(
            "Voice: original {}-{} Hz, yours {}-{} Hz ({} semitones); below {} Hz tone depends on the voice, so {below}",
            num(v.orig[0], 0),
            num(v.orig[2], 0),
            num(v.yours[0], 0),
            num(v.yours[2], 0),
            signed(v.semis, 0),
            num(tone.floor_hz, 0)
        ),
    ]);
    if let Some(hp) = v.highpass.filter(|_| !has_low_cut) {
        lines.push(format!(
            "  high-pass around {} Hz (your lowest note is {} Hz; energy below it is {} dB of the vocal)",
            num(hp, 0),
            num(v.yours[0], 0),
            num(v.sub_bass, 0)
        ));
    }

    lines.extend([
        String::new(),
        format!(
            "Phrase rides to apply after the level change ({} off by >= {RIDE_MIN} dB):",
            rep.rides.len()
        ),
    ]);
    if rep.rides.is_empty() {
        lines.push("  none".into());
    }
    lines.extend(
        rep.rides
            .iter()
            .map(|r| format!("  {}-{}  {} dB", stamp(r.start), stamp(r.end), signed(r.db, 1))),
    );
    lines.join("\n")
}
