use serde::{Deserialize, Deserializer, Serialize};

use crate::compare::DELAY_TIME_TOL;
use crate::dsp::{FPS, NB, T};
use crate::features::{NO_BLEED, Track, smooth_db};
use crate::gaps::Whole;
use crate::stats::{argmax, clip, correlation, db, mean, mean32, median, nanmean, nanmedian, peak, pymax, smooth};

pub const FLOOR: f64 = -60.0;
const GAP: f64 = 0.8;
const ECHO_CORR: f64 = 0.35;
const ECHO_FOLLOW: f64 = 0.35;
/// From where to where `Echoes::follow` listens: 1 is one echo after the end of the line. `REST` has the first repeat in it, and `ROW`
/// all that matters of them. It begins before the end, because a loud first repeat counts as part of its line.
const REST: [f64; 2] = [0.0, 1.0];
const ROW: [f64; 2] = [-0.5, 2.0];
/// The same where the time is known, because the original has an echo there. The onsets count for nothing then, so it takes more.
const ECHO_SHARED: f64 = 0.6;
/// An echo of half that time comes back at that time too, so the rests follow both alike. No shorter time may come this near.
const ECHO_SHORTER: f64 = 0.8;
/// An echo sinks into what is left of the voice, so it falls sooner than the voice did, and sounds this much too early, in seconds.
const ECHO_EARLY: f64 = 0.003;
const NOTES: [(f64, &str); 9] = [
    (0.25, "1/16"),
    (1.0 / 3.0, "1/8 triplet"),
    (0.375, "dotted 1/16"),
    (0.5, "1/8"),
    (2.0 / 3.0, "1/4 triplet"),
    (0.75, "dotted 1/8"),
    (1.0, "1/4"),
    (1.5, "dotted 1/4"),
    (2.0, "1/2"),
];

