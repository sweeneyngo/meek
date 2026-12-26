//! What meek would measure if a vocal went through a mixing chain: EQs and compressors in any order, the fader,
//! then reverb and delay sends. It is worked out from the vocal's own measurements instead of rendered audio, so a page can
//! follow a knob while it turns.

use std::borrow::Cow;
use std::f64::consts::PI;

use serde::{Deserialize, Serialize};

use crate::chain::{Chain, Does};
use crate::compare::{Band, Report, analyse, counted, response};
use crate::dsp::{Audio, FPS, HOP, N, NB, SR, T};
use crate::features::{Profile, Track, evenness, measure, offset, smooth_db, sung};
use crate::space::{ECHO_RESTS, Echoes, Rest, gaps, reverb};
use crate::stats::{db, mean32, nanmedian, percentile};
use crate::take::OVER_MUSIC;
use crate::words::Words;

const MS: usize = SR / 1000;
const PER_FRAME: usize = HOP / MS;
const REACH: usize = N / 2 / MS + 1;
pub const ATTACK_MS: f64 = 5.0;
pub const RELEASE_MS: f64 = 80.0;
const PREDELAY: usize = 2;
/// How far an echo falls before it no longer counts, in dB.
const GONE: f64 = 60.0;
/// Two repeats less than this many frames apart, half a millisecond, are at the same moment.
const SAME_MOMENT: f64 = 0.05;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Comp {
    pub threshold: f64,
    pub ratio: f64,
}

/// A reverb on its own track. `send` is how loud it is against the dry voice, `width` runs from 0 (mono) to 1.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Room {
    pub decay: f64,
    pub send: f64,
    pub high_cut: f64,
    pub low_cut: f64,
    pub width: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Repeats {
    pub ms: f64,
    pub level: f64,
    pub feedback: f64,
}

/// At this or less a send is off.
pub(crate) const SILENT: f64 = -40.0;

/// Where each one rests, and what counts for a knob that a kept chain doesn't have yet. A knob that meek doesn't know is refused,
/// or one with a letter wrong would count as one at rest.
impl Default for Comp {
    fn default() -> Comp {
        Comp {
            threshold: 0.0,
            ratio: 3.0,
        }
    }
}

impl Default for Room {
    fn default() -> Room {
        Room {
            decay: 1.5,
            send: SILENT,
            high_cut: 7000.0,
            low_cut: 200.0,
            width: 1.0,
        }
    }
}

impl Default for Repeats {
    fn default() -> Repeats {
        Repeats {
            ms: 350.0,
            level: SILENT,
            feedback: -8.0,
        }
    }
}

/// meek's own five blocks, as the page has them. `moves` are the fader's.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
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

/// How much each millisecond around a frame's centre counts towards the frame.
fn hann() -> Vec<f64> {
    (0..2 * REACH)
        .map(|j| (MS * j + MS / 2) as f64 - (REACH * MS) as f64 + (N / 2) as f64)
        .map(|n| {
            if (0.0..N as f64).contains(&n) {
                (0.5 - 0.5 * (2.0 * PI * n / N as f64).cos()).powi(2)
            } else {
                0.0
            }
        })
        .collect()
}

/// Every repeat of some echoes: how many frames after the voice it comes, and its power. Two that come at the same moment are the
/// same sound twice, so there it is their amplitudes that add up.
fn repeats(echoes: &[&Repeats]) -> Vec<(f64, f64)> {
    let mut all: Vec<(f64, f64)> = Vec::new();
    for d in echoes {
        let times = (GONE / -d.feedback).ceil().clamp(1.0, GONE) as i32;
        for k in 0..times {
            let (level, lag) = (d.level + f64::from(k) * d.feedback, f64::from(k + 1) * d.ms / 1000.0 * FPS);
            match all.iter_mut().find(|(at, _)| (at - lag).abs() < SAME_MOMENT) {
                Some((_, sum)) => *sum = 20.0 * (10f64.powf(*sum / 20.0) + 10f64.powf(level / 20.0)).log10(),
                None => all.push((lag, level)),
            }
        }
    }
    all.into_iter().map(|(lag, level)| (lag, power(level))).collect()
}

