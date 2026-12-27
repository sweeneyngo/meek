use std::borrow::Cow;

use serde::{Deserialize, Deserializer, Serialize};

use crate::dsp::{Audio, FPS, Framer, NB, Pitcher, T, n_frames, par_chunks};
use crate::gaps::hear;
use crate::sections::{Section, detect};
use crate::sides;
use crate::space::{ECHO_RESTS, Echoes, FLOOR, Space, Tails, echo, echo_over, gaps, tails, tempo};
use crate::stats::{clip, db, mean32, median, percentile, pymax, runs, smooth};

#[derive(Clone, Debug, Default)]
pub struct Track {
    pub k: Vec<f32>,
    pub bands: Vec<[f32; NB]>,
    pub mid: Vec<f32>,
    pub side: Vec<f32>,
    pub f0: Vec<f32>,
    /// How much of the music may still be in each frame, as a share of its power: by how unsure its level is, and by how
    /// far off the level that was used is, which is only true over many frames. Nothing for a voice by itself.
    pub left: [Vec<f32>; 2],
}

pub fn track(x: &Audio, with_pitch: bool) -> Track {
    let t = &*T;
    let chunks = par_chunks(n_frames(x.len()), |r| {
        let (mut framer, mut pitcher) = (Framer::new(x), Pitcher::default());
        let mut out = Track::default();
        let (mut mid, mut power) = (vec![0f32; crate::dsp::BINS], vec![0f32; crate::dsp::BINS]);
        for frame in r {
            let s = framer.at(frame);
            let (mut k, mut bands, mut mid_sum, mut side_sum) = (0f64, [0f64; NB], 0f64, 0f64);
            for bin in 0..crate::dsp::BINS {
                let (a, b) = (s[0][bin], s[1][bin]);
                power[bin] = a.norm_sqr() + b.norm_sqr();
                mid[bin] = ((a + b) / 2.0).norm_sqr();
                mid_sum += f64::from(mid[bin]);
                side_sum += f64::from(((a - b) / 2.0).norm_sqr());
                k += f64::from(power[bin] * t.k_weight[bin]);
                if let Some(band) = t.band_of_bin[bin] {
                    bands[band] += f64::from(power[bin]);
                }
            }
            out.k.push(k as f32);
            out.bands.push(bands.map(|v| v as f32));
            out.mid.push(mid_sum as f32);
            out.side.push(side_sum as f32);
            out.f0.push(if with_pitch { pitcher.f0(&mid) } else { f32::NAN });
        }
        out
    });
    let mut all = Track::default();
    for c in chunks {
        all.k.extend(c.k);
        all.bands.extend(c.bands);
        all.mid.extend(c.mid);
        all.side.extend(c.side);
        all.f0.extend(c.f0);
    }
    all
}

/// What a voice recorded by itself has of the music, in dB: as good as none.
pub const NO_BLEED: f64 = -120.0;

pub fn smooth_db(x: &[f32]) -> Vec<f64> {
    smooth(x, 5).into_iter().map(db).collect()
}

fn mean_db(x: &[f32], a: usize, b: usize) -> f64 {
    db(mean32(clip(x, a as isize, b as isize)))
}

pub fn bleed(residue: &Track, inst: &Track) -> (f64, Vec<f64>) {
    let w = FPS as usize;
    let count = inst.k.len() / w;
    let sum = |v: &[f32], j: usize| v[j * w..(j + 1) * w].iter().map(|&x| f64::from(x)).sum::<f64>();
    let band_sum = |v: &[[f32; NB]], j: usize, b: usize| v[j * w..(j + 1) * w].iter().map(|x| f64::from(x[b])).sum::<f64>();
    let ik: Vec<f64> = (0..count).map(|j| db(sum(&inst.k, j))).collect();
    let top = ik.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let loud: Vec<usize> = (0..count).filter(|&j| ik[j] > top - 40.0).collect();
    let overall = loud.iter().map(|&j| db(sum(&residue.k, j)) - ik[j]).collect::<Vec<_>>();
    let bands = (0..NB)
        .map(|b| {
            percentile(
                &loud
                    .iter()
                    .map(|&j| db(band_sum(&residue.bands, j, b)) - db(band_sum(&inst.bands, j, b)))
                    .collect::<Vec<_>>(),
                10.0,
            )
        })
        .collect();
    (percentile(&overall, 10.0), bands)
}