fn nan_f64<'d, D: Deserializer<'d>>(d: D) -> Result<f64, D::Error> {
    Ok(Option::<f64>::deserialize(d)?.unwrap_or(f64::NAN))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Space {
    #[serde(deserialize_with = "nan_f64")]
    pub tail_early: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub tail_floor: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub tail_rt60: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub tail_highs: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub tail_lows: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub tail_width: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub delay: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub delay_level: f64,
    #[serde(deserialize_with = "nan_f64")]
    pub delay_feedback: f64,
    /// What the gaps between the words say, where the rests above may say nothing. Older versions didn't listen there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub whole: Option<Whole>,
}

impl Space {
    pub fn measure(r: [f64; 6], e: [f64; 3]) -> Self {
        let [tail_early, tail_floor, tail_rt60, tail_highs, tail_lows, tail_width] = r;
        let [delay, delay_level, delay_feedback] = e;
        Space {
            tail_early,
            tail_floor,
            tail_rt60,
            tail_highs,
            tail_lows,
            tail_width,
            delay,
            delay_level,
            delay_feedback,
            whole: None,
        }
    }
}

fn frames(seconds: f64) -> usize {
    (seconds * FPS) as usize
}

/// A line that a rest comes after: where it starts, where it ends, and where the next one starts.
pub type Rest = (usize, usize, usize);

/// The rests after the lines that are `sung`. The next line ends a rest whether it is sung or not: the original sings it.
pub fn gaps(spans: &[[usize; 3]], sung: &[bool], length: usize) -> Vec<Rest> {
    let nexts = spans.iter().skip(1).map(|s| s[0]).chain(std::iter::once(length));
    spans
        .iter()
        .zip(nexts)
        .zip(sung)
        .filter(|((s, nxt), sung)| **sung && (*nxt as f64 - s[2] as f64) >= GAP * FPS)
        .map(|((s, nxt), _)| (s[0], s[2], nxt))
        .collect()
}

pub fn rt60(env_db: &[f64], stop_db: f64) -> f64 {
    let n = env_db.iter().position(|&x| x < stop_db).unwrap_or(env_db.len());
    if (n as f64) < 0.2 * FPS || env_db[0] - env_db[n - 1] < 10.0 {
        return f64::NAN;
    }
    let t: Vec<f64> = (0..n).map(|j| j as f64 / FPS).collect();
    let slope = crate::stats::polyfit_slope(&t, &env_db[..n]);
    if slope < 0.0 { -60.0 / slope } else { f64::NAN }
}

fn band_sum(v: &[[f32; NB]], a: usize, b: usize) -> [f64; NB] {
    let mut out = [0.0; NB];
    for row in clip(v, a as isize, b as isize) {
        for (o, &x) in out.iter_mut().zip(row) {
            *o += f64::from(x);
        }
    }
    out
}

fn sum32(v: &[f32], a: usize, b: usize) -> f64 {
    clip(v, a as isize, b as isize).iter().map(|&x| f64::from(x)).sum()
}

fn mean_at(v: &[f32], a: isize, b: isize) -> f64 {
    mean32(clip(v, a, b))
}

/// The noise under a recording, in all and per band: its power at the quietest moment of a rest.
fn noise(v: &Track, from: usize, to: usize) -> (f64, [f64; NB]) {
    const MOMENT: usize = 20;
    let level = |a: usize| mean_at(&v.k, a as isize, (a + MOMENT) as isize);
    let moments = (from..to.min(v.k.len()).saturating_sub(MOMENT)).step_by(MOMENT / 4);
    let Some(quietest) = moments.min_by(|&a, &b| level(a).total_cmp(&level(b))) else {
        return (0.0, [0.0; NB]);
    };
    let bands = band_sum(&v.bands, quietest, quietest + MOMENT);
    (level(quietest), bands.map(|x| x / MOMENT as f64))
}

/// A tail this far under its phrase is as good as none.
const NO_TAIL: f64 = -30.0;

/// What may be left of the music from frame `a` to `b`: as much as in the quietest seconds of the song, or as much as the
/// voice's own frames say, which is more where a limiter works. They say it in two ways, and over a rest each of them can
/// be far too much, so the smaller one counts. In all, and per band as a sum.
fn left_over(v: &Track, i: &Track, a: usize, b: usize, bleed: (f64, &[f64])) -> (f64, [f64; NB]) {
    let frames = a.min(i.k.len())..b.min(i.k.len());
    let left = |music: &dyn Fn(usize) -> f32, bleed: f64| {
        let sum = |share: &dyn Fn(usize) -> f64| frames.clone().map(|t| f64::from(music(t)) * share(t)).sum::<f64>();
        let [unsure, away] = v.left.each_ref().map(|x| sum(&|t| x.get(t).map_or(0.0, |&x| f64::from(x))));
        unsure.min(away).max(sum(&|_| 10f64.powf(bleed / 10.0)))
    };
    let all = left(&|t| i.k[t], bleed.0) / frames.len() as f64;
    (all, std::array::from_fn(|b| left(&|t| i.bands[t][b], bleed.1[b])))
}

/// What rests say about the reverb in them.
#[derive(Default)]
pub struct Tails {
    early: Vec<f64>,
    floor: Vec<f64>,
    decays: Vec<f64>,
    /// Per band, as sums: the tails, the lines before them, what may hide the tails, and of that the music and the noise.
    bands: [[f64; NB]; 5],
    mid: f64,
    side: f64,
}

impl Tails {
    /// One rest's as plain numbers, for `join`.
    pub fn flat(&self) -> Vec<f64> {
        let own = [self.early[0], self.floor[0], self.decays[0], self.mid, self.side];
        [&own[..], &self.bands.concat()].concat()
    }

    pub fn join<'a>(rests: impl Iterator<Item = &'a [f64]>) -> Tails {
        let mut all = Tails::default();
        for rest in rests {
            all.early.push(rest[0]);
            all.floor.push(rest[1]);
            all.decays.push(rest[2]);
            all.mid += rest[3];
            all.side += rest[4];
            all.bands
                .as_flattened_mut()
                .iter_mut()
                .zip(&rest[5..])
                .for_each(|(sum, x)| *sum += x);
        }
        all
    }
}