fn repeat(x: &[f64], repeats: &[(f64, f64)]) -> Vec<f64> {
    let mut out = vec![0.0; x.len()];
    for &(lag, gain) in repeats {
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
    /// The gain of each millisecond: every compressor and the volume moves, without the fader.
    pub gain: Vec<f32>,
    /// One for each compressor, in their order.
    pub meters: Vec<Meter>,
}

/// The loudest a compressor hears in each frame, and the most it takes off, in dB. One that does nothing hears just the same.
pub struct Meter {
    pub id: u32,
    pub heard: Vec<f32>,
    pub reduction: Vec<f32>,
}

/// A compressor at its place in the line. It hears the EQs before it as `tilt` and the compressors before it in `power`, which
/// is the voice's own without any. `cut` is what it takes off in dB, by the millisecond, and empty while it does nothing.
struct Stage<'a> {
    id: u32,
    tilt: Vec<f64>,
    power: Cow<'a, [f32]>,
    cut: Vec<f32>,
}

/// All that the EQs and compressors do: the power that each band keeps, and what is taken off by the millisecond, in dB.
struct Line<'a> {
    eq: [f64; NB],
    cut: Vec<f32>,
    stages: Vec<Stage<'a>>,
}

/// What the vocal's gain is doing by frame, and what of that are volume moves, in dB.
struct Ride {
    frames: Vec<f64>,
    moves: Vec<f64>,
}

/// What runs beside the voice.
enum Beside<'a> {
    Verb(Box<Verb<'a>>),
    /// All the echoes there are, as `repeats` has them.
    Echoes(Vec<(f64, f64)>),
}

/// A reverb, with the power that each band keeps on its way into it, and how much of each frame is sent there.
struct Verb<'a> {
    room: &'a Room,
    colour: [f64; NB],
    sent: Vec<f64>,
}

/// How the vocal under the settings was measured in the last check.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Checked {
    pub bleed: f64,
    pub bleed_bands: Vec<f64>,
    pub lag_ms: f64,
    pub corr: f64,
}

/// A vocal, the backing it sings over, and the original it should match, ready to try settings on.
pub struct Rig {
    voice: Track,
    power: Vec<f32>,
    window: Vec<f64>,
    inst: Track,
    /// The original voice's loudness, frame by frame.
    pub original: Vec<f32>,
    /// The original, read over the lines that count.
    pub reference: Profile,
    checked: Checked,
    /// Which of the original's phrases your voice sings too, and which of those count.
    sung: Vec<bool>,
    counts: Vec<bool>,
}

const MAGIC: &[u8; 8] = b"MEEKRIG2";
/// The mark of an older meek, whose rigs end before `Track::left`.
const OLDER: &[u8; 8] = b"MEEKRIG1";

fn put(out: &mut Vec<u8>, v: &[f32]) {
    out.extend((v.len() as u32).to_le_bytes());
    out.extend(v.iter().flat_map(|x| x.to_le_bytes()));
}

/// Takes `n` bytes off the front.
fn bite<'b>(bytes: &mut &'b [u8], n: usize) -> Option<&'b [u8]> {
    let (head, rest) = bytes.split_at_checked(n)?;
    *bytes = rest;
    Some(head)
}

fn size(bytes: &mut &[u8]) -> Option<usize> {
    let n = bite(bytes, 4)?;
    Some(u32::from_le_bytes([n[0], n[1], n[2], n[3]]) as usize)
}

