//! What meek would measure if a vocal went through a mixing chain: EQ, compressor, fader, then reverb and
//! delay sends. It is worked out from the vocal's own measurements instead of rendered audio, so a page can
//! follow a knob while it turns.

use std::f64::consts::PI;

use serde::{Deserialize, Serialize};

use crate::compare::{Band, Report, analyse, response};
use crate::dsp::{Audio, FPS, HOP, N, NB, SR, T};
use crate::features::{Profile, Track, evenness, measure, smooth_db, track};
use crate::space::{echo, reverb};
use crate::stats::db;

const MS: usize = SR / 1000;
const PER_FRAME: usize = HOP / MS;
const REACH: usize = N / 2 / MS + 1;
pub const ATTACK_MS: f64 = 5.0;
pub const RELEASE_MS: f64 = 80.0;
const PREDELAY: usize = 2;
const REPEATS: i32 = 8;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Comp {
    pub threshold: f64,
    pub ratio: f64,
}

/// A reverb on its own track. `send` is how loud it is against the dry voice, `width` runs from 0 (mono) to 1.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Room {
    pub decay: f64,
    pub send: f64,
    pub high_cut: f64,
    pub low_cut: f64,
    pub width: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Repeats {
    pub ms: f64,
    pub level: f64,
    pub feedback: f64,
}

/// `moves` are volume automation: start and end in seconds, and dB. Where two overlap, the later one counts.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Settings {
    pub eq: Vec<Band>,
    pub comp: Option<Comp>,
    pub room: Option<Room>,
    pub delay: Option<Repeats>,
    pub level: f64,
    pub moves: Vec<[f64; 3]>,
}

fn power(x: f64) -> f64 {
    10f64.powf(x / 10.0)
}

/// Power kept at `f` by a gentle (6 dB per octave) filter: as a high cut, and as a low cut.
fn one_pole(corner: f64, f: f64) -> [f64; 2] {
    let keep = (-2.0 * PI * corner / SR as f64).exp();
    let c = (2.0 * PI * f / SR as f64).cos();
    let den = 1.0 - 2.0 * keep * c + keep * keep;
    [(1.0 - keep).powi(2) / den, keep * keep * (2.0 - 2.0 * c) / den]
}

pub fn high_cut(corner: f64) -> [f64; NB] {
    T.centers.map(|f| one_pole(corner, f)[0])
}

pub fn low_cut(corner: f64) -> [f64; NB] {
    T.centers.map(|f| one_pole(corner, f)[1])
}

/// The reverb as sound: decaying stereo noise whose energy is 1 before its cuts, 20 ms after the voice.
pub fn impulse(room: &Room) -> [Vec<f32>; 2] {
    let len = (SR as f64 * (3.0 * room.decay).clamp(0.3, 6.0)) as usize;
    let start = PREDELAY * HOP;
    let mut seed = 0x9E37_79B9u32;
    let mut noise = || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        f64::from(seed) / f64::from(u32::MAX) * 2.0 - 1.0
    };
    let [high, low] = [room.high_cut, room.low_cut].map(|f| 1.0 - (-2.0 * PI * f / SR as f64).exp());
    let mut energy = 0.0;
    let mut out = [vec![0f64; len], vec![0f64; len]];
    let mut state = [[0f64; 2]; 2];
    for s in start..len {
        let fade = (-6.91 * s as f64 / SR as f64 / room.decay).exp();
        let (mid, side) = (noise() * fade, noise() * fade * room.width);
        for (c, x) in [mid + side, mid - side].into_iter().enumerate() {
            energy += x * x / 2.0;
            state[c][0] += high * (x - state[c][0]);
            state[c][1] += low * (state[c][0] - state[c][1]);
            out[c][s] = state[c][0] - state[c][1];
        }
    }
    let scale = 1.0 / energy.max(1e-12).sqrt();
    out.map(|ch| ch.iter().map(|v| (v * scale) as f32).collect())
}

/// How a reverb's energy follows its input, frame by frame.
fn wash(x: &[f64], decay: f64) -> Vec<f64> {
    let keep = (-2.0 * 6.91 / FPS / decay).exp();
    let at = |t: usize| {
        t.checked_sub(PREDELAY)
            .map_or(0.0, |u| (x[u] + if u > 0 { x[u - 1] } else { 0.0 }) / 2.0)
    };
    let mut now = 0.0;
    (0..x.len())
        .map(|t| {
            now = keep * now + (1.0 - keep) * at(t);
            now
        })
        .collect()
}

