//! What REAPER's bundled effects do to the voice, so AA can measure the mix it is about to hand over.
//! Each effect was compared with REAPER 7.76 on test signals and a real voice. See docs/qa/finished-mix.md.
use super::{Audio, Foundation, HOP, MixPlan, SR, Serialize, Tone, amp, db, median, phrases::before_inserts, tone::SHELF_WIDTH};
use crate::compare::{Band, Kind, biquad};
use crate::dsp::Filter;
use crate::stats::percentile;
use std::f64::consts::TAU;
use std::thread;

/// ReaComp as AA sets it: average level detection, no knee and no makeup gain.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Compressor {
    pub threshold_db: f64,
    pub ratio: f64,
    pub attack_ms: f64,
    pub release_ms: f64,
    pub window_ms: f64,
    /// The part of the sound that sets the gain. The whole sound is turned down.
    pub hears_hz: [f64; 2],
}

/// Share of the gentle de-esser heard inside a marked consonant, and the fade at each of its edges.
pub const DEESS_WET: f64 = 0.25;
pub const DEESS_FADE: usize = 240;
pub const MUD_HZ: f64 = 350.;

/// ReaVerbate's two-pole filters and ReaComp's detector share this resonance.
const Q: f64 = 1.;
fn pass(hz: f64, high: bool) -> Filter {
    let w = TAU * hz / SR as f64;
    let (c, alpha) = (w.cos(), w.sin() / (2. * Q));
    let (edge, side) = if high { (1. + c, -1.) } else { (1. - c, 1.) };
    Filter::new(([edge / 2., side * edge, edge / 2.], [1. + alpha, -2. * c, 1. - alpha]))
}

impl Compressor {
    /// The gain for every sample. Both channels move together.
    fn gains(&self, x: &Audio) -> Vec<f32> {
        let hears = |side: &[f32]| -> Vec<f64> {
            let [low, high] = self.hears_hz;
            let mut chain: Vec<_> = [(high < 20000.).then(|| pass(high, false)), (low > 0.).then(|| pass(low, true))]
                .into_iter()
                .flatten()
                .collect();
            side.iter()
                .map(|&s| chain.iter_mut().fold(f64::from(s), |s, f| f.next(s)))
                .collect()
        };
        let mono: Vec<f32> = if x.0[0] == x.0[1] {
            x.0[0].clone()
        } else {
            x.0[0].iter().zip(&x.0[1]).map(|(l, r)| (l + r) / 2.).collect()
        };
        let heard = hears(&mono);
        let window = (self.window_ms * SR as f64 / 1000.).round() as usize;
        let hold = |ms: f64| (-1000. / (ms * SR as f64)).exp();
        let (attack, release) = (hold(self.attack_ms), hold(self.release_ms));
        let threshold = amp(self.threshold_db);
        let slope = 1. / self.ratio - 1.;
        let (mut sum, mut level) = (0., threshold);
        let mut gains = Vec::with_capacity(heard.len());
        for (i, s) in heard.iter().enumerate() {
            sum += s * s - if i >= window { heard[i - window].powi(2) } else { 0. };
            let now = (sum.max(0.) / window as f64).sqrt();
            let keep = if now > level { attack } else { release };
            // The detector rests at the threshold, so an attack always starts from there.
            level = (keep * level + (1. - keep) * now).max(threshold);
            gains.push(if level > threshold {
                (level / threshold).powf(slope) as f32
            } else {
                1.
            });
        }
        gains
    }
}

/// How far into a planned consonant the de-esser is faded in, from 0 to 1.
fn wet(spans: &[[usize; 2]], i: usize) -> f64 {
    let next = spans.partition_point(|s| s[1] <= i);
    spans
        .get(next)
        .filter(|s| s[0] <= i)
        .map_or(0., |&[a, z]| ((i - a).min(z - i) as f64 / DEESS_FADE as f64).min(1.))
}

/// Hops in the longest hiss that counts as a consonant. On ten songs by a real singer the longest was 27. A steady
/// bright sound that lasts longer is left alone.
const LONGEST_HISS: usize = 40;

