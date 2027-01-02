//! How much of a gap in tone an EQ mends, and what it leaves. Two singers never have the same tone, and nobody can hear in one
//! song which part of the gap is the voice and which is the mix. So meek goes a part of the way, once, and says what is left.

use serde::Serialize;

use crate::compare::{Band, Fit, Kind, Tone, WORTH, fit_most, has_signal, high_cut, low_cut, response, rms, round1, under_loudest};
use crate::dsp::{NB, T};
use crate::features::Profile;
use crate::fmt::num;
use crate::parts::{all_but_odd, odd_tones};
use crate::stats::{mean, pymax};

/// How much of the gap meek mends. All of it copies the other singer. This number is all there is to change when better
/// recordings say so: everything else here follows it.
pub const SHARE: f64 = 0.4;
/// No band of a gap counts for more than this, in dB, up or down from its middle. It is as far as one bell goes. Without it,
/// shelves on top of each other went after treble that one of the two hardly has, and turned up that is hiss. Bands can still
/// add up to more than one of them does alone, which is meant: see the negative results in the README.
const MOST: f64 = 12.0;
/// This far apart over one of `REGIONS`, in dB, is a lot for two voices, and worth a look at the microphone. It is no proof: of
/// 15 pairs of real singers in the same mix, 5 were.
pub const VOICES: f64 = 6.0;
/// What is left is worth a word from here on, in dB.
const HEARD: f64 = 2.0;
/// Low, middle and high, as the page has its words for them.
const REGIONS: [[f64; 2]; 3] = [[0.0, 900.0], [900.0, 4000.0], [4000.0, f64::INFINITY]];
/// Where cuts take more than this from a band, in dB, no EQ is fitted to what is left of it.
const EMPTY: f64 = -20.0;

type Bands = [f64; NB];

/// Three digits, like the numbers people type into a plugin.
fn tidy(hz: f64) -> f64 {
    let size = 10f64.powf(hz.log10().floor() - 2.0);
    let digits = if size < 1.0 { (-size.log10()).ceil() as usize } else { 0 };
    format!("{:.digits$}", (hz / size).round() * size).parse().unwrap_or(hz)
}

/// What some bands do together, a third of an octave at a time.
pub fn does(bands: &[Band]) -> Bands {
    let mut out = [0.0; NB];
    for band in bands {
        out.iter_mut().zip(response(band)).for_each(|(sum, x)| *sum += x);
    }
    out
}

fn minus(a: &[f64], b: &[f64]) -> Bands {
    std::array::from_fn(|n| a[n] - b[n])
}

fn level(x: &Bands, on: &[bool; NB]) -> f64 {
    mean(&(0..NB).filter(|&b| on[b]).map(|b| x[b]).collect::<Vec<_>>())
}

/// How far from flat some bands are, in dB rms. Their level doesn't count: that is the fader's.
fn uneven(x: &Bands, on: &[bool; NB]) -> f64 {
    let m = level(x, on);
    rms(&(0..NB).filter(|&b| on[b]).map(|b| x[b] - m).collect::<Vec<_>>())
}

/// Over about an octave and a third. Singers differ in narrow bands, and most mixes don't.
fn smooth(x: &Bands, on: &[bool; NB]) -> Bands {
    std::array::from_fn(|b| {
        let near = [(-2, 0.5), (-1, 1.0), (0, 1.0), (1, 1.0), (2, 0.5)];
        let near = near.iter().filter_map(|&(by, w)| Some((b.checked_add_signed(by)?, w)));
        let (sum, all) = near
            .filter(|&(n, _)| n < NB && on[n])
            .fold((0.0, 0.0), |(sum, all), (n, w)| (sum + w * x[n], all + w));
        if on[b] { sum / all } else { 0.0 }
    })
}

/// A stretch where yours differs from the original. `db` is how far yours is over it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Gap {
    pub from: Option<f64>,
    pub to: Option<f64>,
    pub db: f64,
}

