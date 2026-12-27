//! What meek would measure if a vocal went through a mixing chain: EQs and compressors in any order, the fader,
//! then reverb and delay sends. It is worked out from the vocal's own measurements instead of rendered audio, so a page can
//! follow a knob while it turns.

use std::borrow::Cow;
use std::cell::OnceCell;
use std::f64::consts::PI;
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};

use crate::chain::{Block, Chain, Does};
use crate::compare::{Band, Heard, Report, counted, delay, report, response};
use crate::dsp::{Audio, FPS, HOP, N, NB, SR, T};
use crate::features::{Profile, Track, evenness, measure, offset, smooth_db, sung};
use crate::gaps::{Repeat, Whole};
use crate::heard::Behind;
use crate::parts::Echoing;
use crate::places::{Places, stretches};
use crate::space::{ECHO_RESTS, Echoes, Rest, gaps, reverb};
use crate::stats::{db, mean32, nanmedian, percentile};
use crate::take::OVER_MUSIC;
use crate::tone::Once;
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

/// The reverb as sound: decaying stereo noise whose energy is 1 before its cuts, 20 ms after the voice. Two reverbs of the same
/// noise would add up as one sound, 3 dB louder than two, so each `seed` has a noise of its own.
pub fn impulse(room: &Room, seed: u32) -> [Vec<f32>; 2] {
    let len = (SR as f64 * (3.0 * room.decay).clamp(0.3, 6.0)) as usize;
    let start = PREDELAY * HOP;
    // An odd number times an odd one is never 0, which would be silence.
    let mut seed = 0x9E37_79B9u32.wrapping_mul(seed.wrapping_mul(2).wrapping_add(1));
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
    pub(crate) behind: Behind,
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

/// The power that each band keeps, in each place of a chain.
type Colour = Vec<[f64; NB]>;

/// All that the EQs and compressors do: what the bands keep, and what is taken off by the millisecond, in dB.
struct Line<'a> {
    eq: Colour,
    cut: Vec<f32>,
    stages: Vec<Stage<'a>>,
}

/// What the vocal's gain is doing by frame, and what of that are volume moves, in dB. How much further up the fader is in a part
/// than in the song counts as one.
struct Ride {
    frames: Vec<f64>,
    moves: Vec<f64>,
}

/// What runs beside the voice.
enum Beside<'a> {
    Verb(Box<Verb<'a>>),
    /// All the echoes that there are at one time, as `repeats` has them, and in which places that is.
    Echoes(Vec<(f64, f64)>, Vec<bool>),
}

/// A reverb, with what the bands keep on their way into it, and how much of each frame is sent there: nothing in a part that has
/// other values for it.
struct Verb<'a> {
    room: &'a Room,
    colour: Colour,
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

/// The same in a rig's bytes, with meek's own EQ if there is one. That has a name because an older meek passes over names it
/// doesn't know, and so still opens the rig.
#[derive(Serialize, Deserialize)]
struct Kept {
    #[serde(flatten)]
    checked: Checked,
    #[serde(skip_serializing_if = "Option::is_none")]
    has: Option<Vec<Band>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    gaps: Option<Whole>,
}