/// Consonants such as S, SH and TS in the voice that reaches the de-esser, with more power at 5 to 10 kHz than at 250 to
/// 800 Hz for at least 50 ms, and no more than 8 dB under a typical one. Most K, T and P sounds are shorter or softer.
/// A bright vowel keeps its low mids. Each comes with its level in the de-esser's detector.
pub fn consonants(x: &Audio) -> Vec<([usize; 2], f64)> {
    let power = |[low, high]: [f64; 2], twice: bool| -> Vec<f64> {
        let mut chain = vec![pass(high, false), pass(low, true)];
        if twice {
            chain.extend([pass(high, false), pass(low, true)]);
        }
        let mut heard = |i: usize| chain.iter_mut().fold(f64::from(x.0[0][i] + x.0[1][i]) / 2., |s, f| f.next(s));
        (0..x.len() / HOP)
            .map(|h| (h * HOP..(h + 1) * HOP).map(|i| heard(i).powi(2)).sum::<f64>() / HOP as f64)
            .collect()
    };
    let (high, body, detector) = thread::scope(|s| {
        let high = s.spawn(|| power([5000., 10000.], true));
        let body = s.spawn(|| power([250., 800.], false));
        let detector = power([5000., 10000.], false);
        (high.join().expect("highs"), body.join().expect("body"), detector)
    });
    // Within 25 dB of the strongest, so breaths and room noise stay out.
    let least = percentile(&high, 99.) * 10f64.powf(-2.5);
    let mut found = vec![];
    let mut h = 1;
    while h < high.len() {
        let first = h;
        while h < high.len() && high[h] > body[h] && high[h] > least {
            h += 1;
        }
        if (5..=LONGEST_HISS).contains(&(h - first)) {
            let mean = detector[first..h].iter().sum::<f64>() / (h - first) as f64;
            found.push(([first * HOP, h * HOP], db(mean.max(1e-20))));
        }
        h = h.max(first + 1);
    }
    if !found.is_empty() {
        let usual = median(&found.iter().map(|s| s.1).collect::<Vec<_>>());
        found.retain(|s| s.1 >= usual - 8.);
    }
    found
}

fn each(x: &Audio, f: impl Fn(&[f32], usize) -> Vec<f32> + Sync) -> Audio {
    thread::scope(|s| {
        let right = s.spawn(|| f(&x.0[1], 1));
        Audio([f(&x.0[0], 0), right.join().expect("channel")])
    })
}

fn equalize(x: &Audio, bands: &[Band], gain: f64) -> Audio {
    if bands.is_empty() && gain == 1. {
        return x.clone();
    }
    each(x, |side, _| {
        let mut chain: Vec<_> = bands.iter().map(|b| Filter::new(biquad(b))).collect();
        side.iter()
            .map(|&s| (chain.iter_mut().fold(f64::from(s), |s, f| f.next(s)) * gain) as f32)
            .collect()
    })
}

pub(super) fn tone_bands(t: &Tone) -> Vec<Band> {
    [
        (Kind::LowShelf, t.low_hz, t.low_gain_db, SHELF_WIDTH),
        (Kind::Bell, t.bell_hz, t.bell_gain_db, t.bell_octaves),
        (Kind::HighShelf, t.shelf_hz, t.shelf_gain_db, SHELF_WIDTH),
    ]
    .into_iter()
    .filter(|b| b.2 != 0.)
    .map(|(kind, freq, gain, bw)| Band { kind, freq, gain, bw })
    .collect()
}

// ReaVerbate is Cockos's published version of Freeverb: ten combs, then six allpasses. Lengths are samples at 44.1 kHz.
const COMBS: [usize; 10] = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617, 1685, 1748];
const ALLPASSES: [usize; 6] = [556, 441, 341, 225, 180, 153];
const SPREAD: usize = 23;
/// Room size 35 and damping 65 as REAPER applies them, and the measured start of a 25 ms pre-delay.
const FEEDBACK: f64 = 0.353;
const DAMP: f64 = 0.26;
const PREDELAY: usize = 1218;
/// The tail is more than 90 dB down after this.
const TAIL: usize = SR / 2;

fn room(x: &Audio) -> Audio {
    each(x, |side, channel| {
        let at = |t: usize| (t + SPREAD * channel) * SR / 44100;
        let mut combs = COMBS.map(|t| (vec![0_f32; at(t)], 0_usize, 0_f32));
        let mut diffuse = ALLPASSES.map(|t| (vec![0_f32; at(t)], 0_usize));
        let mut ends = [pass(7500., false), pass(200., true)];
        let mut out = vec![0_f32; PREDELAY.min(side.len())];
        // A tiny offset far below hearing keeps the tail out of subnormal numbers, which run about 100 times slower.
        const QUIET: f32 = 1e-18;
        for &s in &side[..side.len() - out.len()] {
            let mut y = 0_f32;
            for (line, at, held) in &mut combs {
                let old = line[*at];
                *held = old * (1. - DAMP as f32) + *held * DAMP as f32 + QUIET;
                line[*at] = s + *held * FEEDBACK as f32;
                *at = if *at + 1 == line.len() { 0 } else { *at + 1 };
                y += old;
            }
            for (line, at) in &mut diffuse {
                let old = line[*at];
                line[*at] = y + old * 0.5 + QUIET;
                *at = if *at + 1 == line.len() { 0 } else { *at + 1 };
                y = old - y;
            }
            out.push(ends.iter_mut().fold(f64::from(y) * 0.015, |s, f| f.next(s)) as f32);
        }
        out
    })
}

