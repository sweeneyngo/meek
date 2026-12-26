//! What is off in only one part of the song. Every unit is set once for the whole song, so nothing there can put it right.

use std::cell::OnceCell;

use serde::Serialize;

use crate::compare::{Band, Delay, Fit, Row, Status, WORTH, delay, fit_most, has_signal, measured};
use crate::dsp::{NB, T};
use crate::features::Profile;
use crate::stats::mean;
use crate::tone::{Gap, VOICES, cuts, does, floor_of};

/// How often what counts as the same a part has to be off by. Its few lines are less sure than a whole song, and half of this
/// is only `Close` on a lamp.
const CLEARLY: f64 = 2.0;
/// As far as one band of an EQ goes, in dB.
const MOST: f64 = 12.0;
/// A band that one of two parts has lost counts as this far off at most, in dB, or it would pull all the others along.
const GONE: f64 = 24.0;

/// One reading that is off in one part of the song, and not in the rest of it. It may be a mix that changes there, or a singer
/// who does, and nobody can tell those apart by the numbers.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Odd {
    /// The part's name. All parts with the same name are one.
    pub part: String,
    pub key: &'static str,
    pub label: &'static str,
    /// How far off yours is there.
    pub diff: f64,
    pub advice: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fit: Option<Fit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delay: Option<Delay>,
}

/// Both voices over some lines, for everything a lamp goes by. The level isn't here: it has its own row for each part, and
/// moves with them.
struct Heard {
    r: Profile,
    u: Profile,
    tone: OnceCell<Tilt>,
}

/// How far yours is from the original in one part, band by band and cut by cut.
struct Tilt {
    gaps: [Option<f64>; NB],
    cuts: Vec<Band>,
    floor_hz: f64,
}

impl Tilt {
    fn of(r: &Profile, u: &Profile) -> Tilt {
        let (floor_hz, orig, yours) = (floor_of(r, u).1, has_signal(r), has_signal(u));
        let on = |b: usize| T.centers[b] >= floor_hz && yours[b];
        let gap = |b: usize| u.tone[b] - r.tone[b];
        let both: Vec<f64> = (0..NB).filter(|&b| on(b) && orig[b]).map(gap).collect();
        let level = mean(&both);
        // Where the original has next to nothing, it has at most what was read there.
        let at = |b: usize| (gap(b) - level).max(if orig[b] { f64::NEG_INFINITY } else { 0.0 });
        Tilt {
            gaps: std::array::from_fn(|b| (on(b) && !both.is_empty()).then(|| at(b).clamp(-GONE, GONE))),
            cuts: cuts(r, u),
            floor_hz,
        }
    }

    fn is_cut(&self) -> bool {
        !self.cuts.is_empty()
    }

    /// How far this part is from another. Both have the same singer, so all of it is the mix.
    fn from(&self, rest: &Tilt) -> [Option<f64>; NB] {
        let apart = |b: usize| Some(self.gaps[b]? - rest.gaps[b]?);
        let all: Vec<f64> = (0..NB).filter_map(apart).collect();
        let level = mean(&all);
        std::array::from_fn(|b| Some(apart(b)? - level))
    }

    /// The EQ that would bring this part to where the rest is.
    fn fit(&self, rest: &Tilt) -> Fit {
        let (apart, cut) = (self.from(rest), if rest.is_cut() { Vec::new() } else { self.cuts.clone() });
        let (mask, shape) = (apart.map(|x| x.is_some()), does(&cut));
        let target: Vec<f64> = (0..NB).map(|b| -apart[b].unwrap_or(0.0) - shape[b].max(-GONE)).collect();
        let (more, before, after) = fit_most(&target, &mask, self.floor_hz, WORTH, 4 - cut.len());
        let by_band: Vec<[f64; 2]> = (0..NB).filter_map(|b| Some([T.centers[b], apart[b]?])).collect();
        Fit {
            top_hz: by_band.last().map_or(0.0, |x| x[0]),
            before,
            after,
            bands: [cut, more].concat(),
            by_band,
            has_eq: false,
            off: Gap::furthest(|b| apart[b]),
            left: None,
            says: None,
        }
    }
}

const ROWS: [(&str, &str); 7] = [
    ("micro", "Syllable dynamics"),
    ("tail_early", "Reverb level"),
    ("tail_rt60", "Reverb decay"),
    ("tail_highs", "Reverb highs"),
    ("tail_lows", "Reverb lows"),
    ("tail_width", "Reverb width"),
    ("width", "Vocal width"),
];

/// The gain of the band that does the most, with its sign. A cut has none, and does more than any other. No test notices
/// if that goes: every made-up phone part also needed a bell of 12 dB.
fn largest(bands: &[Band]) -> f64 {
    let gains = bands.iter().map(|b| if b.kind.cuts() { -MOST } else { b.gain });
    gains.fold(0.0, |most: f64, x| if x.abs() > most.abs() { x } else { most })
}