fn take(bytes: &mut &[u8]) -> Option<Vec<f32>> {
    let n = size(bytes)?;
    let raw = bite(bytes, 4 * n)?;
    Some(raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

impl Rig {
    /// `voice` is `vocal` measured; both start where `inst` does.
    pub fn new(vocal: &Audio, voice: Track, inst: Track, original: Vec<f32>, reference: Profile, checked: Checked) -> Rig {
        let power = vocal.0[0]
            .chunks_exact(MS)
            .zip(vocal.0[1].chunks_exact(MS))
            .map(|(l, r)| l.iter().chain(r).map(|v| v * v).sum::<f32>() / (2 * MS) as f32)
            .collect();
        Rig {
            sung: Vec::new(),
            counts: Vec::new(),
            voice,
            power,
            window: hann(),
            inst,
            original,
            reference,
            checked,
        }
        .paired()
    }

    /// Finds the lines you sing, and reads the original over them too.
    fn paired(mut self) -> Rig {
        let (r, v, i) = (&self.reference, &self.voice, &self.inst);
        let there = sung(v, i, &r.spans, self.checked.bleed);
        let offs: Vec<f64> = r.spans.iter().zip(&r.phrases).map(|(s, p)| offset(v, i, s) - p[2]).collect();
        self.counts = counted(&offs, &there);
        self.reference = r.over(&self.counts).into_owned();
        self.sung = there;
        self
    }

    /// Everything but the audio, so a page can go on where the measuring stopped.
    pub fn to_bytes(&self) -> Result<Vec<u8>, String> {
        let about = serde_json::to_vec(&(&self.reference, &self.checked)).map_err(|e| e.to_string())?;
        let mut out = MAGIC.to_vec();
        out.extend((about.len() as u32).to_le_bytes());
        out.extend(about);
        let v = &self.voice;
        for part in [&v.k, &v.bands.concat(), &v.mid, &v.side, &v.f0, &self.power] {
            put(&mut out, part);
        }
        for part in [&self.inst.k, &self.inst.bands.concat(), &self.original, &v.left[0], &v.left[1]] {
            put(&mut out, part);
        }
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Rig, String> {
        let older = bytes.starts_with(OLDER);
        let mut rest = bytes.strip_prefix(if older { OLDER } else { MAGIC }).ok_or("not a meek rig")?;
        let about = size(&mut rest).and_then(|n| bite(&mut rest, n)).ok_or("the rig is cut short")?;
        let (reference, checked): (Profile, Checked) = serde_json::from_slice(about).map_err(|e| e.to_string())?;
        let mut next = || take(&mut rest).ok_or("the rig is cut short");
        let rows = |flat: Vec<f32>| flat.chunks_exact(NB).map(|c| std::array::from_fn(|b| c[b])).collect();
        let mut voice = Track {
            k: next()?,
            bands: rows(next()?),
            mid: next()?,
            side: next()?,
            f0: next()?,
            ..Track::default()
        };
        let power = next()?;
        let inst = Track {
            k: next()?,
            bands: rows(next()?),
            ..Track::default()
        };
        let original = next()?;
        if !older {
            voice.left = [next()?, next()?];
        }
        Ok(Rig {
            sung: Vec::new(),
            counts: Vec::new(),
            voice,
            power,
            window: hann(),
            inst,
            original,
            reference,
            checked,
        }
        .paired())
    }

    pub fn frames(&self) -> usize {
        self.voice.k.len()
    }

    /// Leaves nothing of `gain`, which has a value for every millisecond, where music from headphones is all there is in the pauses
    /// of the voice, see `take::Pauses`. A line of your own in there is a voice like any other.
    pub(crate) fn only_sung(&self, gain: &mut [f32]) {
        let level: Vec<f64> = self.power.chunks(PER_FRAME).map(|p| db(mean32(p))).collect();
        let least = percentile(&level, 95.0) - OVER_MUSIC;
        for ((gain, k), level) in gain.chunks_mut(PER_FRAME).zip(&self.voice.k).zip(level) {
            if *k == 0.0 && level < least {
                gain.fill(0.0);
            }
        }
    }

    /// Each frame's power through `gain`, over its power without it, both seen through `weight`. What sounds in a pause has no bands,
    /// see `take::Pauses`, and there it is as in the whole voice.
    fn tilt(&self, gain: &[f64; NB], weight: &[f64; NB]) -> Vec<f64> {
        let mut all = [0.0; 2];
        let mut tilt: Vec<f64> = self
            .voice
            .bands
            .iter()
            .map(|row| {
                let (mut with, mut without) = (0.0, 0.0);
                for b in 0..NB {
                    let p = f64::from(row[b]) * weight[b];
                    with += p * gain[b];
                    without += p;
                }
                all[0] += with;
                all[1] += without;
                if without > 0.0 { with / without } else { f64::NAN }
            })
            .collect();
        let usual = if all[1] > 0.0 { all[0] / all[1] } else { 1.0 };
        tilt.iter_mut().filter(|x| x.is_nan()).for_each(|x| *x = usual);
        tilt
    }

    /// Goes along the line, as far as the block `until` or to its end.
    fn line(&self, chain: &Chain, until: Option<u32>) -> Line<'_> {
        let (mut bands, mut cut, mut stages) = (Vec::new(), Vec::new(), Vec::new());
        for block in &chain.steps {
            match &block.does {
                Does::Eq { bands: more } if block.works() => bands.extend_from_slice(more),
                Does::Comp(c) => {
                    let tilt = self.tilt(&equalise(&bands), &[1.0; NB]);
                    let power = through(&self.power, &cut);
                    let own = if block.works() { reduce(&power, &tilt, c) } else { Vec::new() };
                    let id = block.id;
                    cut = added(cut, own.clone());
                    stages.push(Stage { id, tilt, power, cut: own });
                }
                _ => {}
            }
            if until == Some(block.id) {
                break;
            }
        }
        let eq = equalise(&bands);
        Line { eq, cut, stages }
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

    fn ride(&self, chain: &Chain, line: &Line, words: &[f64]) -> Ride {
        let (level, moves) = chain.level();
        let kept: Vec<f64> = line.cut.iter().map(|&g| if g < 0.0 { power(f64::from(g)) } else { 1.0 }).collect();
        let mut moves = self.moves(moves);
        moves.iter_mut().zip(words).for_each(|(all, word)| *all += word);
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
            .map(|t| power(level + moves[t]) * if kept.is_empty() { 1.0 } else { squeezed(t) })
            .collect();
        Ride { frames, moves }
    }

    /// How much of a frame's power reaches a reverb, which hears the voice in mono.
    fn heard(&self, t: usize) -> f64 {
        let (mid, side) = (f64::from(self.voice.mid[t]), f64::from(self.voice.side[t]));
        if mid + side > 0.0 { mid / (mid + side) } else { 1.0 }
    }

    /// The sends that do something, after a line whose EQs keep this much of each band.
    fn beside<'a>(&self, chain: &'a Chain, eq: &[f64; NB]) -> Vec<Beside<'a>> {
        let verb = |room: &'a Room| {
            let (colour, send) = (room.after(eq), power(room.send));
            let sent = (0..self.frames()).map(|t| send * self.heard(t)).collect();
            Verb { room, colour, sent }
        };
        let working = chain.sends.iter().filter(|b| b.works());
        let verbs = working.filter_map(|b| match &b.does {
            Does::Verb(room) => Some(Beside::Verb(Box::new(verb(room)))),
            _ => None,
        });
        let echoes = chain.echoes();
        let echoes = (!echoes.is_empty()).then(|| Beside::Echoes(repeats(&echoes)));
        verbs.chain(echoes).collect()
    }

    /// Everything the `dry` signal turns into: itself, and what each send makes of it. A reverb hears it through `wet`, which
    /// goes by the place of the send and by the frame.
    fn sum(&self, beside: &[Beside], dry: Vec<f64>, wet: impl Fn(usize, usize) -> f64) -> Vec<f64> {
        let returns = beside.iter().enumerate().map(|(i, one)| match one {
            Beside::Echoes(repeats) => repeat(&dry, repeats),
            Beside::Verb(verb) => {
                let send: Vec<f64> = verb.sent.iter().enumerate().map(|(t, sent)| sent * wet(i, t)).collect();
                wash(&send, verb.room.decay)
            }
        });
        let returns: Vec<Vec<f64>> = returns.collect();
        let mut out = dry;
        for one in returns {
            out.iter_mut().zip(one).for_each(|(o, x)| *o += x);
        }
        out
    }

    fn loudness(&self, eq: &[f64; NB], beside: &[Beside], ride: &Ride) -> Vec<f32> {
        let through = |gain: &[f64; NB]| -> Vec<f64> {
            let tilt = self.tilt(gain, &T.k_band);
            (0..self.frames())
                .map(|t| f64::from(self.voice.k[t]) * ride.frames[t] * tilt[t])
                .collect()
        };
        let wet = into_each(beside, through);
        self.sum(beside, through(eq), |i, t| wet[i][t]).iter().map(|&x| x as f32).collect()
    }

    pub fn play<'a>(&self, chain: impl Into<Cow<'a, Chain>>) -> Take {
        let chain = chain.into();
        self.evened(&chain, &[])
    }

    /// The same with `words` as more volume moves, in dB by the frame, see `words::Words`.
    pub fn evened(&self, chain: &Chain, words: &[f64]) -> Take {
        let n = self.frames();
        let line = self.line(chain, None);
        let (eq, ride, beside) = (line.eq, self.ride(chain, &line, words), self.beside(chain, &line.eq));
        let mut bands = vec![[0f32; NB]; n];
        for b in 0..NB {
            let raw = |t: usize| f64::from(self.voice.bands[t][b]) * ride.frames[t];
            let kept: Vec<f64> = beside.iter().map(|one| one.kept(b)).collect();
            let all = self.sum(&beside, (0..n).map(|t| raw(t) * eq[b]).collect(), |i, t| raw(t) * kept[i]);
            bands.iter_mut().zip(all).for_each(|(row, x)| row[b] = x as f32);
        }
        let tilt = self.tilt(&eq, &[1.0; NB]);
        let wet = into_each(&beside, |colour| self.tilt(colour, &[1.0; NB]));
        let side_of = |width: f64| width * width / (1.0 + width * width);
        let sides: Vec<f64> = beside.iter().map(|one| side_of(one.width())).collect();
        let across = |part: &[f32], share: &dyn Fn(f64) -> f64| -> Vec<f32> {
            let dry = (0..n).map(|t| f64::from(part[t]) * ride.frames[t] * tilt[t]).collect();
            let both = |i: usize, t: usize| f64::from(self.voice.mid[t] + self.voice.side[t]) * ride.frames[t] * wet[i][t];
            let all = self.sum(&beside, dry, |i, t| both(i, t) * share(sides[i]));
            all.iter().map(|&x| x as f32).collect()
        };
        let gain = (0..self.power.len())
            .map(|j| {
                let squeezed = f64::from(line.cut.get(j).copied().unwrap_or(0.0));
                let at = j as f64 / PER_FRAME as f64;
                let (t, part) = ((at as usize).min(n - 1), at.fract());
                let moved = ride.moves[t] * (1.0 - part) + ride.moves[(t + 1).min(n - 1)] * part;
                10f64.powf((squeezed + moved) / 20.0) as f32
            })
            .collect();
        let frame = |t: usize| (t * PER_FRAME).saturating_sub(PER_FRAME / 2)..(t * PER_FRAME + PER_FRAME / 2).min(self.power.len());
        let meter = |stage: &Stage| {
            let loudest = |t: usize| frame(t).map(|j| stage.power[j]).fold(0.0, f32::max);
            let deepest = |t: usize| frame(t).filter_map(|j| stage.cut.get(j).copied()).fold(0.0, f32::min);
            Meter {
                id: stage.id,
                heard: (0..n).map(|t| db(f64::from(loudest(t)) * stage.tilt[t]) as f32).collect(),
                reduction: (0..n).map(deepest).collect(),
            }
        };
        Take {
            meters: line.stages.iter().map(meter).collect(),
            track: Track {
                k: self.loudness(&eq, &beside, &ride),
                bands,
                mid: across(&self.voice.mid, &|side| 1.0 - side),
                side: across(&self.voice.side, &|side| side),
                f0: self.voice.f0.clone(),
                left: self.voice.left.clone(),
            },
            gain,
        }
    }

    /// Your voice after some settings, line by line too.
    pub fn measure(&self, take: &Take) -> Result<Profile, String> {
        Ok(self.read(take)?.with_lines(&take.track, &self.inst))
    }

    /// The same without its lines, for whoever only goes by all of them together. It takes about half as long.
    pub fn read(&self, take: &Take) -> Result<Profile, String> {
        let c = &self.checked;
        let original = (&self.reference, self.counts.clone());
        let read = measure(&take.track, &self.inst, c.bleed, Some(c.bleed_bands.clone()), Some(original))?;
        // Which lines count is up to the report, as it is in a check.
        Ok(Profile {
            sung: self.sung.clone(),
            ..read
        })
    }

    /// The original's phrases, and whether your voice sings them.
    pub(crate) fn lines(&self) -> Vec<([usize; 3], bool)> {
        self.reference.spans.iter().copied().zip(self.sung.iter().copied()).collect()
    }

    /// The phrases your voice sings that count.
    fn voiced(&self) -> Vec<[usize; 3]> {
        let all = self.reference.spans.iter().zip(&self.counts);
        all.filter(|(_, sung)| **sung).map(|(span, _)| *span).collect()
    }

    pub fn compare(&self, yours: &Profile) -> Report {
        analyse(&self.reference, yours, None, 0, self.checked.lag_ms, self.checked.corr)
    }

    pub fn report<'a>(&self, chain: impl Into<Cow<'a, Chain>>) -> Result<Report, String> {
        Ok(self.compare(&self.measure(&self.play(chain))?))
    }

    /// A report without what only one part has: no setting changes that, and it takes the longest.
    pub(crate) fn whole(&self, chain: &Chain) -> Result<Report, String> {
        Ok(self.compare(&self.read(&self.play(chain))?))
    }

    /// The loudness alone, for those who ask nothing else.
    fn loud(&self, chain: &Chain) -> Vec<f32> {
        let line = self.line(chain, None);
        self.loudness(&line.eq, &self.beside(chain, &line.eq), &self.ride(chain, &line, &[]))
    }

    /// What evens out the words that you sing, once they went through `chain`.
    pub(crate) fn words(&self, chain: &Chain) -> Words {
        Words::of(&self.original, &self.loud(chain), &self.lines())
    }

    pub(crate) fn evenness(&self, chain: &Chain) -> f64 {
        evenness(&smooth_db(&self.loud(chain)), &self.voiced())
    }

    /// The deepest some compressors go together on loud words: the 98th percentile, in dB.
    pub(crate) fn dip(&self, chain: &Chain, ids: &[u32]) -> f64 {
        let stages = self.line(chain, ids.last().copied()).stages;
        let ours = stages.into_iter().filter(|stage| ids.contains(&stage.id)).map(|stage| stage.cut);
        let mut dips = ours.reduce(added).unwrap_or_default();
        dips.sort_unstable_by(f32::total_cmp);
        dips.get(dips.len() / 50).map_or(0.0, |&d| -f64::from(d))
    }

    /// The voice's loud peaks as a compressor hears them, in dB: where its threshold starts to do something.
    pub(crate) fn peak(&self, chain: &Chain, id: u32) -> f64 {
        let Some(Stage { tilt, power, .. }) = self.line(chain, Some(id)).stages.pop() else {
            return -60.0;
        };
        let mut p: Vec<f64> = power.iter().enumerate().map(|(j, &p)| f64::from(p) * tilt[j / PER_FRAME]).collect();
        p.sort_unstable_by(f64::total_cmp);
        p.get(p.len() * 995 / 1000).map_or(-60.0, |&p| db(p))
    }

    /// Whether some of the original's lines don't count, and hardly any rests are left to hear yours in.
    pub(crate) fn hardly_begun(&self) -> bool {
        self.counts.contains(&false) && self.rests().len() < ECHO_RESTS
    }

    /// The rests of the original after the lines you sing.
    pub(crate) fn rests(&self) -> Vec<Rest> {
        gaps(&self.reference.spans, &self.counts, self.frames())
    }

    /// Reverb level, floor, decay, highs, lows and width, as `Space` keeps them.
    pub(crate) fn tails(&self, track: &Track) -> [f64; 6] {
        reverb(track, &self.inst, &self.rests(), self.checked.bleed, &self.checked.bleed_bands)
    }

    /// Leaves only what the room adds to `bare` in the rests of `track`. For a voice that is dry by itself: what
    /// else is there is the noise of its recording.
    pub(crate) fn hush(&self, track: &mut Track, bare: &Track) {
        let less = |x: &mut f32, y: f32| *x = (*x - y).max(0.0);
        for t in self.rests().into_iter().flat_map(|(_, end, next)| end..next) {
            less(&mut track.k[t], bare.k[t]);
            less(&mut track.mid[t], bare.mid[t]);
            less(&mut track.side[t], bare.side[t]);
            track.bands[t].iter_mut().zip(bare.bands[t]).for_each(|(x, y)| less(x, y));
        }
    }

    /// How loud the echo that comes `ms` after the voice is, and how much it falls. All that is in the rests counts for it. Not the
    /// one at the time that sounds strongest: from one setting to the next, that can jump to twice the echo's own.
    pub(crate) fn echo_at(&self, chain: &Chain, ms: f64) -> [f64; 2] {
        let track = Track {
            k: self.loud(chain),
            ..Track::default()
        };
        let heard = Echoes::of(&track);
        let all: Vec<[f64; 4]> = self.rests().into_iter().map(|rest| heard.at(rest, ms / 1000.0)).collect();
        [2, 3].map(|n| nanmedian(&all.iter().map(|one| one[n]).collect::<Vec<_>>()))
    }
}