pub fn reverb(v: &Track, i: &Track, rests: &[Rest], bleed_db: f64, bleed_bands: &[f64]) -> [f64; 6] {
    tails(v, i, &smooth_db(&v.k), rests, (bleed_db, bleed_bands)).read(bleed_bands)
}

/// `lv` is the voice's level as `smooth_db` has it.
pub fn tails(v: &Track, i: &Track, lv: &[f64], rests: &[Rest], bleed: (f64, &[f64])) -> Tails {
    let (mut early, mut floor, mut decays) = (Vec::new(), Vec::new(), Vec::new());
    let (mut tail_b, mut body_b, mut noise_b) = ([0.0; NB], [0.0; NB], [0.0; NB]);
    let (mut music_b, mut hiss_b) = ([0.0; NB], [0.0; NB]);
    let left = |a: usize, b: usize| left_over(v, i, a, b, bleed);
    let (mut mid, mut side) = (0.0, 0.0);
    for &(a, end, nxt) in rests {
        let level = db(mean_at(&v.k, a as isize, end as isize));
        let (w0, w1) = (end + frames(0.1), end + frames(0.7));
        let (hiss, hiss_of) = noise(v, end, nxt);
        let ring = mean_at(&v.k, w0 as isize, (end + frames(0.3)) as isize);
        // What the noise hides may be a tail or not, unless the noise is so faint that it wouldn't count as one.
        let least = 4.0 * hiss;
        early.push(if ring > least {
            db(ring) - level
        } else if db(least) - level < NO_TAIL {
            FLOOR
        } else {
            f64::NAN
        });
        let (music, music_of) = left(w0, w1);
        floor.push(db(music) - level);
        let stop = nxt.min(end + frames(2.5));
        let stop_db = pymax(db(left(w0, stop).0) + 6.0, level - 50.0);
        decays.push(rt60(clip(lv, w0 as isize, stop as isize), pymax(stop_db, db(hiss) + 6.0)));
        let (tail, body) = (band_sum(&v.bands, w0, w1), band_sum(&v.bands, a, end));
        let under = hiss_of.map(|x| x * clip(&v.k, w0 as isize, w1 as isize).len() as f64);
        for b in 0..NB {
            tail_b[b] += (tail[b] - under[b]).max(0.0);
            body_b[b] += body[b];
            noise_b[b] += music_of[b].max(under[b]);
            music_b[b] += music_of[b];
            hiss_b[b] += under[b];
        }
        mid += sum32(&v.mid, w0, w1);
        side += sum32(&v.side, w0, w1);
    }
    Tails {
        early,
        floor,
        decays,
        bands: [tail_b, body_b, noise_b, music_b, hiss_b],
        mid,
        side,
    }
}

impl Tails {
    /// Reverb level, floor, decay, highs, lows and width, as `Space` keeps them.
    pub fn read(self, bleed_bands: &[f64]) -> [f64; 6] {
        let Tails {
            mut early,
            floor,
            decays,
            bands: [tail_b, body_b, noise_b, music_b, hiss_b],
            mid,
            side,
        } = self;
        early.retain(|x| x.is_finite());
        if early.is_empty() {
            return [f64::NAN; 6];
        }
        let shape: Vec<f64> = (0..NB)
            .map(|b| {
                if tail_b[b] > 4.0 * noise_b[b] {
                    db(tail_b[b]) - db(body_b[b])
                } else {
                    f64::NAN
                }
            })
            .collect();
        let bands = |lo: f64, hi: f64| (0..NB).filter(move |&b| T.centers[b] >= lo && T.centers[b] <= hi);
        let drowned = |b: usize| shape[b].is_nan() && music_b[b] > hiss_b[b] && bleed_bands[b] > NO_BLEED;
        // A band that the music may drown makes a part unreadable. The others can't stand in: no tail is even over a part.
        let part = |lo: f64, hi: f64| {
            if bands(lo, hi).any(drowned) {
                return f64::NAN;
            }
            nanmean(&bands(lo, hi).map(|b| shape[b]).collect::<Vec<_>>())
        };
        let mids = part(800.0, 2600.0);
        let finite: Vec<f64> = decays.into_iter().filter(|d| d.is_finite()).collect();
        let typical_early = median(&early);
        [
            pymax(typical_early, FLOOR),
            median(&floor),
            if finite.is_empty() { f64::NAN } else { median(&finite) },
            part(4000.0, 13000.0) - mids,
            part(100.0, 400.0) - mids,
            if typical_early > FLOOR {
                pymax(db(side) - db(mid), FLOOR)
            } else {
                FLOOR
            },
        ]
    }
}