/// A phrase this far under a voice's loudest one has no voice in it.
const UNSUNG: f64 = 30.0;
const SILENCE: f64 = -100.0;

/// Which of these phrases a voice sings. The others are silent, or have only what is left of a backing.
pub fn sung(v: &Track, i: &Track, spans: &[[usize; 3]], bleed_db: f64) -> Vec<bool> {
    let level = |x: &Track, s: &[usize; 3]| mean_db(&x.k, s[0], s[1]);
    let loudest = spans.iter().map(|s| level(v, s)).fold(f64::NEG_INFINITY, f64::max);
    let floor = (loudest - UNSUNG).max(SILENCE);
    let there = |s: &[usize; 3]| level(v, s) > floor && level(v, s) - level(i, s) > bleed_db + 3.0;
    spans.iter().map(there).collect()
}

pub fn split_tails(a: usize, b: usize, lv: &[f64]) -> Vec<(usize, usize)> {
    let seg = &lv[a..b];
    let cut = median(seg) - 12.0;
    let mut pieces = Vec::new();
    let mut start = a;
    for (lo, hi) in runs(&seg.iter().map(|&x| x < cut).collect::<Vec<_>>()) {
        if lo > 0 && hi < b - a && (hi - lo) as f64 >= 0.4 * FPS {
            pieces.push((start, a + lo));
            start = a + hi;
        }
    }
    pieces.push((start, b));
    pieces
}

pub fn phrases(v: &Track, i: &Track, floor_db: f64) -> Vec<[usize; 3]> {
    let (lv, li) = (smooth_db(&v.k), smooth_db(&i.k));
    let loud = percentile(&lv, 95.0) - 20.0;
    let active: Vec<bool> = lv.iter().zip(&li).map(|(&a, &b)| a > loud && a - b > floor_db + 6.0).collect();
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for (a, b) in runs(&active) {
        match merged.last_mut() {
            Some(last) if ((a - last.1) as f64) < 0.25 * FPS => last.1 = b,
            _ => merged.push((a, b)),
        }
    }
    let merged: Vec<(usize, usize)> = merged
        .into_iter()
        .flat_map(|(a, b)| split_tails(a, b, &lv))
        .filter(|(a, b)| (b - a) as f64 >= 0.3 * FPS)
        .collect();
    let offsets: Vec<f64> = merged.iter().map(|&(a, b)| mean_db(&v.k, a, b) - mean_db(&i.k, a, b)).collect();
    let typical = median(&offsets);
    merged
        .iter()
        .zip(&offsets)
        .filter(|(_, off)| **off >= typical - 12.0)
        .map(|(&(a, b), _)| {
            let cut = median(&lv[a..b]) - 12.0;
            let held = lv[a..b].iter().rposition(|&x| x > cut).unwrap_or(0);
            [a, b, a + held + 1]
        })
        .collect()
}

fn nan_f64<'d, D: Deserializer<'d>>(d: D) -> Result<f64, D::Error> {
    Ok(Option::<f64>::deserialize(d)?.unwrap_or(f64::NAN))
}

fn nan_arr<'d, D: Deserializer<'d>>(d: D) -> Result<[f64; 3], D::Error> {
    Ok(<[Option<f64>; 3]>::deserialize(d)?.map(|x| x.unwrap_or(f64::NAN)))
}

/// Numbers as five letters each: the upper 20 bits of an f32, which are good to 0.03 %. The last bits only take room.
mod packed {
    use serde::de::Error;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(numbers: &[f64], s: S) -> Result<S::Ok, S::Error> {
        let word = |&x: &f64| format!("{:05x}", (x as f32).to_bits().saturating_add(0x800) >> 12);
        s.serialize_str(&numbers.iter().map(word).collect::<String>())
    }

    pub fn deserialize<'d, D: Deserializer<'d>>(d: D) -> Result<Vec<f64>, D::Error> {
        let text = String::deserialize(d)?;
        let number = |at: usize| {
            let bits = u32::from_str_radix(text.get(at..at + 5)?, 16).ok()?;
            Some(f64::from(f32::from_bits(bits << 12)))
        };
        let numbers: Option<Vec<f64>> = (0..text.len()).step_by(5).map(number).collect();
        numbers.ok_or_else(|| D::Error::custom("a line can't be read"))
    }
}