/// What two compressors take off together, in dB. One that does nothing has nothing to add.
fn added(mut a: Vec<f32>, b: Vec<f32>) -> Vec<f32> {
    if a.is_empty() {
        return b;
    }
    a.iter_mut().zip(b).for_each(|(sum, x)| *sum += x);
    a
}

/// The voice's power by the millisecond once `cut` is taken off, in dB.
fn through<'a>(power_in: &'a [f32], cut: &[f32]) -> Cow<'a, [f32]> {
    if cut.is_empty() {
        return Cow::Borrowed(power_in);
    }
    let kept = power_in.iter().zip(cut).map(|(&p, &g)| (f64::from(p) * power(f64::from(g))) as f32);
    Cow::Owned(kept.collect())
}

/// What a compressor takes off by the millisecond, in dB.
fn reduce(heard: &[f32], tilt: &[f64], c: &Comp) -> Vec<f32> {
    let [attack, release] = [ATTACK_MS, RELEASE_MS].map(|ms| (-1.0 / ms).exp());
    let (slope, open) = (1.0 - 1.0 / c.ratio, power(c.threshold));
    let mut now = 0.0;
    heard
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

/// What `of` says about the way into each reverb, at the place of its send. An echo has none of its own.
fn into_each(beside: &[Beside], of: impl Fn(&[f64; NB]) -> Vec<f64>) -> Vec<Vec<f64>> {
    let each = beside.iter().map(|one| match one {
        Beside::Verb(verb) => of(&verb.colour),
        Beside::Echoes(_) => Vec::new(),
    });
    each.collect()
}

impl Beside<'_> {
    fn kept(&self, band: usize) -> f64 {
        match self {
            Beside::Verb(verb) => verb.colour[band],
            Beside::Echoes(_) => 0.0,
        }
    }

    fn width(&self) -> f64 {
        match self {
            Beside::Verb(verb) => verb.room.width,
            Beside::Echoes(_) => 0.0,
        }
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