impl Heard {
    fn of(r: Profile, u: Profile) -> Heard {
        let tone = OnceCell::new();
        Heard { r, u, tone }
    }

    fn row(&self, key: &str) -> Option<Row> {
        let &(key, label) = ROWS.iter().find(|x| x.0 == key)?;
        let row = measured(key, label, [self.r.get(key), self.u.get(key)], None, (&self.r, &self.u));
        (row.status != Status::Unknown).then_some(row)
    }

    fn tone(&self) -> &Tilt {
        self.tone.get_or_init(|| Tilt::of(&self.r, &self.u))
    }

    fn delay(&self) -> Option<Delay> {
        Some(delay(&self.r, &self.u)).filter(|d| d.status == Status::Fix)
    }

    /// How far off a reading is, as many times as what counts as the same, and which way. Nothing where it is close enough,
    /// or where nobody can tell.
    fn off(&self, key: &str) -> Option<f64> {
        match key {
            // By itself it may be the voice's, so it only says which of two parts is further from the original.
            "tone" => Gap::furthest(|b| self.tone().gaps[b]).map(|x| CLEARLY * x.db / VOICES),
            "delay" => self.delay().map(|d| d.far()),
            _ => self.row(key).filter(|r| r.status == Status::Fix).map(|r| r.diff / r.tol),
        }
    }

    /// How far off a reading is from where the `rest` of the song has it. A match puts the song in the middle, and then
    /// neither may be far off by itself.
    fn from(&self, rest: &Heard, key: &str) -> f64 {
        let far = match key {
            "tone" if self.tone().is_cut() != rest.tone().is_cut() => Some(2.0 * CLEARLY),
            "tone" => {
                let apart = self.tone().from(rest.tone());
                Gap::furthest(|b| apart[b]).map(|x| CLEARLY * x.db / VOICES)
            }
            "delay" => None,
            _ => self.row(key).zip(rest.row(key)).map(|(a, b)| (a.diff - b.diff) / a.tol),
        };
        far.filter(|x| x.is_finite()).unwrap_or(0.0)
    }

    /// The larger of the two, as long as the rest isn't further off: then the rest is what is odd.
    fn far(&self, rest: &Heard, key: &str) -> f64 {
        let [own, others] = [self, rest].map(|x| x.off(key).unwrap_or(0.0).abs());
        match key {
            // The one with the cut is the one that has something of its own.
            "tone" if self.tone().is_cut() && !rest.tone().is_cut() => self.from(rest, key).abs(),
            "tone" if own < others || rest.tone().is_cut() != self.tone().is_cut() => 0.0,
            "tone" => self.from(rest, key).abs(),
            _ if own < others => own,
            _ => own.max(self.from(rest, key).abs()),
        }
    }

    /// Whether `other` differs from the original the same way.
    fn same_way(&self, other: &Heard, key: &str) -> bool {
        match key {
            // What a cut takes away isn't in the bands that both have, so there the shapes may say anything.
            "tone" => {
                let both = self.tone().gaps.iter().zip(&other.tone().gaps);
                let alike = both.filter_map(|(a, b)| Some((*a)? * (*b)?)).sum::<f64>() > 0.0;
                alike || (self.tone().is_cut() && other.tone().is_cut())
            }
            "delay" => {
                let kind = |x: &Heard| x.delay().map(|d| (d.orig.is_some(), d.yours.is_some()));
                kind(self) == kind(other)
            }
            _ => self
                .row(key)
                .zip(other.row(key))
                .is_some_and(|(a, b)| a.diff.signum() == b.diff.signum()),
        }
    }

    /// Whether `other` is off the same way, and at least half as far. Then this isn't what one part has.
    fn shares(&self, other: &Heard, key: &str) -> bool {
        if key == "tone" {
            let cut = self.tone().is_cut() && other.tone().is_cut();
            return cut || self.from(other, key).abs() < CLEARLY;
        }
        let far = self.off(key).zip(other.off(key));
        far.is_some_and(|(a, b)| key == "delay" || 2.0 * b.abs() >= a.abs()) && self.same_way(other, key)
    }
}

fn count(lines: &[bool]) -> usize {
    lines.iter().filter(|line| **line).count()
}

/// Whether a line is in the part of this name.
fn within(r: &Profile, line: usize, name: &str) -> bool {
    let middle = f64::midpoint(r.phrases[line][0], r.phrases[line][1]);
    r.sections.iter().any(|s| s.2 == name && s.0 <= middle && middle < s.1)
}

/// The parts whose tone is another one than the rest's. Whatever is set for the song must not go by them.
pub(crate) fn odd_tones(r: &Profile, u: &Profile, counts: &[bool]) -> Vec<Odd> {
    odd_in(r, u, counts, &["tone"])
}