fn no_bleed() -> f64 {
    NO_BLEED
}

fn no_cut() -> f64 {
    f64::NAN
}

fn enough_rests() -> usize {
    ECHO_RESTS
}

/// One line of a voice by itself, so that the voice can be read over only some of them. See `Profile::over`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Line {
    /// The level of each loud frame, and what `moments` says about it.
    #[serde(with = "packed")]
    frames: Vec<f64>,
    /// `sums` of the frames over each of `CUTS`.
    #[serde(with = "packed")]
    sums: Vec<f64>,
    #[serde(deserialize_with = "nan_f64")]
    swing: f64,
    /// The reverb in the rest after it, as `Tails::flat` has it, then what `Echoes::at` says. Nothing where there is no rest.
    #[serde(with = "packed")]
    rest: Vec<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Profile {
    pub spans: Vec<[usize; 3]>,
    pub phrases: Vec<[f64; 3]>,
    /// Whether the voice sings each of `phrases`. Everything below is measured where it does.
    #[serde(default)]
    pub sung: Vec<bool>,
    #[serde(deserialize_with = "nan_f64")]
    pub level: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub spread: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub micro: f64,
    pub tone: Vec<f64>,
    pub band_snr: Vec<f64>,
    pub band_power: Vec<f64>,
    #[serde(deserialize_with = "nan_f64")]
    pub presence_p10: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub sib_peak: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub width: f64,
    #[serde(deserialize_with = "nan_arr")]
    pub f0: [f64; 3],
    #[serde(deserialize_with = "nan_f64")]
    pub sub_bass: f64,
    pub bleed: f64,
    pub bleed_bands: Vec<f64>,
    /// What may be left of the music while the voice sings, in dB, where `bleed` has only the quietest seconds.
    #[serde(default = "no_bleed")]
    pub left: f64,
    /// How many lines have a rest after them that is long enough to hear a reverb or an echo in.
    #[serde(default = "enough_rests")]
    pub rests: usize,
    #[serde(deserialize_with = "nan_f64")]
    pub tempo: f64,
    pub sections: Vec<Section>,
    #[serde(flatten)]
    pub space: Space,
    /// The lines one by one, and the cut that `CUTS` are around. Older versions didn't keep them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lines: Vec<Line>,
    #[serde(default = "no_cut", deserialize_with = "nan_f64")]
    pub cut: f64,
}

pub const SCALARS: [&str; 11] = [
    "level",
    "spread",
    "micro",
    "presence_p10",
    "sib_peak",
    "tail_early",
    "tail_rt60",
    "tail_highs",
    "tail_lows",
    "tail_width",
    "width",
];

impl Profile {
    pub fn get(&self, key: &str) -> f64 {
        let s = &self.space;
        match key {
            "level" => self.level,
            "spread" => self.spread,
            "micro" => self.micro,
            "presence_p10" => self.presence_p10,
            "sib_peak" => self.sib_peak,
            "width" => self.width,
            "tail_early" => s.tail_early,
            "tail_floor" => s.tail_floor,
            "tail_rt60" => s.tail_rt60,
            "tail_highs" => s.tail_highs,
            "tail_lows" => s.tail_lows,
            "tail_width" => s.tail_width,
            _ => panic!("unknown metric {key}"),
        }
    }
}

/// How far words swing within a phrase: p90 − p10 of the smoothed level.
fn swing(lv: &[f64], &[a, _, end]: &[usize; 3]) -> f64 {
    let seg = clip(lv, a as isize, end as isize);
    let cut = median(seg) - 15.0;
    let kept: Vec<f64> = seg.iter().copied().filter(|&x| x > cut).collect();
    percentile(&kept, 90.0) - percentile(&kept, 10.0)
}

/// The median swing of these phrases.
pub fn evenness(lv: &[f64], spans: &[[usize; 3]]) -> f64 {
    median(&spans.iter().map(|s| swing(lv, s)).collect::<Vec<_>>())
}

/// How loud a phrase is over the music.
pub(crate) fn offset(v: &Track, i: &Track, &[a, b, _]: &[usize; 3]) -> f64 {
    mean_db(&v.k, a, b) - mean_db(&i.k, a, b)
}

