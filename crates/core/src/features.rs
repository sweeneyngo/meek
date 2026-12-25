use serde::{Deserialize, Deserializer, Serialize};

use crate::dsp::{Audio, FPS, Framer, NB, Pitcher, T, n_frames, par_chunks};
use crate::sections::{Section, detect};
use crate::space::{ECHO_RESTS, FEW_RESTS, FLOOR, Space, echo, echoing, gaps, reverb, tempo};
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

fn no_bleed() -> f64 {
    NO_BLEED
}

fn enough_rests() -> usize {
    ECHO_RESTS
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

/// How far words swing within a phrase: the median over phrases of p90 − p10 of the smoothed level.
pub fn evenness(lv: &[f64], spans: &[[usize; 3]]) -> f64 {
    let swings: Vec<f64> = spans
        .iter()
        .map(|&[a, _, end]| {
            let seg = clip(lv, a as isize, end as isize);
            let cut = median(seg) - 15.0;
            let kept: Vec<f64> = seg.iter().copied().filter(|&x| x > cut).collect();
            percentile(&kept, 90.0) - percentile(&kept, 10.0)
        })
        .collect();
    median(&swings)
}

fn band_range(lo: f64, hi: f64) -> Vec<usize> {
    (0..NB).filter(|&b| T.centers[b] >= lo && T.centers[b] <= hi).collect()
}

pub fn profile(
    v: &Track,
    i: &Track,
    bleed_db: f64,
    bleed_bands: Option<Vec<f64>>,
    spans: Option<Vec<[usize; 3]>>,
) -> Result<Profile, String> {
    let given = spans.map(|s| {
        let there = sung(v, i, &s, bleed_db);
        (s, there)
    });
    let vocal = measure(v, i, bleed_db, bleed_bands, given)?;
    let phrases: Vec<[f64; 2]> = vocal.phrases.iter().map(|p| [p[0], p[1]]).collect();
    Ok(Profile {
        tempo: tempo(&i.k),
        sections: detect(i, &phrases),
        ..vocal
    })
}

/// `profile` without the instrumental's own tempo and sections, which take longer than everything else together.
/// `given` are another voice's phrases, and which of them this one sings.
pub fn measure(
    v: &Track,
    i: &Track,
    bleed_db: f64,
    bleed_bands: Option<Vec<f64>>,
    given: Option<(Vec<[usize; 3]>, Vec<bool>)>,
) -> Result<Profile, String> {
    let bleed_bands = bleed_bands.unwrap_or_else(|| vec![NO_BLEED; NB]);
    let (spans, sung) = given.unwrap_or_else(|| {
        let own = phrases(v, i, bleed_db);
        let all = vec![true; own.len()];
        (own, all)
    });
    let voiced: Vec<[usize; 3]> = spans.iter().zip(&sung).filter(|(_, s)| **s).map(|(x, _)| *x).collect();
    if voiced.is_empty() {
        return Err("no sung phrases found in the vocal".into());
    }
    let lv = smooth_db(&v.k);
    let offset = |&[a, b, _]: &[usize; 3]| mean_db(&v.k, a, b) - mean_db(&i.k, a, b);
    let offsets: Vec<f64> = voiced.iter().map(offset).collect();
    let len = v.k.len();
    let mut inside = vec![false; len];
    for &[a, b, _] in &voiced {
        inside[a.min(len)..b.min(len)].fill(true);
    }
    let inside_lv: Vec<f64> = (0..len).filter(|&t| inside[t]).map(|t| lv[t]).collect();
    let cut = percentile(&inside_lv, 95.0) - 20.0;
    let frames: Vec<usize> = (0..len).filter(|&t| inside[t] && lv[t] > cut).collect();
    let sum_band = |tr: &Track, b: usize| frames.iter().map(|&t| f64::from(tr.bands[t][b])).sum::<f64>();
    let vb: Vec<f64> = (0..NB).map(|b| sum_band(v, b)).collect();
    let ib: Vec<f64> = (0..NB).map(|b| sum_band(i, b)).collect();
    let k_sum: f64 = frames.iter().map(|&t| f64::from(v.k[t])).sum();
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
    let f0: Vec<f64> = frames.iter().map(|&t| f64::from(v.f0[t])).filter(|x| x.is_finite()).collect();
    let f0_pct = if f0.is_empty() {
        [f64::NAN; 3]
    } else {
        [2.0, 50.0, 95.0].map(|q| percentile(&f0, q))
    };
    let sub: Vec<usize> = (0..NB).filter(|&b| T.centers[b] * 2f64.powf(1.0 / 6.0) < 0.8 * f0_pct[0]).collect();
    let total: f64 = vb.iter().sum();
    let sum_of = |tr: &[f32]| frames.iter().map(|&t| f64::from(tr[t])).sum::<f64>();
    let away = |t: usize| v.left[1].get(t).map_or(0.0, |&x| f64::from(x));
    let left: f64 = frames.iter().map(|&t| f64::from(i.k[t]) * away(t)).sum();
    let width = pymax(db(sum_of(&v.side)) - db(sum_of(&v.mid)), FLOOR);
    let tails = reverb(v, i, &voiced, bleed_db, &bleed_bands);
    let least = if echoing(tails[0], tails[5], width) {
        FEW_RESTS
    } else {
        ECHO_RESTS
    };
    Ok(Profile {
        phrases: spans.iter().map(|s| [s[0] as f64 / FPS, s[1] as f64 / FPS, offset(s)]).collect(),
        level: median(&offsets),
        spread: percentile(&offsets, 90.0) - percentile(&offsets, 10.0),
        micro: evenness(&lv, &voiced),
        tone: vb.iter().map(|&x| db(x) - db(k_sum)).collect(),
        band_snr: vb.iter().zip(&ib).map(|(&a, &b)| db(a) - db(b)).collect(),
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
        bleed: bleed_db,
        tempo: f64::NAN,
        sections: Vec::new(),
        space: Space::measure(tails, echo(v, &voiced, least)),
        bleed_bands,
        left: db((left / sum_of(&i.k)).max(0.0)),
        rests: gaps(&voiced, len).len(),
        spans,
        sung,
    })
}