/// The lines that count, without those of odd parts.
pub(crate) fn all_but_odd(r: &Profile, odd: &[Odd], counts: &[bool]) -> Vec<bool> {
    let is_odd = |p: usize| odd.iter().any(|x| within(r, p, &x.part));
    let rest: Vec<bool> = (0..counts.len())
        .map(|p| counts[p] && !(p < r.phrases.len() && is_odd(p)))
        .collect();
    if rest.contains(&true) { rest } else { counts.to_vec() }
}

/// What is off in only one part, the furthest first. `counts` are the lines that you sing. A part is held against the rest of
/// the song, without the parts that share what it has. It counts as off if it still is without any one of its lines, so a part
/// of one line never does, and neither does anything if only one line is left to hold it against.
pub fn odd(r: &Profile, u: &Profile, counts: &[bool]) -> Vec<Odd> {
    let keys: Vec<&'static str> = ROWS.iter().map(|x| x.0).chain(["tone", "delay"]).collect();
    odd_in(r, u, counts, &keys)
}

fn odd_in(r: &Profile, u: &Profile, counts: &[bool], keys: &[&'static str]) -> Vec<Odd> {
    if r.lines.len() != counts.len() || u.lines.len() != counts.len() {
        return Vec::new();
    }
    let hear = |lines: &[bool]| Heard::of(r.glance(lines, &r.basis(lines)), u.glance(lines, &u.basis(lines)));
    let mut names: Vec<&str> = r.sections.iter().map(|s| s.2.as_str()).collect();
    names.sort_unstable();
    names.dedup();
    let lines = |name: &str| -> Vec<bool> { (0..counts.len()).map(|p| counts[p] && within(r, p, name)).collect() };
    let sung = names
        .iter()
        .map(|name| (*name, lines(name)))
        .filter(|(_, here)| here.contains(&true));
    let parts: Vec<(&str, Vec<bool>, Heard)> = sung.map(|(name, here)| (name, here.clone(), hear(&here))).collect();
    let whole = hear(counts);
    let mut found = Vec::new();
    for (name, here, part) in parts.iter().filter(|(_, here, _)| count(here) > 1) {
        let basis = OnceCell::new();
        for &key in keys {
            let Some(own) = part.off(key) else { continue };
            let others = parts.iter().filter(|(other, _, heard)| other != name && !part.shares(heard, key));
            let mut rest = vec![false; counts.len()];
            for (_, lines, _) in others {
                rest.iter_mut().zip(lines).for_each(|(rest, line)| *rest |= line);
            }
            if count(&rest) < 2 {
                continue;
            }
            let rest = hear(&rest);
            // What the song as a whole clearly has, and the rest of it too, is the song's and not this part's.
            // A tone all through may be the voice's, and is no reason not to name the part that differs from it.
            let song = key != "tone" && whole.off(key).is_some_and(|x| x.abs() >= CLEARLY) && part.same_way(&whole, key);
            if song && rest.off(key).is_some() && part.same_way(&rest, key) {
                continue;
            }
            if part.far(&rest, key) < CLEARLY {
                continue;
            }
            let (of_r, of_u) = basis.get_or_init(|| (r.basis(here), u.basis(here)));
            let still = |p: usize| {
                let left: Vec<bool> = (0..here.len()).map(|q| here[q] && q != p).collect();
                let without = Heard::of(r.glance(&left, of_r), u.glance(&left, of_u));
                without.far(&rest, key) >= CLEARLY / 2.0 && part.same_way(&without, key)
            };
            // The first line that settles it is enough.
            if (0..here.len()).filter(|&p| here[p]).all(still) {
                found.push((own.abs(), Odd::of(name, key, part, &rest)));
            }
        }
    }
    found.sort_by(|a, b| b.0.total_cmp(&a.0));
    found.into_iter().map(|(_, odd)| odd).collect()
}

impl Odd {
    fn of(part: &str, key: &'static str, heard: &Heard, rest: &Heard) -> Odd {
        let (fit, delay) = (
            (key == "tone").then(|| heard.tone().fit(rest.tone())),
            heard.delay().filter(|_| key == "delay"),
        );
        let (label, diff, advice) = match (&fit, &delay, heard.row(key)) {
            (Some(fit), ..) => ("Tone", largest(&fit.bands), fit.asks()),
            (_, Some(delay), _) if delay.orig.is_none() => ("Delay", f64::NAN, format!("{}: switch it off there", delay.advice)),
            (_, Some(delay), _) => ("Delay", f64::NAN, delay.advice.clone()),
            (.., Some(row)) => (row.label, row.diff, row.advice),
            _ => ("", f64::NAN, String::new()),
        };
        Odd {
            part: part.to_string(),
            key,
            label,
            diff,
            advice,
            fit,
            delay,
        }
    }
}