/// How far under a voice's loud frames the others stop counting.
fn cut_of(inside: &[f64]) -> f64 {
    percentile(inside, 95.0) - 20.0
}

/// The power in some frames: per band the voice's and the music's, then the loudness of both, what may be left of the music,
/// and the voice's middle and sides.
const SUMS: usize = 2 * NB + 5;

fn sums(v: &Track, i: &Track, frames: &[usize]) -> Vec<f64> {
    let sum = |x: &dyn Fn(usize) -> f64| frames.iter().map(|&t| x(t)).sum::<f64>();
    let away = |t: usize| v.left[1].get(t).map_or(0.0, |&x| f64::from(x));
    let bands = |tr: &Track| -> Vec<f64> { (0..NB).map(|b| sum(&|t| f64::from(tr.bands[t][b]))).collect() };
    let whole = [
        sum(&|t| f64::from(v.k[t])),
        sum(&|t| f64::from(i.k[t])),
        sum(&|t| f64::from(i.k[t]) * away(t)),
        sum(&|t| f64::from(v.mid[t])),
        sum(&|t| f64::from(v.side[t])),
    ];
    [bands(v), bands(i), whole.to_vec()].concat()
}

/// What each of these frames says: the words and the esses over the music, and the pitch.
fn moments(v: &Track, i: &Track, frames: &[usize]) -> [Vec<f64>; 3] {
    let per_frame = |range: &[usize]| -> Vec<f64> {
        frames
            .iter()
            .map(|&t| {
                let s = |tr: &Track| range.iter().map(|&b| f64::from(tr.bands[t][b])).sum::<f64>();
                db(s(v)) - db(s(i))
            })
            .collect()
    };
    let presence = per_frame(&band_range(1000.0, 5100.0));
    let sib = per_frame(&band_range(5000.0, 10100.0));
    [presence, sib, frames.iter().map(|&t| f64::from(v.f0[t])).collect()]
}

/// Where a line's frames may be cut, around the cut of the whole song: with only quiet lines it is lower.
const CUTS: [f64; 6] = [3.0, 0.0, -3.0, -6.0, -9.0, -12.0];
const FRAME: usize = 4;

/// `sums` of the frames over each of `CUTS`. What is over one is over all that come after it.
fn by_cut(v: &Track, i: &Track, loud: &[usize], over: impl Fn(usize) -> f64) -> Vec<f64> {
    let mut now = vec![0.0; SUMS];
    let mut above = f64::INFINITY;
    CUTS.iter()
        .flat_map(|&cut| {
            let more: Vec<usize> = loud.iter().copied().filter(|&t| (cut < over(t)) && over(t) <= above).collect();
            now.iter_mut().zip(sums(v, i, &more)).for_each(|(sum, x)| *sum += x);
            above = cut;
            now.clone()
        })
        .collect()
}

impl Profile {
    /// The part of the song that a line is in: the one that its middle is in.
    pub(crate) fn part_of(&self, line: usize) -> Option<&str> {
        let [start, end, _] = self.phrases[line];
        self.part_at(f64::midpoint(start, end))
    }

    pub(crate) fn part_at(&self, seconds: f64) -> Option<&str> {
        let part = self.sections.iter().find(|s| s.0 <= seconds && seconds < s.1);
        part.map(|s| s.2.as_str())
    }

    /// Every line of the voice this was measured from by itself.
    pub fn with_lines(mut self, v: &Track, i: &Track) -> Profile {
        let lv = smooth_db(&v.k);
        // Most songs have no delay, and this takes as long as everything else here.
        let echoes = self.space.delay.is_finite().then(|| Echoes::of(v));
        let echo = |rest| echoes.as_ref().map_or([f64::NAN; 4], |x| x.at(rest, self.space.delay));
        let inside = |&[a, b, _]: &[usize; 3]| a.min(lv.len())..b.min(lv.len());
        let voiced = self.spans.iter().zip(&self.sung).filter(|(_, sung)| **sung);
        self.cut = cut_of(&voiced.flat_map(|(s, _)| lv[inside(s)].iter().copied()).collect::<Vec<_>>());
        let all = vec![true; self.spans.len()];
        let rests = gaps(&self.spans, &all, lv.len());
        let one = |span: &[usize; 3]| {
            let over = |by: f64| -> Vec<usize> { inside(span).filter(|&t| lv[t] > self.cut + by).collect() };
            let loud = over(CUTS[CUTS.len() - 1]);
            let [presence, sib, f0] = moments(v, i, &loud);
            let rest = rests.iter().find(|rest| rest.0 == span[0]).map_or_else(Vec::new, |&rest| {
                let tail = tails(v, i, &lv, &[rest], (self.bleed, &self.bleed_bands)).flat();
                [&tail[..], &echo(rest)].concat()
            });
            Line {
                frames: loud
                    .iter()
                    .enumerate()
                    .flat_map(|(n, &t)| [lv[t], presence[n], sib[n], f0[n]])
                    .collect(),
                sums: by_cut(v, i, &loud, |t| lv[t] - self.cut),
                swing: swing(&lv, span),
                rest,
            }
        };
        self.lines = self.spans.iter().map(one).collect();
        self
    }
}