/// The parts of `src` and of the `hit` right after it that are `lag` apart.
fn overlap<'a>(src: &'a [f64], hit: &'a [f64], lag: usize) -> (&'a [f64], &'a [f64]) {
    let start = src.len().saturating_sub(lag);
    let from = start + lag - src.len();
    let h = &hit[from.min(hit.len())..(from + src.len() - start).min(hit.len())];
    (&src[start..start + h.len()], h)
}

pub fn onset_match(src: &[f64], hit: &[f64], lag: usize) -> f64 {
    let (s, h) = overlap(src, hit, lag);
    let dot = |x: &[f64], y: &[f64]| x.iter().zip(y).map(|(a, b)| a * b).sum::<f64>();
    let norm = (dot(s, s) * dot(h, h)).sqrt();
    if norm > 0.0 { dot(s, h) / norm } else { 0.0 }
}

/// What a voice's echoes are found by.
pub struct Echoes<'a> {
    v: &'a Track,
    smoothed: Vec<f64>,
    /// Where notes start.
    onsets: Vec<f64>,
    /// How its level moves from one frame to the next, in dB.
    steps: Vec<f64>,
}

impl<'a> Echoes<'a> {
    pub fn of(v: &'a Track) -> Self {
        let smoothed = smooth(&v.k, 3);
        let level: Vec<f64> = smoothed.iter().map(|&x| db(x)).collect();
        let onset = |j: usize| (smoothed[j] - if j > 0 { smoothed[j - 1] } else { 0.0 }).max(0.0);
        Echoes {
            v,
            onsets: (0..smoothed.len()).map(onset).collect(),
            steps: (0..level.len()).map(|j| level[j] - level[j.saturating_sub(1)]).collect(),
            smoothed,
        }
    }

    /// The gaps without a sound that is louder than the phrase was: that was sung, not echoed.
    fn unsung(&self, gaps: &[Rest]) -> Vec<Rest> {
        let quiet = |&(a, end, nxt): &Rest| {
            let phrase = mean(&self.smoothed[a..end]);
            clip(&self.smoothed, end as isize, nxt as isize - 5).iter().all(|&x| x <= phrase)
        };
        gaps.iter().copied().filter(quiet).collect()
    }

    /// How closely the level around the end of each line rises and falls as it did `lag` frames before, as an echo's does.
    /// `onset_match` alone can't tell: one flicker in a reverb tail lines up with any one sung note.
    fn follow(&self, gaps: &[Rest], lag: usize, around: [f64; 2]) -> f64 {
        let one = |&(a, end, nxt): &Rest| {
            let [from, to] = around.map(|times| end as isize + (times * lag as f64) as isize);
            let (from, to) = (from.max((a + lag) as isize), to.min(nxt as isize - 5));
            let back = lag as isize;
            correlation(clip(&self.steps, from - back, to - back), clip(&self.steps, from, to))
        };
        mean(&gaps.iter().map(one).collect::<Vec<_>>())
    }