fn repeat(x: &[f64], d: &Repeats) -> Vec<f64> {
    let mut out = vec![0.0; x.len()];
    for k in 0..REPEATS {
        let (gain, lag) = (power(d.level + f64::from(k) * d.feedback), f64::from(k + 1) * d.ms / 1000.0 * FPS);
        let (whole, part) = (lag.floor() as usize, lag.fract());
        for t in whole + 1..x.len() {
            out[t] += gain * ((1.0 - part) * x[t - whole] + part * x[t - whole - 1]);
        }
    }
    out
}

/// A vocal played through some settings.
pub struct Take {
    pub track: Track,
    /// What the compressor takes off each millisecond, in dB (0 or less).
    pub reduction: Vec<f32>,
    /// The gain of each millisecond: the compressor and the volume moves, without the fader.
    pub gain: Vec<f32>,
}

/// What the vocal's gain is doing, by frame and by millisecond.
struct Ride {
    frames: Vec<f64>,
    reduction: Vec<f32>,
    moves: Vec<f64>,
}

/// How the vocal under the settings was measured in the last check.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Checked {
    pub bleed: f64,
    pub bleed_bands: Vec<f64>,
    pub lag_ms: f64,
    pub corr: f64,
}

pub struct Rig {
    voice: Track,
    power: Vec<f32>,
    window: Vec<f64>,
    inst: Track,
    pub reference: Profile,
    checked: Checked,
}

impl Rig {
    pub fn new(vocal: &Audio, inst: Track, reference: Profile, checked: Checked) -> Rig {
        let power = vocal.0[0]
            .chunks_exact(MS)
            .zip(vocal.0[1].chunks_exact(MS))
            .map(|(l, r)| l.iter().chain(r).map(|v| v * v).sum::<f32>() / (2 * MS) as f32)
            .collect();
        let window = (0..2 * REACH)
            .map(|j| (MS * j + MS / 2) as f64 - (REACH * MS) as f64 + (N / 2) as f64)
            .map(|n| {
                if (0.0..N as f64).contains(&n) {
                    (0.5 - 0.5 * (2.0 * PI * n / N as f64).cos()).powi(2)
                } else {
                    0.0
                }
            })
            .collect();
        Rig {
            voice: track(vocal, true),
            power,
            window,
            inst,
            reference,
            checked,
        }
    }

    pub fn frames(&self) -> usize {
        self.voice.k.len()
    }

    /// Each frame's power through `gain`, over its power without it, both seen through `weight`.
    fn tilt(&self, gain: &[f64; NB], weight: &[f64; NB]) -> Vec<f64> {
        self.voice
            .bands
            .iter()
            .map(|row| {
                let (mut with, mut without) = (0.0, 0.0);
                for b in 0..NB {
                    let p = f64::from(row[b]) * weight[b];
                    with += p * gain[b];
                    without += p;
                }
                if without > 0.0 { with / without } else { 1.0 }
            })
            .collect()
    }

    fn reduce(&self, eq: &[f64; NB], c: &Comp) -> Vec<f32> {
        let tilt = self.tilt(eq, &[1.0; NB]);
        let [attack, release] = [ATTACK_MS, RELEASE_MS].map(|ms| (-1.0 / ms).exp());
        let (slope, open) = (1.0 - 1.0 / c.ratio, power(c.threshold));
        let mut now = 0.0;
        self.power
            .iter()
            .enumerate()
            .map(|(j, &p)| {
                let p = f64::from(p) * tilt[((j + PER_FRAME / 2) / PER_FRAME).min(tilt.len() - 1)];
                let want = if p > open { (c.threshold - db(p)) * slope } else { 0.0 };
                let hold = if want < now { attack } else { release };
                now = hold * now + (1.0 - hold) * want;
                if now > -0.01 {
                    now = 0.0;
                }
                now as f32
            })
            .collect()
    }