fn band_range(lo: f64, hi: f64) -> Vec<usize> {
    (0..NB).filter(|&b| T.centers[b] >= lo && T.centers[b] <= hi).collect()
}

/// A voice as the report wants it. Yours is read beside the `original`: in its lines, and its echo at the original's time first.
pub fn profile(v: &Track, i: &Track, bleed_db: f64, bleed_bands: Option<Vec<f64>>, original: Option<&Profile>) -> Result<Profile, String> {
    let beside = original.map(|r| (r, sung(v, i, &r.spans, bleed_db)));
    let mut vocal = measure(v, i, bleed_db, bleed_bands, beside)?;
    let phrases: Vec<[f64; 2]> = vocal.phrases.iter().map(|p| [p[0], p[1]]).collect();
    let first = vocal.spans[0][0];
    // Yours is only listened to as closely as the original was, or a right render would differ from it.
    let closely = original.is_none_or(|r| r.space.whole.is_some());
    let known = original.map_or(f64::NAN, Profile::echo_time);
    // Beside all the rest, which one core is busy with.
    let rests = vocal.clearly_in_the_rests();
    let ((whole, sides), (tempo, sections)) = rayon::join(
        || {
            rayon::join(
                || closely.then(|| hear(v, i, first, bleed_db, known)),
                || closely.then(|| sides::hear(v, i, rests)).flatten(),
            )
        },
        || (tempo(&i.k), detect(i, &phrases)),
    );
    vocal.space.whole = whole.map(|whole| match &sides {
        Some(sides) => whole.with_sides(sides),
        None => whole,
    });
    Ok(Profile {
        tempo,
        sections,
        ..vocal.with_lines(v, i)
    })
}

/// `profile` without the instrumental's own tempo and sections, which take longer than everything else together.
/// `original` comes with which of its phrases this voice sings.
pub fn measure(
    v: &Track,
    i: &Track,
    bleed_db: f64,
    bleed_bands: Option<Vec<f64>>,
    original: Option<(&Profile, Vec<bool>)>,
) -> Result<Profile, String> {
    let bleed_bands = bleed_bands.unwrap_or_else(|| vec![NO_BLEED; NB]);
    let known = original.as_ref().map_or(f64::NAN, |(r, _)| r.echo_time());
    let (spans, sung) = original.map(|(r, sung)| (r.spans.clone(), sung)).unwrap_or_else(|| {
        let own = phrases(v, i, bleed_db);
        let all = vec![true; own.len()];
        (own, all)
    });
    let voiced: Vec<[usize; 3]> = spans.iter().zip(&sung).filter(|(_, s)| **s).map(|(x, _)| *x).collect();
    if voiced.is_empty() {
        return Err("no sung phrases found in the vocal".into());
    }
    let lv = smooth_db(&v.k);
    let len = v.k.len();
    let mut inside = vec![false; len];
    for &[a, b, _] in &voiced {
        inside[a.min(len)..b.min(len)].fill(true);
    }
    let cut = cut_of(&(0..len).filter(|&t| inside[t]).map(|t| lv[t]).collect::<Vec<_>>());
    let frames: Vec<usize> = (0..len).filter(|&t| inside[t] && lv[t] > cut).collect();
    let rests = gaps(&spans, &sung, len);
    let phrase = |s: &[usize; 3]| [s[0] as f64 / FPS, s[1] as f64 / FPS, offset(v, i, s)];
    let heard = Heard {
        phrases: spans.iter().map(phrase).collect(),
        sums: sums(v, i, &frames),
        moments: moments(v, i, &frames),
        micro: evenness(&lv, &voiced),
        rests: rests.len(),
        tails: tails(v, i, &lv, &rests, (bleed_db, &bleed_bands)),
    };
    Ok(heard.read(spans, sung, (bleed_db, bleed_bands), |least| echo(v, &rests, least, known)))
}