    /// Whether these rests have an echo `lag` frames after the voice, as near as a report wants it. A reverb, or an echo of another
    /// time, is followed more closely somewhere else.
    fn shows(&self, gaps: &[Rest], lag: usize) -> bool {
        let all: Vec<f64> = lags().map(|at| self.follow(gaps, at, REST)).collect();
        let (shorter, others) = all.split_at(lags().filter(|at| 10 * at <= 7 * lag).count());
        let best = shorter.len() + argmax(others);
        let Some(&there) = all.get(best) else { return false };
        // A frame is 10 ms, which is more than 5 % of a short echo. So where it lies between two of them counts.
        let time = lags().start as f64 + peak(&all, best) + ECHO_EARLY * FPS;
        there >= ECHO_SHARED && (time / lag as f64 - 1.0).abs() <= DELAY_TIME_TOL && shorter.iter().all(|&x| x <= ECHO_SHORTER * there)
    }

    /// The onsets in a line's last second and in the rest after it, if an echo could be heard there.
    fn around(&self, (a, end, nxt): Rest) -> Option<(&[f64], &[f64])> {
        let src = clip(&self.onsets, a.max(end.saturating_sub(frames(1.0))) as isize, end as isize);
        let hit = clip(&self.onsets, end as isize, nxt as isize);
        let k = &self.v.k;
        let tail = mean_at(k, (end + frames(0.1)) as isize, nxt as isize - 5);
        (src.iter().sum::<f64>() > 0.0 && tail > 1e-5 * mean_at(k, a as isize, end as isize)).then_some((src, hit))
    }

    /// The echo's own time, where the notes match best after `lag` frames. That can be two or three times as long: with the first
    /// repeat in the line, the voice's last note is held against a later one. So it is this time, or a half or a third of it,
    /// whichever the whole row follows best. One that is too long leaves the first repeat unexplained, and one that is too short
    /// what comes after it.
    fn own(&self, unsung: &[Rest], lag: usize) -> usize {
        let near = |at: usize| at - 1..=at + 1;
        let shorter = near((lag + 1) / 3).chain(near(lag.div_ceil(2))).filter(|at| lags().contains(at));
        let times: Vec<usize> = shorter.chain([lag]).collect();
        times[argmax(&times.iter().map(|&at| self.follow(unsung, at, ROW)).collect::<Vec<_>>())]
    }

    /// The time of the echo that sounds strongest in these rests, if there is one.
    fn strongest(&self, usable: &[Rest], unsung: &[Rest]) -> Option<usize> {
        let lags: Vec<usize> = lags().collect();
        let scores = |(src, hit): (&[f64], &[f64])| lags.iter().map(|&lag| onset_match(src, hit, lag)).collect::<Vec<_>>();
        let scores: Vec<Vec<f64>> = usable.iter().filter_map(|&rest| self.around(rest)).map(scores).collect();
        let total: Vec<f64> = (0..lags.len()).map(|j| scores.iter().map(|s| s[j]).sum()).collect();
        let best = argmax(&total);
        let lag = lags[best];
        let clear = total[best] >= 2.0 * median(&total) && total[best] / (scores.len() as f64) >= ECHO_CORR;
        (clear && self.follow(unsung, lag, REST) >= ECHO_FOLLOW).then(|| self.own(unsung, lag))
    }

    /// What one rest says about a `delay` that is in the song: how well its onsets and its level match, how loud the first
    /// repeat is, and how much the next one falls.
    pub fn at(&self, rest: Rest, delay: f64) -> [f64; 4] {
        let lag = (delay * FPS).round() as usize;
        let Some((src, hit)) = self.around(rest).filter(|_| delay.is_finite()) else {
            return [f64::NAN; 4];
        };
        let [level, feedback] = repeat(self.v, rest, lag).unwrap_or([f64::NAN; 2]);
        let follows = self.follow(&self.unsung(&[rest]), lag, REST);
        [onset_match(src, hit, lag), follows, level, feedback]
    }
}

/// How much narrower than the voice the rests are, in dB, when an echo fills them.
pub(crate) const ECHO_NARROWER: f64 = 6.0;
/// So many rests have to show an echo, and with fewer nobody can say that there is none. But a loud one joins the lines, and
/// leaves few of them. So two are enough where something else says that there is one.
pub const ECHO_RESTS: usize = 3;
pub const FEW_RESTS: usize = 2;