    /// Volume automation in dB per frame, with its corners rounded over 50 ms.
    fn moves(&self, moves: &[[f64; 3]]) -> Vec<f64> {
        let n = self.frames();
        let mut steps = vec![0.0; n];
        for &[a, b, gain] in moves {
            let [a, b] = [a, b].map(|s| ((s * FPS) as usize).min(n));
            steps[a..b.max(a)].fill(gain);
        }
        (0..n)
            .map(|t| {
                let near = &steps[t.saturating_sub(2)..(t + 3).min(n)];
                near.iter().sum::<f64>() / near.len() as f64
            })
            .collect()
    }

    fn ride(&self, s: &Settings, eq: &[f64; NB]) -> Ride {
        let reduction = s.comp.as_ref().map_or_else(Vec::new, |c| self.reduce(eq, c));
        let kept: Vec<f64> = reduction.iter().map(|&g| if g < 0.0 { power(f64::from(g)) } else { 1.0 }).collect();
        let moves = self.moves(&s.moves);
        let squeezed = |t: usize| {
            let (mut with, mut without) = (0.0, 0.0);
            for (i, w) in self.window.iter().enumerate() {
                if let Some(j) = (t * PER_FRAME + i).checked_sub(REACH).filter(|&j| j < kept.len()) {
                    let p = w * f64::from(self.power[j]);
                    with += p * kept[j];
                    without += p;
                }
            }
            if without > 0.0 { with / without } else { 1.0 }
        };
        let frames = (0..self.frames())
            .map(|t| power(s.level + moves[t]) * if kept.is_empty() { 1.0 } else { squeezed(t) })
            .collect();
        Ride { frames, reduction, moves }
    }

    /// How much of a frame's power reaches a reverb, which hears the voice in mono.
    fn heard(&self, t: usize) -> f64 {
        let (mid, side) = (f64::from(self.voice.mid[t]), f64::from(self.voice.side[t]));
        if mid + side > 0.0 { mid / (mid + side) } else { 1.0 }
    }

    /// Everything the dry signal `x` turns into: itself, its reverb and its repeats.
    fn sum(&self, s: &Settings, dry: Vec<f64>, wet: impl Fn(usize) -> f64) -> Vec<f64> {
        let mut out = dry;
        let repeats = s.delay.as_ref().map(|d| repeat(&out, d));
        if let Some(room) = &s.room {
            let send: Vec<f64> = (0..out.len()).map(|t| power(room.send) * self.heard(t) * wet(t)).collect();
            out.iter_mut().zip(wash(&send, room.decay)).for_each(|(o, w)| *o += w);
        }
        if let Some(repeats) = repeats {
            out.iter_mut().zip(repeats).for_each(|(o, r)| *o += r);
        }
        out
    }

    fn loudness(&self, s: &Settings, eq: &[f64; NB], ride: &Ride) -> Vec<f32> {
        let through = |gain: &[f64; NB]| -> Vec<f64> {
            let tilt = self.tilt(gain, &T.k_band);
            (0..self.frames())
                .map(|t| f64::from(self.voice.k[t]) * ride.frames[t] * tilt[t])
                .collect()
        };
        let wet = s.room.as_ref().map_or_else(Vec::new, |room| through(&room.after(eq)));
        self.sum(s, through(eq), |t| wet[t]).iter().map(|&x| x as f32).collect()
    }