/// A voice's lines, measured but not yet read.
struct Heard {
    phrases: Vec<[f64; 3]>,
    sums: Vec<f64>,
    moments: [Vec<f64>; 3],
    micro: f64,
    rests: usize,
    tails: Tails,
}

impl Heard {
    /// `echo` looks for a delay, and is told how many rests have to show one.
    fn read(self, spans: Vec<[usize; 3]>, sung: Vec<bool>, bleed: (f64, Vec<f64>), echo: impl Fn(usize) -> [f64; 3]) -> Profile {
        let (bleed, bleed_bands) = bleed;
        let offsets: Vec<f64> = self.phrases.iter().zip(&sung).filter(|(_, s)| **s).map(|(p, _)| p[2]).collect();
        let (vb, others) = self.sums.split_at(NB);
        let (ib, whole) = others.split_at(NB);
        let [k_sum, music, left, mid, side] = std::array::from_fn(|n| whole[n]);
        let [presence, sib, mut f0] = self.moments;
        f0.retain(|x| x.is_finite());
        let f0_pct = if f0.is_empty() {
            [f64::NAN; 3]
        } else {
            [2.0, 50.0, 95.0].map(|q| percentile(&f0, q))
        };
        let sub: Vec<usize> = (0..NB).filter(|&b| T.centers[b] * 2f64.powf(1.0 / 6.0) < 0.8 * f0_pct[0]).collect();
        let total: f64 = vb.iter().sum();
        let width = pymax(db(side) - db(mid), FLOOR);
        let tails = self.tails.read(&bleed_bands);
        let enough = crate::space::enough_rests(tails[0], tails[5], width);
        Profile {
            level: median(&offsets),
            spread: percentile(&offsets, 90.0) - percentile(&offsets, 10.0),
            micro: self.micro,
            tone: vb.iter().map(|&x| db(x) - db(k_sum)).collect(),
            band_snr: vb.iter().zip(ib).map(|(&a, &b)| db(a) - db(b)).collect(),
            band_power: vb.iter().map(|&x| db(x)).collect(),
            presence_p10: percentile(&presence, 10.0),
            sib_peak: percentile(&sib, 99.0),
            width,
            f0: f0_pct,
            sub_bass: if sub.is_empty() {
                FLOOR
            } else {
                pymax(db(sub.iter().map(|&b| vb[b]).sum()) - db(total), FLOOR)
            },
            bleed,
            tempo: f64::NAN,
            sections: Vec::new(),
            space: Space::measure(tails, echo(enough)),
            bleed_bands,
            left: db((left / music).max(0.0)),
            rests: self.rests,
            phrases: self.phrases,
            spans,
            sung,
            lines: Vec::new(),
            cut: f64::NAN,
        }
    }
}

/// See `Profile::glance`.
pub(crate) struct Basis {
    near: usize,
    pitch: f64,
}