/// A vocal, the backing it sings over, and the original it should match, ready to try settings on. What is the same for every
/// part of the song is shared, so a rig that listens to one part is a small thing.
#[derive(Clone)]
pub struct Rig {
    voice: Arc<Track>,
    power: Arc<Vec<f32>>,
    window: Arc<Vec<f64>>,
    inst: Arc<Track>,
    /// The original voice's loudness, frame by frame.
    pub original: Vec<f32>,
    /// The original, read over the lines that count.
    pub reference: Profile,
    checked: Checked,
    /// Which of the original's phrases your voice sings too, and which of those count.
    sung: Vec<bool>,
    counts: Vec<bool>,
    /// meek's own EQ, if the vocal was rendered with meek's settings.
    has: Option<Vec<Band>>,
    /// What the gaps between the words say about the vocal as it was dropped.
    gaps: Option<Whole>,
    /// What there is to say about the tone, once somebody has asked. Another rig for the same lines shares it.
    once: Arc<OnceLock<Once>>,
    /// The part of the song that it listens to, if not to all of it.
    pub(crate) part: Option<String>,
    /// The frames that a compressor is set by: not those of a part that has no line here. None for all of them.
    ears: Option<Vec<bool>>,
    /// Which parts of the original echo, once someone has asked.
    echoing: OnceLock<Echoing>,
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
        Rig::of([voice, inst], power, original, reference, checked)
    }

    fn of([voice, inst]: [Track; 2], power: Vec<f32>, original: Vec<f32>, reference: Profile, checked: Checked) -> Rig {
        Rig {
            sung: Vec::new(),
            counts: Vec::new(),
            has: None,
            gaps: None,
            once: Arc::default(),
            part: None,
            ears: None,
            echoing: OnceLock::new(),
            voice: Arc::new(voice),
            power: Arc::new(power),
            window: Arc::new(hann()),
            inst: Arc::new(inst),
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

    /// The same, listening only to the lines of one part. The whole vocal still goes through every chain.
    pub fn within(&self, part: &str) -> Result<Rig, String> {
        let song = &self.reference;
        if !song.sections.iter().any(|s| s.2 == part) {
            let mut has: Vec<&str> = Vec::new();
            for s in &song.sections {
                if !has.contains(&s.2.as_str()) {
                    has.push(&s.2);
                }
            }
            return Err(format!("this song has no part called {part}. It has {}", has.join(", ")));
        }
        let lines = self.lines_in(Some(part));
        if !lines.contains(&true) {
            return Err(format!("you sing no line in {part}"));
        }
        Ok(Rig {
            part: Some(part.into()),
            ..self.over(&lines)
        })
    }

    /// The lines of one part that count, or those that are in no part.
    pub(crate) fn lines_in(&self, part: Option<&str>) -> Vec<bool> {
        let lines = self.counts.iter().enumerate();
        lines.map(|(p, counts)| *counts && self.reference.part_of(p) == part).collect()
    }

    /// The parts that have a line that counts, in the song's order. None stands for the lines that are in no part.
    pub(crate) fn parts(&self) -> Vec<Option<&str>> {
        let mut out = Vec::new();
        for part in (0..self.counts.len())
            .filter(|&p| self.counts[p])
            .map(|p| self.reference.part_of(p))
        {
            if !out.contains(&part) {
                out.push(part);
            }
        }
        out
    }

    /// How many lines the original has, whether they count or not.
    pub(crate) fn count_of_lines(&self) -> usize {
        self.counts.len()
    }

    /// Which parts of the original echo.
    pub(crate) fn echoing(&self) -> &Echoing {
        self.echoing.get_or_init(|| Echoing::of(self))
    }

    /// The same, listening only to some of the lines that count. Where the original echoes in only some of its parts, what it has in
    /// these lines goes by their own rests: the song as a whole may not show it.
    pub(crate) fn over(&self, lines: &[bool]) -> Rig {
        if self.counts == lines {
            return self.clone();
        }
        let song = &self.reference;
        let mut reference = song.over(lines).into_owned();
        if let Some([time, level, feedback]) = self.echoing().over(self, lines) {
            let space = &mut reference.space;
            (space.delay, space.delay_level, space.delay_feedback) = (time, level, feedback);
        }
        // The gaps speak for the song as a whole, and these lines may have a space of their own.
        reference.space.whole = None;
        let here = |name: &str| (0..lines.len()).any(|p| lines[p] && song.part_of(p) == Some(name));
        let away: Vec<String> = song.sections.iter().map(|s| s.2.clone()).filter(|name| !here(name)).collect();
        let mut ears = vec![true; self.frames()];
        for ([start, end], _) in stretches(song, &away) {
            let [a, b] = [start, end].map(|s| ((s * FPS).round() as usize).min(ears.len()));
            ears[a..b.max(a)].fill(false);
        }
        Rig {
            reference,
            sung: lines.to_vec(),
            counts: lines.to_vec(),
            ears: Some(ears),
            // Other lines have another tone.
            once: OnceLock::new().into(),
            ..self.clone()
        }
    }

    /// The original's voice, as far as an echo is found by it.
    pub(crate) fn theirs(&self) -> Track {
        Track {
            k: self.original.clone(),
            ..Track::default()
        }
    }

    /// Everything but the audio, so a page can go on where the measuring stopped.
    pub fn to_bytes(&self) -> Result<Vec<u8>, String> {
        let kept = Kept {
            checked: self.checked.clone(),
            has: self.has.clone(),
            gaps: self.gaps.clone(),
        };
        let about = serde_json::to_vec(&(&self.reference, kept)).map_err(|e| e.to_string())?;
        let mut out = MAGIC.to_vec();
        out.extend((about.len() as u32).to_le_bytes());
        out.extend(about);
        let v = &self.voice;
        for part in [&v.k, &v.bands.concat(), &v.mid, &v.side, &v.f0, &*self.power] {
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
        let (reference, kept): (Profile, Kept) = serde_json::from_slice(about).map_err(|e| e.to_string())?;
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
        let rig = Rig::of([voice, inst], power, original, reference, kept.checked);
        Ok(rig.with_eq(kept.has).with_gaps(kept.gaps))
    }

    pub fn frames(&self) -> usize {
        self.voice.k.len()
    }

    /// What holds where when this voice goes through a chain.
    pub fn places(&self, chain: &Chain) -> Places {
        Places::of(chain, &self.reference, self.frames())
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
    /// see `take::Pauses`, and there it is as the whole voice would be in that place.
    fn tilt(&self, places: &Places, gain: &[[f64; NB]], weight: &[f64; NB]) -> Vec<f64> {
        let both = |place: usize, t: usize| {
            let (row, gain) = (&self.voice.bands[t], &gain[place]);
            let (mut with, mut without) = (0.0, 0.0);
            for b in 0..NB {
                let p = f64::from(row[b]) * weight[b];
                with += p * gain[b];
                without += p;
            }
            [with, without]
        };
        let usual: Vec<OnceCell<f64>> = vec![OnceCell::new(); gain.len()];
        let in_all = |place: usize| {
            let all = (0..self.frames()).map(|t| both(place, t));
            let [with, without] = all.fold([0.0; 2], |sum, one| [sum[0] + one[0], sum[1] + one[1]]);
            if without > 0.0 { with / without } else { 1.0 }
        };
        places.each(|place, t| {
            let [with, without] = both(place, t);
            if without > 0.0 {
                with / without
            } else {
                *usual[place].get_or_init(|| in_all(place))
            }
        })
    }

    /// Goes along the line, as far as the block `until` or to its end.
    fn line(&self, places: &Places, until: Option<u32>) -> Line<'_> {
        let mut bands: Vec<Vec<Band>> = vec![Vec::new(); places.chains.len()];
        let (mut cut, mut stages) = (Vec::new(), Vec::new());
        for (i, block) in places.chains[0].steps.iter().enumerate() {
            let there = places.chains.iter().map(|chain| &chain.steps[i]);
            if let Does::Comp(_) = block.does {
                let tilt = self.tilt(places, &equalise(&bands), &[1.0; NB]);
                let power = through(&self.power, &cut);
                let set: Vec<Option<&Comp>> = there.map(|b| working(b).and_then(Does::comp)).collect();
                let own = if set.iter().any(Option::is_some) {
                    reduce(&power, &tilt, places, &set)
                } else {
                    Vec::new()
                };
                let id = block.id;
                cut = added(cut, own.clone());
                stages.push(Stage { id, tilt, power, cut: own });
            } else {
                for (bands, b) in bands.iter_mut().zip(there) {
                    if let Some(Does::Eq { bands: more }) = working(b) {
                        bands.extend_from_slice(more);
                    }
                }
            }
            if until == Some(block.id) {
                break;
            }
        }
        let eq = equalise(&bands);
        Line { eq, cut, stages }
    }

    /// Volume automation in dB per frame, with its corners rounded over 50 ms: the fader's moves, and how much further up it is in
    /// a part than in the song.
    fn moves(&self, places: &Places) -> Vec<f64> {
        let n = self.frames();
        let (song, _) = places.chains[0].level();
        let steps = places.chains.iter().map(|chain| {
            let (level, moves) = chain.level();
            let mut steps = vec![level - song; n];
            for &[a, b, gain] in moves {
                let [a, b] = [a, b].map(|s| ((s * FPS) as usize).min(n));
                steps[a..b.max(a)].fill(level - song + gain);
            }
            steps
        });
        let steps: Vec<Vec<f64>> = steps.collect();
        let steps = places.each(|place, t| steps[place][t]);
        (0..n)
            .map(|t| {
                let near = &steps[t.saturating_sub(2)..(t + 3).min(n)];
                near.iter().sum::<f64>() / near.len() as f64
            })
            .collect()
    }

    fn ride(&self, places: &Places, line: &Line, words: &[f64]) -> Ride {
        let (level, _) = places.chains[0].level();
        let kept: Vec<f64> = line.cut.iter().map(|&g| if g < 0.0 { power(f64::from(g)) } else { 1.0 }).collect();
        let mut moves = self.moves(places);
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

    /// The sends that do something, after a line whose EQs keep this much of each band. A reverb or an echo with values of its own
    /// in a part is one more: it hears the voice in that part, and fades on after it.
    fn beside<'a>(&self, places: &'a Places, eq: &[[f64; NB]]) -> Vec<Beside<'a>> {
        let mut out = Vec::new();
        for i in 0..places.chains[0].sends.len() {
            let there = places.chains.iter().map(|chain| working(&chain.sends[i]).and_then(Does::room));
            let there: Vec<Option<&Room>> = there.collect();
            for room in different(there.iter().flatten().copied()) {
                let send = power(room.send);
                let colour = eq.iter().map(|eq| room.after(eq)).collect();
                let here: Vec<bool> = there.iter().map(|x| *x == Some(room)).collect();
                let sent = places.each(|place, t| if here[place] { send * self.heard(t) } else { 0.0 });
                out.push(Beside::Verb(Box::new(Verb { room, colour, sent })));
            }
        }
        let echoes: Vec<Vec<&Repeats>> = places.chains.iter().map(Chain::echoes).collect();
        for some in different(echoes.iter().filter(|some| !some.is_empty())) {
            out.push(Beside::Echoes(repeats(some), echoes.iter().map(|x| x == some).collect()));
        }
        out
    }

    /// Everything the `dry` signal turns into: itself, and what each send makes of it. A reverb hears it through `wet`, which
    /// goes by the number of the send, by the place and by the frame.
    fn sum(&self, places: &Places, beside: &[Beside], dry: Vec<f64>, wet: impl Fn(usize, usize, usize) -> f64) -> Vec<f64> {
        let returns = beside.iter().enumerate().map(|(i, one)| match one {
            Beside::Echoes(repeats, here) if here.iter().all(|x| *x) => repeat(&dry, repeats),
            Beside::Echoes(repeats, here) => repeat(&places.each(|place, t| if here[place] { dry[t] } else { 0.0 }), repeats),
            Beside::Verb(verb) => wash(&places.each(|place, t| verb.sent[t] * wet(i, place, t)), verb.room.decay),
        });
        let returns: Vec<Vec<f64>> = returns.collect();
        let mut out = dry;
        for one in returns {
            out.iter_mut().zip(one).for_each(|(o, x)| *o += x);
        }
        out
    }

    /// The loudness of all that a chain makes of the voice, and what of it is behind the voice.
    fn loudness(&self, places: &Places, eq: &[[f64; NB]], beside: &[Beside], ride: &Ride) -> (Vec<f32>, Behind) {
        let through = |gain: &[[f64; NB]]| -> Vec<f64> {
            let tilt = self.tilt(places, gain, &T.k_band);
            (0..self.frames())
                .map(|t| f64::from(self.voice.k[t]) * ride.frames[t] * tilt[t])
                .collect()
        };
        let (wet, dry) = (into_each(beside, through), through(eq));
        // A reverb gives back as much energy as it is sent.
        let voice = dry.iter().sum::<f64>().max(1e-12);
        let verbs = beside.iter().zip(&wet).filter_map(|(one, wet)| match one {
            Beside::Verb(verb) => Some((verb.sent.iter().zip(wet).map(|(a, b)| a * b).sum::<f64>() / voice, verb.room.decay)),
            Beside::Echoes(..) => None,
        });
        let verbs: Vec<(f64, f64)> = verbs.collect();
        let echoes = places.chains[0].echoes();
        let behind = Behind {
            energy: verbs.iter().map(|x| x.0).sum(),
            decay: verbs.iter().max_by(|a, b| a.0.total_cmp(&b.0)).map_or(f64::NAN, |x| x.1),
            echo: echoes.iter().max_by(|a, b| a.level.total_cmp(&b.level)).map(|x| Repeat {
                time: x.ms / 1000.0,
                level: x.level,
                fall: x.feedback,
            }),
        };
        let all = self.sum(places, beside, dry, |i, _, t| wet[i][t]);
        (all.iter().map(|&x| x as f32).collect(), behind)
    }

    pub fn play<'a>(&self, chain: impl Into<Cow<'a, Chain>>) -> Take {
        self.evened(&chain.into(), &[])
    }

    /// The same with `words` as more volume moves, in dB by the frame, see `words::Words`.
    pub fn evened(&self, chain: &Chain, words: &[f64]) -> Take {
        let (places, n) = (&self.places(chain), self.frames());
        let line = self.line(places, None);
        let (ride, beside) = (self.ride(places, &line, words), self.beside(places, &line.eq));
        let eq = line.eq;
        let mut bands = vec![[0f32; NB]; n];
        for b in 0..NB {
            let raw = |t: usize| f64::from(self.voice.bands[t][b]) * ride.frames[t];
            let kept: Vec<Vec<f64>> = beside.iter().map(|one| one.kept(b)).collect();
            let dry = places.each(|place, t| raw(t) * eq[place][b]);
            let all = self.sum(places, &beside, dry, |i, place, t| raw(t) * kept[i][place]);
            bands.iter_mut().zip(all).for_each(|(row, x)| row[b] = x as f32);
        }
        let tilt = self.tilt(places, &eq, &[1.0; NB]);
        let wet = into_each(&beside, |colour| self.tilt(places, colour, &[1.0; NB]));
        let side_of = |width: f64| width * width / (1.0 + width * width);
        let sides: Vec<f64> = beside.iter().map(|one| side_of(one.width())).collect();
        let across = |part: &[f32], share: &dyn Fn(f64) -> f64| -> Vec<f32> {
            let dry = (0..n).map(|t| f64::from(part[t]) * ride.frames[t] * tilt[t]).collect();
            let both = |i: usize, t: usize| f64::from(self.voice.mid[t] + self.voice.side[t]) * ride.frames[t] * wet[i][t];
            let all = self.sum(places, &beside, dry, |i, _, t| both(i, t) * share(sides[i]));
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
        let (k, behind) = self.loudness(places, &eq, &beside, &ride);
        Take {
            meters: line.stages.iter().map(meter).collect(),
            behind,
            track: Track {
                k,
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
        let mut read = measure(&take.track, &self.inst, c.bleed, Some(c.bleed_bands.clone()), Some(original))?;
        read.space.whole = self.gaps.as_ref().map(|own| own.with(&take.behind));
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

    /// The same vocal, which `has` meek's own EQ in it already. See `tone::known`.
    #[must_use]
    pub fn with_eq(mut self, has: Option<Vec<Band>>) -> Rig {
        self.has = has;
        self
    }

    /// The same vocal, with what its gaps say. Without them, only its rests tell what space it has.
    #[must_use]
    pub fn with_gaps(mut self, gaps: Option<Whole>) -> Rig {
        self.gaps = gaps;
        self
    }

    /// The energy of all reverbs of a chain against the dry voice, as the gaps would hear it.
    pub(crate) fn sent(&self, chain: &Chain) -> f64 {
        let reverbs = chain.blocks().any(|b| matches!(b.does, Does::Verb(_)) && b.works());
        if reverbs { self.loud(chain).1.energy } else { 0.0 }
    }

    /// The energy of the reverb that the vocal itself has, against the dry voice, as well as its gaps can tell. A room, or words that
    /// end softly, are no part of a reverb that lasts `seconds` if they are over much sooner.
    pub(crate) fn own_reverb(&self, seconds: f64) -> f64 {
        let lasting = self.gaps.as_ref().filter(|x| !x.none && x.lasts_like(seconds));
        lasting.map_or(0.0, |x| power(x.send))
    }

    pub(crate) fn has(&self) -> Option<&[Band]> {
        self.has.as_deref()
    }

    /// What there is to say about the tone. It takes the untouched vocal line by line, so it is only worked out once.
    pub(crate) fn once(&self) -> Result<&Once, String> {
        if let Some(once) = self.once.get() {
            return Ok(once);
        }
        let untouched = self.measure(&self.play(&Settings::default()))?;
        let yours = untouched.over(&self.counts);
        let once = Once::of(&self.reference, &yours, &self.counts, self.has());
        Ok(self.once.get_or_init(|| once))
    }

    /// What the EQs of a chain do to the lines that the tone goes by, a third of an octave at a time. A part can have an EQ of its
    /// own, so each line has a say.
    pub(crate) fn eqs(&self, chain: &Chain) -> Result<[f64; NB], String> {
        if !chain.has_own() {
            return Ok(chain.eqs());
        }
        let lines = &self.once()?.lines;
        let all = lines.iter().filter(|line| **line).count().max(1) as f64;
        let mut out = [0.0; NB];
        for part in self.parts() {
            let here = lines.iter().zip(self.lines_in(part)).filter(|(line, here)| **line && *here).count() as f64;
            let does = chain.within(part).eqs();
            out.iter_mut().zip(does).for_each(|(sum, x)| *sum += x * here / all);
        }
        Ok(out)
    }

    /// The report on what `chain` made of the vocal.
    pub fn compare(&self, chain: &Chain, yours: &Profile) -> Result<Report, String> {
        let (once, done) = (self.once()?, self.eqs(chain)?);
        let checked = (self.checked.lag_ms, self.checked.corr);
        let mut report = report(&self.reference, yours, Heard::Rig { once, done }, (None, 0), checked);
        if let Some(part) = &self.part {
            // The lines of the other parts aren't missing here.
            let song = &self.reference;
            let mine = |line: &[f64; 2]| song.part_at(f64::midpoint(line[0], line[1])) == Some(part.as_str());
            report.missing.retain(mine);
            report.total = report.phrases.len() + report.missing.len();
        }
        Ok(report)
    }

    /// What there is to say about `yours`, which is a `take` of this voice through `chain`. While the chain echoes in only some of
    /// the lines, those say what is off about its echo: over all of them it would seem to have none.
    pub fn judge(&self, chain: &Chain, take: &Take, yours: &Profile) -> Result<Report, String> {
        let mut report = self.compare(chain, yours)?;
        if chain.has_own() {
            let echoes = |part: Option<&str>| !chain.within(part).echoes().is_empty();
            let mut lines = vec![false; self.counts.len()];
            for part in self.parts().into_iter().filter(|part| echoes(*part)) {
                lines.iter_mut().zip(self.lines_in(part)).for_each(|(all, line)| *all |= line);
            }
            if lines.contains(&true) && lines != self.counts {
                let there = self.over(&lines);
                report.delay = delay(&there.reference, &there.read(take)?);
            }
        }
        Ok(report)
    }

    pub fn report<'a>(&self, chain: impl Into<Cow<'a, Chain>>) -> Result<Report, String> {
        let chain: Cow<Chain> = chain.into();
        let take = self.play(&*chain);
        self.judge(&chain, &take, &self.measure(&take)?)
    }

    /// A report without what only one part has: no setting changes that, and it takes the longest.
    pub(crate) fn whole(&self, chain: &Chain) -> Result<Report, String> {
        self.compare(chain, &self.read(&self.play(chain))?)
    }

    /// The loudness alone, for those who ask nothing else.
    fn loud(&self, chain: &Chain) -> (Vec<f32>, Behind) {
        let places = &self.places(chain);
        let line = self.line(places, None);
        self.loudness(places, &line.eq, &self.beside(places, &line.eq), &self.ride(places, &line, &[]))
    }

    /// What evens out the words that you sing, once they went through `chain`.
    pub(crate) fn words(&self, chain: &Chain) -> Words {
        Words::of(&self.original, &self.loud(chain).0, &self.lines())
    }

    pub(crate) fn evenness(&self, chain: &Chain) -> f64 {
        evenness(&smooth_db(&self.loud(chain).0), &self.voiced())
    }

    /// The deepest some compressors go together on loud words: the 98th percentile, in dB.
    pub(crate) fn dip(&self, chain: &Chain, ids: &[u32]) -> f64 {
        let stages = self.line(&self.places(chain), ids.last().copied()).stages;
        let ours = stages.into_iter().filter(|stage| ids.contains(&stage.id)).map(|stage| stage.cut);
        let dips = ours.reduce(added).unwrap_or_default();
        let mut dips: Vec<f32> = self.at_these_lines(dips).collect();
        dips.sort_unstable_by(f32::total_cmp);
        dips.get(dips.len() / 50).map_or(0.0, |&d| -f64::from(d))
    }

    /// The voice's loud peaks as a compressor hears them, in dB: where its threshold starts to do something.
    pub(crate) fn peak(&self, chain: &Chain, id: u32) -> f64 {
        let Some(Stage { tilt, power, .. }) = self.line(&self.places(chain), Some(id)).stages.pop() else {
            return -60.0;
        };
        let all = power.iter().enumerate().map(|(j, &p)| f64::from(p) * tilt[j / PER_FRAME]);
        let mut p: Vec<f64> = self.at_these_lines(all).collect();
        p.sort_unstable_by(f64::total_cmp);
        p.get(p.len() * 995 / 1000).map_or(-60.0, |&p| db(p))
    }

    /// Something for every millisecond, without those of the parts that have no line here.
    fn at_these_lines<X>(&self, all: impl IntoIterator<Item = X>) -> impl Iterator<Item = X> {
        let here = |j: usize| self.ears.as_ref().is_none_or(|ears| ears.get(j / PER_FRAME) == Some(&true));
        all.into_iter().enumerate().filter(move |(j, _)| here(*j)).map(|(_, x)| x)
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
            k: self.loud(chain).0,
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

/// What a compressor takes off by the millisecond, in dB, `set` like this in each place. Its gain goes on over a border, and
/// where it is off or rests, it only lets go.
fn reduce(heard: &[f32], tilt: &[f64], places: &Places, set: &[Option<&Comp>]) -> Vec<f32> {
    let [attack, release] = [ATTACK_MS, RELEASE_MS].map(|ms| (-1.0 / ms).exp());
    let (mut now, mut out) = (0.0, Vec::with_capacity(heard.len()));
    for &[_, to, place] in &places.runs {
        let threshold = set[place].map_or(f64::INFINITY, |c| c.threshold);
        let (slope, open) = (set[place].map_or(0.0, |c| 1.0 - 1.0 / c.ratio), power(threshold));
        let from = out.len();
        let end = if to == tilt.len() {
            heard.len()
        } else {
            to * PER_FRAME - PER_FRAME / 2
        };
        out.extend((from..end.min(heard.len())).map(|j| {
            let p = f64::from(heard[j]) * tilt[((j + PER_FRAME / 2) / PER_FRAME).min(tilt.len() - 1)];
            let want = if p > open { (threshold - db(p)) * slope } else { 0.0 };
            let hold = if want < now { attack } else { release };
            now = hold * now + (1.0 - hold) * want;
            if now > -0.01 {
                now = 0.0;
            }
            now as f32
        }));
    }
    out
}

/// How a block is set, if it changes the sound.
fn working(b: &Block) -> Option<&Does> {
    b.works().then_some(&b.does)
}

/// These without those that come again.
fn different<X: PartialEq>(all: impl Iterator<Item = X>) -> Vec<X> {
    let mut out = Vec::new();
    for x in all {
        if !out.contains(&x) {
            out.push(x);
        }
    }
    out
}

/// What `of` says about the way into each reverb, at the place of its send. An echo has none of its own.
fn into_each(beside: &[Beside], of: impl Fn(&[[f64; NB]]) -> Vec<f64>) -> Vec<Vec<f64>> {
    let each = beside.iter().map(|one| match one {
        Beside::Verb(verb) => of(&verb.colour),
        Beside::Echoes(..) => Vec::new(),
    });
    each.collect()
}

impl Beside<'_> {
    /// What a band keeps on its way in, in each place.
    fn kept(&self, band: usize) -> Vec<f64> {
        match self {
            Beside::Verb(verb) => verb.colour.iter().map(|colour| colour[band]).collect(),
            Beside::Echoes(..) => Vec::new(),
        }
    }

    fn width(&self) -> f64 {
        match self {
            Beside::Verb(verb) => verb.room.width,
            Beside::Echoes(..) => 0.0,
        }
    }
}

impl Room {
    fn after(&self, eq: &[f64; NB]) -> [f64; NB] {
        let (high, low) = (high_cut(self.high_cut), low_cut(self.low_cut));
        std::array::from_fn(|b| eq[b] * high[b] * low[b])
    }
}

/// What some EQs leave of each band, in each place.
fn equalise(places: &[Vec<Band>]) -> Colour {
    let through = |bands: &Vec<Band>| {
        let mut total = [0.0; NB];
        for band in bands {
            total.iter_mut().zip(response(band)).for_each(|(t, r)| *t += r);
        }
        total.map(power)
    };
    places.iter().map(through).collect()
}