impl Gap {
    /// Every region in `x`, which says for some bands how far yours is over the original, and how many of them each has.
    fn regions(x: impl Fn(usize) -> Option<f64>) -> impl Iterator<Item = (Gap, usize)> {
        REGIONS.iter().filter_map(move |&[from, to]| {
            let here: Vec<f64> = (0..NB).filter(|&b| (from..to).contains(&T.centers[b])).filter_map(&x).collect();
            let gap = Gap {
                from: (from > 0.0).then_some(from),
                to: to.is_finite().then_some(to),
                db: mean(&here),
            };
            (!here.is_empty()).then_some((gap, here.len()))
        })
    }

    /// The region furthest off in `x`.
    pub(crate) fn furthest(x: impl Fn(usize) -> Option<f64>) -> Option<Gap> {
        let each = Gap::regions(x).map(|(gap, _)| gap);
        each.max_by(|a, b| a.db.abs().total_cmp(&b.db.abs()))
    }

    /// The region to name if any is `db` off: the one that makes up most of the difference. A voice sung high has only two bands
    /// under 900 Hz, and where its treble is missing they stand out the most, although nothing is wrong with them.
    fn to_name(x: impl Fn(usize) -> Option<f64>, db: f64) -> Option<Gap> {
        let all: Vec<(Gap, usize)> = Gap::regions(x).collect();
        let is_off = all.iter().any(|(gap, _)| gap.db.abs() >= db);
        let most = |(gap, bands): &(Gap, usize)| gap.db * gap.db * *bands as f64;
        let named = all.into_iter().max_by(|a, b| most(a).total_cmp(&most(b)));
        named.filter(|_| is_off).map(|(gap, _)| gap)
    }

    /// Such as `8 dB under the original from 4 kHz`.
    fn said(&self) -> String {
        let hz = |f: f64| {
            if f < 1000.0 {
                format!("{f} Hz")
            } else {
                format!("{} kHz", f / 1000.0)
            }
        };
        let place = match (self.from, self.to) {
            (Some(from), Some(to)) => format!("from {} to {}", hz(from), hz(to)),
            (Some(from), None) => format!("from {}", hz(from)),
            (None, to) => format!("below {}", to.map_or_else(String::new, hz)),
        };
        let way = if self.db > 0.0 { "over" } else { "under" };
        format!("{} dB {way} the original {place}", num(self.db.abs(), 0))
    }
}

impl Fit {
    /// What there is to say about the tone beside the bands, if anything: how far off it is, and why meek leaves that. A take
    /// that was a lot off stays that after a match, so its microphone is still named then.
    fn why(&self) -> Option<String> {
        let settled = self.bands.is_empty();
        let what = match (&self.off, &self.left) {
            (Some(off), Some(left)) if settled && (off.from, off.to) == (left.from, left.to) => {
                Some(format!("Still {}, and {} dB in your take.", left.said(), num(off.db.abs(), 0)))
            }
            (Some(off), Some(left)) if settled => Some(format!("{} in your take, and still {}.", off.said(), left.said())),
            // By hand or with a cut, all of it is mended.
            (Some(_), None) if settled => None,
            (Some(off), _) => Some(format!("{} in your take.", off.said())),
            (None, Some(left)) if settled => Some(format!("Still {}.", left.said())),
            (None, Some(left)) => Some(format!("meek's EQ would leave {}.", left.said())),
            (None, None) => None,
        };
        let is_far = self.off.is_some() || self.left.as_ref().is_some_and(|x| x.db.abs() >= VOICES);
        let why = if is_far {
            "That is a lot: it may be the microphone, the original's mix, or a voice that is very different. Go by ear."
        } else {
            "That may be your voice, the microphone or the mix. meek can't tell which, so go by ear."
        };
        what.map(|what| format!("{what} {why}"))
    }
}