/// Whether an echo fills the rests: a reverb spreads, and repeats stay where the voice is.
pub fn echoing(tail_early: f64, tail_width: f64, width: f64) -> bool {
    tail_early > FLOOR + 0.5 && tail_width < width - ECHO_NARROWER
}

/// How many rests have to show an echo.
pub fn enough_rests(tail_early: f64, tail_width: f64, width: f64) -> usize {
    if echoing(tail_early, tail_width, width) {
        FEW_RESTS
    } else {
        ECHO_RESTS
    }
}

/// How loud the first repeat is in one rest, and how much the next one falls.
fn repeat(v: &Track, (a, end, nxt): Rest, lag: usize) -> Option<[f64; 2]> {
    if nxt - end < 2 * lag + 3 || end - a < lag {
        return None;
    }
    let src = mean_at(&v.k, (end - lag) as isize, end as isize);
    let w1 = mean_at(&v.k, (end + 3) as isize, (end + lag) as isize);
    let w2 = mean_at(&v.k, (end + lag + 3) as isize, (end + 2 * lag) as isize);
    let ratio = (w2 / w1.max(1e-12)).min(0.9);
    Some([db(w1 * (1.0 - ratio)) - db(src), db(ratio)])
}

/// The song's `delay` in only some of its rests, from what `Echoes::at` says about each. The whole song has shown it already,
/// so one rest is enough to say that it is there too, and either way of hearing it will do.
pub fn echo_over(delay: f64, rests: &[&[f64]]) -> [f64; 3] {
    let all = |n: usize| rests.iter().map(|r| r[n]).collect::<Vec<_>>();
    let follows = nanmean(&all(1));
    if follows >= ECHO_SHARED || (follows >= ECHO_FOLLOW && nanmean(&all(0)) >= ECHO_CORR) {
        [delay, nanmedian(&all(2)), nanmedian(&all(3))]
    } else {
        [f64::NAN; 3]
    }
}

/// How many frames after the voice an echo may come.
fn lags() -> std::ops::Range<usize> {
    frames(0.06)..frames(1.0)
}

/// The echo in a voice: its time, how loud it is, and how much it falls. If it can be heard at the time `known` from the
/// original, that is its time. Else it is that of the one that sounds strongest.
pub fn echo(v: &Track, rests: &[Rest], least: usize, known: f64) -> [f64; 3] {
    let heard = Echoes::of(v);
    let none = [f64::NAN; 3];
    let usable: Vec<Rest> = rests.iter().copied().filter(|&rest| heard.around(rest).is_some()).collect();
    let unsung = heard.unsung(&usable);
    if unsung.len() < least {
        return none;
    }
    let known = known.is_finite().then(|| (known * FPS).round() as usize);
    let Some(lag) = known
        .filter(|&lag| heard.shows(&unsung, lag))
        .or_else(|| heard.strongest(&usable, &unsung))
    else {
        return none;
    };
    let (level, feedback): (Vec<f64>, Vec<f64>) = usable.iter().filter_map(|&rest| repeat(v, rest, lag)).map(|[l, f]| (l, f)).unzip();
    let delay = lag as f64 / FPS;
    if level.is_empty() {
        return [delay, f64::NAN, f64::NAN];
    }
    [delay, median(&level), median(&feedback)]
}

pub fn tempo(inst_k: &[f32]) -> f64 {
    let level: Vec<f64> = inst_k.iter().map(|&x| db(f64::from(x))).collect();
    let mut flux: Vec<f64> = (0..level.len())
        .map(|j| (level[j] - if j > 0 { level[j - 1] } else { 0.0 }).max(0.0))
        .collect();
    let m = mean(&flux);
    flux.iter_mut().for_each(|x| *x -= m);
    let lags: Vec<usize> = ((FPS * 60.0 / 200.0) as usize..(FPS * 60.0 / 70.0) as usize).collect();
    let ac: Vec<f64> = lags
        .iter()
        .map(|&lag| flux[..flux.len() - lag].iter().zip(&flux[lag..]).map(|(a, b)| a * b).sum())
        .collect();
    60.0 * FPS / lags[argmax(&ac)] as f64
}