fn echo(x: &Audio, delay_ms: f64) -> Audio {
    let delay = (delay_ms * SR as f64 / 1000.) as usize;
    each(x, |side, _| {
        let mut ends = [pass(5500., false), pass(250., true)];
        let late = side.iter().take(side.len().saturating_sub(delay));
        let mut out = vec![0_f32; delay.min(side.len())];
        out.extend(late.map(|&s| ends.iter_mut().fold(f64::from(s), |s, f| f.next(s)) as f32));
        out
    })
}

/// The sends, in decibels under the voice at its fader.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sends {
    pub room_db: f64,
    pub echo_db: Option<f64>,
    pub delay_ms: f64,
}

/// The voice after rides, low-mid EQ, leveling and de-essing, with its room and echo at full level. Everything after
/// that point is linear, so a new tone, send or fader needs no new effects.
pub struct Stems {
    direct: Audio,
    room: Audio,
    echo: Option<Audio>,
}

fn times(x: &Audio, gains: &[f32]) -> Audio {
    each(x, |side, _| side.iter().zip(gains).map(|(x, g)| x * g).collect())
}

/// The voice as it reaches the de-esser, after phrase levels, rides, low-mid EQ and leveling.
pub fn leveled(v: &Audio, p: &MixPlan, f: Option<&Foundation>) -> Audio {
    let gain = before_inserts(v.len(), p);
    // Room for a tail that outlasts the last word.
    let mut direct = times(v, &gain);
    for side in &mut direct.0 {
        side.resize(v.len() + TAIL, 0.);
    }
    if let Some(gain) = f.and_then(|f| f.eq_gain_db) {
        let mud = Band {
            kind: Kind::Bell,
            freq: MUD_HZ,
            gain,
            bw: 1.,
        };
        direct = equalize(&direct, &[mud], 1.);
    }
    if let Some(c) = f.and_then(Foundation::leveling) {
        direct = times(&direct, &c.gains(&direct));
    }
    direct
}

impl Stems {
    pub fn new(v: &Audio, p: &MixPlan, f: Option<&Foundation>, delay_ms: Option<f64>) -> Self {
        Self::from_leveled(leveled(v, p, f), f, delay_ms)
    }

    /// The same from a voice that `leveled` already returned. De-essing starts after it.
    pub fn from_leveled(mut direct: Audio, f: Option<&Foundation>, delay_ms: Option<f64>) -> Self {
        if let Some((c, spans)) = f.and_then(Foundation::deessing) {
            let mut gains = c.gains(&direct);
            if let Some(spans) = spans {
                let share = f.map_or(DEESS_WET, Foundation::deess_wet);
                for (i, g) in gains.iter_mut().enumerate() {
                    *g = (1. + share * wet(spans, i) * (f64::from(*g) - 1.)) as f32;
                }
            }
            direct = times(&direct, &gains);
        }
        let (room, echo) = match delay_ms {
            Some(ms) => thread::scope(|s| {
                let echo = s.spawn(|| echo(&direct, ms));
                (room(&direct), Some(echo.join().expect("echo")))
            }),
            None => (Audio::zeros(0), None),
        };
        Self { direct, room, echo }
    }

    /// The voice with its returns, before the tone EQ and the fader.
    pub fn mixed(&self, sends: Option<Sends>) -> Audio {
        let mut x = self.direct.clone();
        let mut add = |from: &Audio, gain: f64| {
            for (x, y) in x.0.iter_mut().zip(&from.0) {
                for (x, y) in x.iter_mut().zip(y) {
                    *x += y * gain as f32;
                }
            }
        };
        if let Some(s) = sends {
            add(&self.room, amp(s.room_db));
            if let (Some(echo), Some(db)) = (&self.echo, s.echo_db) {
                add(echo, amp(db));
            }
        }
        x
    }

    /// The finished voice, from the same time zero as the recording and half a second longer.
    pub fn voice(&self, p: &MixPlan, tone: Option<&Tone>, sends: Option<Sends>) -> Audio {
        let bands = tone.map(tone_bands).unwrap_or_default();
        equalize(&self.mixed(sends), &bands, amp(p.vocal_db + tone.map_or(0., |t| t.trim_db)))
    }

    /// The returns alone, for judging how much space was added.
    pub fn space(&self, sends: Sends) -> Audio {
        let mut x = Audio::zeros(self.direct.len());
        for (from, gain) in [(Some(&self.room), Some(sends.room_db)), (self.echo.as_ref(), sends.echo_db)] {
            let (Some(from), Some(db)) = (from, gain) else { continue };
            for (x, y) in x.0.iter_mut().zip(&from.0) {
                x.iter_mut().zip(y).for_each(|(x, y)| *x += y * amp(db) as f32);
            }
        }
        x
    }

    pub fn direct(&self) -> &Audio {
        &self.direct
    }
}