    pub fn play(&self, s: &Settings) -> Take {
        let (eq, n) = (equalise(&s.eq), self.frames());
        let ride = self.ride(s, &eq);
        let mut bands = vec![[0f32; NB]; n];
        let colour = s.room.as_ref().map_or(eq, |room| room.after(&eq));
        for b in 0..NB {
            let raw = |t: usize| f64::from(self.voice.bands[t][b]) * ride.frames[t];
            let all = self.sum(s, (0..n).map(|t| raw(t) * eq[b]).collect(), |t| raw(t) * colour[b]);
            bands.iter_mut().zip(all).for_each(|(row, x)| row[b] = x as f32);
        }
        let (tilt, wet) = (self.tilt(&eq, &[1.0; NB]), self.tilt(&colour, &[1.0; NB]));
        let side_of = |width: f64| width * width / (1.0 + width * width);
        let across = |part: &[f32], wet_share: f64| -> Vec<f32> {
            let dry = (0..n).map(|t| f64::from(part[t]) * ride.frames[t] * tilt[t]).collect();
            let both = |t: usize| f64::from(self.voice.mid[t] + self.voice.side[t]) * ride.frames[t] * wet[t];
            self.sum(s, dry, |t| both(t) * wet_share).iter().map(|&x| x as f32).collect()
        };
        let side = s.room.as_ref().map_or(0.0, |room| side_of(room.width));
        let gain = (0..self.power.len())
            .map(|j| {
                let squeezed = f64::from(ride.reduction.get(j).copied().unwrap_or(0.0));
                let at = j as f64 / PER_FRAME as f64;
                let (t, part) = ((at as usize).min(n - 1), at.fract());
                let moved = ride.moves[t] * (1.0 - part) + ride.moves[(t + 1).min(n - 1)] * part;
                10f64.powf((squeezed + moved) / 20.0) as f32
            })
            .collect();
        Take {
            track: Track {
                k: self.loudness(s, &eq, &ride),
                bands,
                mid: across(&self.voice.mid, 1.0 - side),
                side: across(&self.voice.side, side),
                f0: self.voice.f0.clone(),
            },
            reduction: ride.reduction,
            gain,
        }
    }

    pub fn measure(&self, take: &Take) -> Result<Profile, String> {
        let c = &self.checked;
        measure(
            &take.track,
            &self.inst,
            c.bleed,
            Some(c.bleed_bands.clone()),
            Some(self.reference.spans.clone()),
        )
    }

    pub fn compare(&self, yours: &Profile) -> Report {
        analyse(&self.reference, yours, None, 0, self.checked.lag_ms, self.checked.corr)
    }

    pub fn report(&self, s: &Settings) -> Result<Report, String> {
        Ok(self.compare(&self.measure(&self.play(s))?))
    }

    pub(crate) fn evenness(&self, s: &Settings) -> f64 {
        let eq = equalise(&s.eq);
        let ride = self.ride(s, &eq);
        evenness(&smooth_db(&self.loudness(s, &eq, &ride)), &self.reference.spans)
    }

    /// The deepest the compressor goes on loud words: its 98th percentile, in dB.
    pub(crate) fn dip(&self, s: &Settings) -> f64 {
        let mut dips = s.comp.as_ref().map_or_else(Vec::new, |c| self.reduce(&equalise(&s.eq), c));
        dips.sort_unstable_by(f32::total_cmp);
        dips.get(dips.len() / 50).map_or(0.0, |&d| -f64::from(d))
    }

    /// The voice's loud peaks after EQ, in dB: where a threshold starts to do something.
    pub(crate) fn peak(&self, eq: &[Band]) -> f64 {
        let tilt = self.tilt(&equalise(eq), &[1.0; NB]);
        let mut p: Vec<f64> = self
            .power
            .iter()
            .enumerate()
            .map(|(j, &p)| f64::from(p) * tilt[j / PER_FRAME])
            .collect();
        p.sort_unstable_by(f64::total_cmp);
        p.get(p.len() * 995 / 1000).map_or(-60.0, |&p| db(p))
    }

    /// Reverb level, floor, decay, highs, lows and width, as `Space` keeps them.
    pub(crate) fn tails(&self, s: &Settings) -> [f64; 6] {
        let (track, c) = (self.play(s).track, &self.checked);
        reverb(&track, &self.inst, &self.reference.spans, c.bleed, &c.bleed_bands)
    }

    pub(crate) fn echoes(&self, s: &Settings) -> [f64; 3] {
        let eq = equalise(&s.eq);
        let k = self.loudness(s, &eq, &self.ride(s, &eq));
        echo(&Track { k, ..Track::default() }, &self.reference.spans)
    }
}

impl Room {
    fn after(&self, eq: &[f64; NB]) -> [f64; NB] {
        let (high, low) = (high_cut(self.high_cut), low_cut(self.low_cut));
        std::array::from_fn(|b| eq[b] * high[b] * low[b])
    }
}

fn equalise(bands: &[Band]) -> [f64; NB] {
    let mut total = [0.0; NB];
    for band in bands {
        total.iter_mut().zip(response(band)).for_each(|(t, r)| *t += r);
    }
    total.map(power)
}