pub fn note_name(seconds: f64, bpm: f64) -> String {
    let beats = seconds * bpm / 60.0;
    let (value, name) = NOTES.iter().fold(NOTES[0], |best, &n| {
        if (beats / n.0).ln().abs() < (beats / best.0).ln().abs() {
            n
        } else {
            best
        }
    });
    if (beats / value - 1.0).abs() < 0.05 {
        format!("{name} at {bpm:.0} BPM")
    } else {
        format!("free time ({beats:.2} beats at {bpm:.0} BPM)")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reverb_level_is_the_mean_from_a_tenth_to_three_tenths_of_a_second_after_the_phrase() {
        let mut k = vec![0f32; 1000];
        for (a, end) in [(100, 200), (400, 500)] {
            k[a..end].fill(1.0);
            k[end + 10..end + 20].fill(0.1);
        }
        let v = Track {
            k,
            bands: vec![[0.0; NB]; 1000],
            mid: vec![0.0; 1000],
            side: vec![0.0; 1000],
            f0: vec![f32::NAN; 1000],
            ..Track::default()
        };
        let i = Track {
            k: vec![1.0; 1000],
            ..v.clone()
        };
        let [early, ..] = reverb(&v, &i, &[(100, 200, 400), (400, 500, 1000)], -120.0, &[-120.0; NB]);
        assert!((early - db(0.05)).abs() < 1e-5, "{early}");
    }

    #[test]
    fn a_reverbs_tone_is_not_read_where_the_music_may_drown_one_band_of_it() {
        // Two lines, each with 0.8 s of an even reverb 20 dB under it. The music has a bass 30 dB louder than the rest of it.
        let level = |t: usize| match t % 300 {
            100..200 => 1.0,
            200..280 => 0.01,
            _ => 1e-5,
        };
        let v = Track {
            k: (0..700).map(level).collect(),
            bands: (0..700).map(|t| [level(t); NB]).collect(),
            mid: vec![1.0; 700],
            side: vec![1.0; 700],
            ..Track::default()
        };
        let bass = argmax(&T.centers.map(|c| -(c - 125.0).abs()));
        let i = Track {
            k: vec![1.0; 700],
            bands: vec![std::array::from_fn(|b| if b == bass { 1000.0 } else { 1.0 }); 700],
            ..Track::default()
        };
        let read = |left: [f32; 2], bleed: f64| {
            let v = Track {
                left: left.map(|x| vec![x; 700]),
                ..v.clone()
            };
            let [_, floor, _, highs, lows, _] = reverb(&v, &i, &[(100, 200, 400), (400, 500, 700)], bleed, &[bleed; NB]);
            (floor, highs, lows)
        };
        let (floor, highs, lows) = read([0.0; 2], -80.0);
        assert!(
            (floor + 80.0).abs() < 1e-6 && highs.abs() < 1e-6 && lows.abs() < 1e-6,
            "{floor} {highs} {lows}"
        );
        // As much music in the rests as a limiter leaves, though the quietest seconds have next to none.
        let (floor, highs, lows) = read([1e-4; 2], -80.0);
        assert!(
            (floor + 40.0).abs() < 1e-4 && highs.abs() < 1e-6 && lows.is_nan(),
            "{floor} {highs} {lows}"
        );
        // Of two guesses the smaller one counts.
        for left in [[1e-4, 1e-6], [1e-6, 1e-4]] {
            let (floor, ..) = read(left, -80.0);
            assert!((floor + 60.0).abs() < 1e-4, "{floor} for {left:?}");
        }
        // A voice by itself has no music that could drown anything, not even above 8 kHz where this one has nothing.
        let dull = |t: usize| std::array::from_fn(|b| if T.centers[b] > 8100.0 { 0.0 } else { level(t) });
        let v = Track {
            bands: (0..700).map(dull).collect(),
            ..v.clone()
        };
        let [.., highs, _, _] = reverb(&v, &i, &[(100, 200, 400), (400, 500, 700)], NO_BLEED, &[NO_BLEED; NB]);
        assert!(highs.abs() < 1e-6, "{highs}");
    }

    #[test]
    fn an_echo_is_read_at_its_own_time_and_a_quiet_onset_is_none() {
        // Four lines, each with a rest after it.
        let read = |line: &dyn Fn(usize) -> f32, ends: usize| {
            let v = Track {
                k: (0..1200).map(|t| line(t % 300)).collect(),
                ..Track::default()
            };
            let rests: Vec<Rest> = (0..4).map(|n| (n * 300, n * 300 + ends, n * 300 + 300)).collect();
            let [delay, ..] = echo(&v, &rests, ECHO_RESTS, f64::NAN);
            // An echo of the song is also there in one line by itself.
            let [alone, ..] = echo_over(delay, &[&Echoes::of(&v).at(rests[0], delay)]);
            assert!(
                delay.is_nan() || alone == delay,
                "an echo every {delay} s isn't heard after the first line"
            );
            delay
        };
        // Notes from one frame to another, each as loud as it says, and all of them again and again `every` so many frames.
        let echoing = |notes: &[(usize, usize, f32)], every: f64, fall: f32, t: usize| -> f32 {
            let sung = |back: usize| {
                notes
                    .iter()
                    .filter(|n| (n.0 + back..n.1 + back).contains(&t))
                    .map(|n| n.2)
                    .sum::<f32>()
            };
            // One that comes between two frames is in both.
            let repeat = |n: usize| {
                let (at, part) = ((n as f64 * every) as usize, (n as f64 * every).fract() as f32);
                fall.powi(n as i32) * (sung(at) * (1.0 - part) + sung(at + 1) * part)
            };
            1e-6 + (0..8).map(repeat).sum::<f32>()
        };
        // One repeat counts as part of the line, or two. Then the last note is held against the next one, and matches best.
        let loud = [(20, 35, 0.5), (70, 85, 0.5), (95, 105, 0.5)];
        for (every, ends) in [(30.5, 136), (91.0 / 3.0, 170)] {
            let delay = read(&|t| echoing(&loud, every, 0.4, t), ends);
            assert!((FPS * delay - every).abs() < 0.6, "heard an echo of {every} frames every {delay} s");
        }
        // Notes at half the echo's time, and a breath in the rest. Up to the first repeat, the level follows that time more closely.
        let even = [(5, 16, 0.25), (20, 48, 0.25), (50, 69, 0.5)];
        let breath = |t: usize| if (79..107).contains(&t) { 0.01 } else { 0.0 };
        assert_eq!(read(&|t| echoing(&even, 60.0, 0.4, t) + breath(t), 69), 0.6);
        // A breath long after the first repeat. One line by itself shows the echo only right after its end.
        let short = [(0, 8, 0.1), (13, 46, 0.25), (48, 62, 0.1)];
        let late = |t: usize| if (127..133).contains(&t) { 0.1 } else { 0.0 };
        assert_eq!(read(&|t| echoing(&short, 40.0, 0.1, t) + late(t), 62), 0.4);
        // A line that ends in a loud onset and, 0.35 s later, a soft one. The rest repeats the soft one.
        let flicker = |t: usize| match t {
            135..140 => 1.0,
            0..145 => 0.5,
            145..160 => 0.5 * 0.02f32.powf((t - 145) as f32 / 15.0),
            170..175 => 0.1,
            240..245 => 0.01,
            200..300 => 0.001,
            _ => 0.01,
        };
        let delay = read(&flicker, 200);
        assert!(delay.is_nan(), "heard an echo every {delay} s");
    }
}