/// Where an EQ should end up, from the take as it was recorded.
struct Aim {
    /// The bands in which the take has something to compare.
    both: [bool; NB],
    /// Those of them that are still there after the cuts.
    on: [bool; NB],
    floor_hz: f64,
    /// What yours lacks, the same beside the cuts, and that without what only a few bands say.
    gap: Bands,
    wide: Bands,
    cuts: Vec<Band>,
    /// meek's own EQ, without the cuts.
    own: Vec<Band>,
    off: Option<Gap>,
}

/// From where the tone is compared: under it you hear the singer and not the mix.
pub(crate) fn floor_of(r: &Profile, u: &Profile) -> (bool, f64) {
    let (rf0, uf0) = (r.f0[1], u.f0[1]);
    let pitched = rf0.is_finite() && uf0.is_finite();
    (pitched, if pitched { 1.5 * pymax(rf0, uf0) } else { 500.0 })
}

/// The bands in which both voices have something to compare.
fn compared(r: &Profile, u: &Profile) -> [bool; NB] {
    let floor_hz = floor_of(r, u).1;
    let (orig, yours) = (has_signal(r), has_signal(u));
    std::array::from_fn(|b| T.centers[b] >= floor_hz && orig[b] && yours[b])
}

/// The cuts that the original has and yours hasn't. The high one comes first, and a low one never without it.
pub(crate) fn cuts(r: &Profile, u: &Profile) -> Vec<Band> {
    let (pitched, floor_hz) = floor_of(r, u);
    let mut now = under_loudest(u);
    let Some(high) = high_cut(r, &now, floor_hz).filter(|_| pitched) else {
        return Vec::new();
    };
    now.iter_mut().zip(response(&high)).for_each(|(x, does)| *x += does);
    // A telephone ends in a wall, and one cut leaves some of yours behind it.
    let steeper = high_cut(r, &now, floor_hz);
    let all = [high].into_iter().chain(steeper).chain(low_cut(r, u));
    all.map(|b| Band { freq: tidy(b.freq), ..b }).collect()
}

impl Aim {
    fn of(r: &Profile, u: &Profile) -> Aim {
        let (cuts, floor_hz, both) = (cuts(r, u), floor_of(r, u).1, compared(r, u));
        let cut = does(&cuts);
        let on = std::array::from_fn(|b| both[b] && cut[b] > EMPTY);
        let whole = minus(&r.tone, &u.tone);
        let gap = minus(&whole, &cut);
        let (soft, m, yours) = (smooth(&gap, &on), level(&gap, &on), has_signal(u));
        let middle = level(&soft, &on);
        let wide = soft.map(|x| (x - middle).clamp(-MOST, MOST));
        // Where a cut left nothing of the original, there is no number but what the cut takes away.
        let over = |b: usize| {
            let gone = !cuts.is_empty() && !on[b] && yours[b] && T.centers[b] >= floor_hz;
            let over = if both[b] { m - whole[b] } else { -cut[b] };
            (on[b] || gone).then_some(over)
        };
        let off = Gap::to_name(over, VOICES);
        let mut aim = Aim {
            both,
            on,
            floor_hz,
            gap,
            wide,
            own: Vec::new(),
            off,
            cuts,
        };
        aim.own = aim.fit(&[0.0; NB], aim.cuts.len());
        aim
    }

    /// The EQ from `there` to the nearest point between meek's own and the original's tone: whoever went further by hand, but no
    /// further than the original, is fine. `taken` bands are cuts already.
    fn fit(&self, there: &Bands, taken: usize) -> Vec<Band> {
        let (m, now) = (level(&self.wide, &self.on), level(there, &self.on));
        let want: Vec<f64> = (0..NB)
            .map(|b| {
                let (all, there) = (self.wide[b] - m, there[b] - now);
                let (own, all) = (SHARE * all - there, all - there);
                let near = if own.abs() < all.abs() { own } else { all };
                if self.on[b] && own * all > 0.0 { near / SHARE } else { 0.0 }
            })
            .collect();
        // Bells and shelves are found in the whole gap, and then turned a part of the way. What a band is worth counts after that.
        let (bands, ..) = fit_most(&want, &self.on, self.floor_hz, WORTH.map(|x| x / SHARE), 4 - taken);
        let turned = |b: Band| Band {
            freq: tidy(b.freq),
            gain: round1(b.gain * SHARE),
            ..b
        };
        bands.into_iter().map(turned).collect()
    }