impl Profile {
    /// This voice, read over only the lines that count, as `measure` would read them. As it is if those were measured, or if
    /// an older version did that and kept no lines.
    pub fn over(&self, counts: &[bool]) -> Cow<'_, Profile> {
        if self.lines.len() != counts.len() || !counts.contains(&true) || self.sung == counts {
            return Cow::Borrowed(self);
        }
        let mut some = self.some(counts);
        // The gaps are read over all of the song at once, and what is behind the voice is there in any of its lines.
        some.space.whole = self.space.whole.clone().map(|whole| self.whole_beside(whole, &some.space));
        Cow::Owned(Profile {
            lines: self.lines.clone(),
            cut: self.cut,
            ..some
        })
    }

    /// This voice with some dB more in each band. Only its tone moves: what words and rests say stays as it is.
    pub(crate) fn through(&self, by: &[f64; NB]) -> Profile {
        let mut out = self.clone();
        for (b, x) in by.iter().enumerate() {
            for of in [&mut out.tone, &mut out.band_snr, &mut out.band_power] {
                of[b] += x;
            }
            for sums in out.lines.iter_mut().flat_map(|line| line.sums.chunks_exact_mut(SUMS)) {
                sums[b] *= 10f64.powf(x / 10.0);
            }
        }
        out
    }

    /// `over` some of the lines, and without them.
    fn some(&self, counts: &[bool]) -> Profile {
        let (cut, near) = self.cut_over(counts);
        let loud: Vec<&[f64]> = self.frames_over(counts).filter(|f| f[0] > cut).collect();
        let of = |n: usize| loud.iter().map(|f| f[n]).collect::<Vec<_>>();
        self.join(counts, near, [of(1), of(2), of(3)])
    }

    /// What `glance` needs to know about some lines, which takes the longest to find.
    pub(crate) fn basis(&self, counts: &[bool]) -> Basis {
        let (cut, near) = self.cut_over(counts);
        let f0: Vec<f64> = self
            .frames_over(counts)
            .filter(|f| f[0] > cut && f[3].is_finite())
            .map(|f| f[3])
            .collect();
        Basis { near, pitch: median(&f0) }
    }

    /// `some`, but only its tone, its width, its evenness and everything after a line. One line fewer hardly moves a
    /// `basis`, so that of the whole part will do.
    pub(crate) fn glance(&self, counts: &[bool], basis: &Basis) -> Profile {
        self.join(counts, basis.near, [Vec::new(), Vec::new(), vec![basis.pitch]])
    }

    fn frames_over<'a>(&'a self, counts: &'a [bool]) -> impl Iterator<Item = &'a [f64]> {
        let kept = self.lines.iter().zip(counts).filter(|(_, c)| **c);
        kept.flat_map(|(line, _)| line.frames.chunks_exact(FRAME))
    }

    /// How loud a frame of some lines has to be to count, and which of `CUTS` is nearest to that.
    fn cut_over(&self, counts: &[bool]) -> (f64, usize) {
        let cut_in = |counts: &[bool]| {
            // The quiet frames aren't kept, but they still count in how loud the loud ones are.
            let spans = self.spans.iter().zip(counts).filter(|(_, c)| **c);
            let all: usize = spans.map(|(s, _)| s[1].saturating_sub(s[0])).sum();
            let mut inside: Vec<f64> = self.frames_over(counts).map(|f| f[0]).collect();
            inside.resize(all.max(inside.len()), f64::NEG_INFINITY);
            cut_of(&inside)
        };
        let cut = cut_in(counts);
        // The first version that kept lines didn't say what the cuts are around.
        let whole = if self.cut.is_nan() { cut_in(&self.sung) } else { self.cut };
        let off = |n: &usize| (whole + CUTS[*n] - cut).abs();
        (cut, (0..CUTS.len()).min_by(|a, b| off(a).total_cmp(&off(b))).unwrap_or(0))
    }

    /// Puts lines together again. `near` is which of `CUTS` their sums are taken from, and `moments` are their loud frames.
    fn join(&self, counts: &[bool], near: usize, moments: [Vec<f64>; 3]) -> Profile {
        let kept = || self.lines.iter().zip(counts).filter(|(_, c)| **c).map(|(line, _)| line);
        let mut sums = vec![0.0; SUMS];
        for line in kept() {
            sums.iter_mut().zip(&line.sums[near * SUMS..]).for_each(|(sum, x)| *sum += x);
        }
        let rests: Vec<&[f64]> = kept().map(|line| &line.rest[..]).filter(|rest| !rest.is_empty()).collect();
        let echoes: Vec<&[f64]> = rests.iter().map(|rest| &rest[rest.len() - 4..]).collect();
        let heard = Heard {
            phrases: self.phrases.clone(),
            sums,
            moments,
            micro: median(&kept().map(|line| line.swing).collect::<Vec<_>>()),
            rests: rests.len(),
            tails: Tails::join(rests.iter().map(|rest| &rest[..rest.len() - 4])),
        };
        let bleed = (self.bleed, self.bleed_bands.clone());
        Profile {
            tempo: self.tempo,
            sections: self.sections.clone(),
            // A whole song without a delay has none in a few of its rests either.
            rests: if self.space.delay.is_nan() { self.rests } else { rests.len() },
            ..heard.read(self.spans.clone(), counts.to_vec(), bleed, |_| echo_over(self.space.delay, &echoes))
        }
    }
}