    /// What is missing once EQs have `done` this much. Nothing, if meek's own would bring the tone no nearer to the original's.
    fn asks(&self, done: &Bands) -> Vec<Band> {
        // Under half of what the cuts of a kind take an octave past their corner, they aren't there.
        let there = |cut: &&Band| {
            let past = if cut.kind == Kind::HighCut {
                cut.freq * 2.0
            } else {
                cut.freq / 2.0
            };
            let off = |b: usize| (T.centers[b] / past).ln().abs();
            let at = (0..NB).min_by(|&a, &b| off(a).total_cmp(&off(b))).unwrap_or(0);
            let same: Vec<Band> = self.cuts.iter().filter(|c| c.kind == cut.kind).cloned().collect();
            done[at] <= does(&same)[at] / 2.0
        };
        let (have, missing): (Vec<&Band>, Vec<&Band>) = self.cuts.iter().partition(there);
        let done = minus(done, &does(&have.into_iter().cloned().collect::<Vec<_>>()));
        let far = |set: &Bands| uneven(&minus(&self.gap, set), &self.on);
        let is_near = far(&done) - far(&does(&self.own)) < WORTH[1];
        if missing.is_empty() && is_near {
            return Vec::new();
        }
        let rest = if is_near { Vec::new() } else { self.fit(&done, missing.len()) };
        missing.into_iter().cloned().chain(rest).collect()
    }
}

/// The tone of two voices side by side, and the EQ that brings yours a part of the way to the original's.
pub(crate) struct Once {
    aim: Aim,
    /// The lines it goes by: those that count, without the parts whose tone is another one than the rest's.
    pub(crate) lines: Vec<bool>,
}

impl Once {
    pub(crate) fn of(r: &Profile, u: &Profile, counts: &[bool]) -> Once {
        let lines = all_but_odd(r, &odd_tones(r, u, counts), counts);
        let aim = Aim::of(&r.over(&lines), &u.over(&lines));
        Once { aim, lines }
    }

    /// Whether meek leaves some of the tone on purpose. Of every bell and shelf it leaves more than half, and what only narrow
    /// bands say it doesn't touch.
    pub(crate) fn leaves(&self, tone: &Tone) -> bool {
        !self.aim.own.is_empty() || tone.fit.as_ref().is_some_and(|fit| fit.after >= HEARD || fit.left.is_some())
    }

    pub(crate) fn tone(&self, r: &Profile, u: &Profile) -> Tone {
        let (pitched, floor_hz) = floor_of(r, u);
        let now = compared(r, u);
        let on = std::array::from_fn(|b| now[b] && self.aim.both[b]);
        let kept: Vec<usize> = (0..NB).filter(|&b| on[b]).collect();
        let fit = (!kept.is_empty()).then(|| {
            let bands = self.aim.asks(&[0.0; NB]);
            let now = minus(&r.tone, &u.tone);
            let then = minus(&now, &does(&bands));
            let (m, still) = (level(&now, &on), level(&then, &on));
            let left = Gap::to_name(|b| on[b].then(|| still - then[b]), HEARD).filter(|x| x.db.abs().round() >= HEARD);
            let fit = Fit {
                top_hz: kept.iter().map(|&b| T.centers[b]).fold(f64::NEG_INFINITY, f64::max),
                before: uneven(&now, &on),
                after: uneven(&then, &on),
                by_band: kept.iter().map(|&b| [T.centers[b], m - now[b]]).collect(),
                bands,
                off: self.aim.off.clone(),
                left,
                says: None,
            };
            Fit { says: fit.why(), ..fit }
        });
        Tone { pitched, floor_hz, fit }
    }
}
