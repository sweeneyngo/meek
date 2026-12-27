//! What is off in only one part of the song, and which parts a reverb or an echo gets values of its own in. A singer who changes
//! there reads much like a mix that does, so everything else waits until someone asks for it.

use std::cell::OnceCell;

use serde::Serialize;

use crate::chain::Chain;
use crate::compare::{Band, Delay, Fit, REVERB_ROOM, Row, Status, WORTH, delay, fit_most, has_signal, measured};
use crate::dsp::{NB, T};
use crate::features::Profile;
use crate::mixer::{Rig, Take};
use crate::recipe::Unit;
use crate::space::{ECHO_NARROWER, ECHO_RESTS, FEW_RESTS, FLOOR, echo, echoing, enough_rests, gaps};
use crate::stats::mean;
use crate::tone::{Gap, VOICES, cuts, does, floor_of};

/// How often what counts as the same a part has to be off by. Its few lines are less sure than a whole song, and half of this
/// is only `Close` on a lamp.
const CLEARLY: f64 = 2.0;
/// As far as one band of an EQ goes, in dB.
const MOST: f64 = 12.0;
/// A band that one of two parts has lost counts as this far off at most, in dB, or it would pull all the others along.
const GONE: f64 = 24.0;
/// What a reverb is read by, besides its width.
const TAILS: [&str; 4] = ["tail_early", "tail_rt60", "tail_highs", "tail_lows"];
/// How much louder than the original's your tail has to be to be too wet for sure, in dB. What the music may hide in the original is
/// no louder than what is read there.
const TOO_WET: f64 = 6.0;
/// How much softer than the original's your tail has to be to be too dry for sure where only one rest is left to hear it in, in dB.
/// A breath of the other singer's in that rest can be as loud, but it makes no voice wider.
const TOO_DRY: f64 = 12.0;
/// How much wetter or drier than the rest of the song a part has to be by both of two readings, in dB. Alike parts, singers who change
/// and doubles never came to 3 in both, and parts that differ by 6 dB or more mostly did.
const WETTER: f64 = 3.0;
/// A voice this much narrower than the original's has lost a reverb that it needs, in dB.
const NARROW: f64 = 20.0;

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

/// The parts whose tone is another one than the rest's. Whatever is set for the song must not go by them.
pub(crate) fn odd_tones(r: &Profile, u: &Profile, counts: &[bool]) -> Vec<Odd> {
    odd_in(r, u, counts, &["tone"])
}

/// The lines that count, without those of odd parts.
pub(crate) fn all_but_odd(r: &Profile, odd: &[Odd], counts: &[bool]) -> Vec<bool> {
    let is_odd = |p: usize| odd.iter().any(|x| r.part_of(p) == Some(x.part.as_str()));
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
    let lines = |name: &str| -> Vec<bool> { (0..counts.len()).map(|p| counts[p] && r.part_of(p) == Some(name)).collect() };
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

/// What the rests of each part of the original say about an echo, by themselves.
#[derive(Clone, Debug)]
pub(crate) struct Echoing {
    /// By the part: its time, its level and its fall, not a number where the part shows none. And whether it has enough rests to
    /// show one.
    parts: Vec<(Option<String>, [f64; 3], bool)>,
    /// The parts that have an echo which others don't have.
    own: Vec<Option<String>>,
    /// Whether the song as a whole shows one.
    song: bool,
}

impl Echoing {
    pub(crate) fn of(rig: &Rig) -> Echoing {
        let (song, track) = (&rig.reference, rig.theirs());
        let read = |part: Option<&str>| {
            let lines = rig.lines_in(part);
            let (there, rests) = (song.over(&lines), gaps(&song.spans, &lines, rig.frames()));
            let enough = enough_rests(there.space.tail_early, there.space.tail_width, there.width);
            let found = echo(&track, &rests, enough, song.space.delay);
            (part.map(String::from), found, rests.len() >= ECHO_RESTS)
        };
        let parts: Vec<_> = rig.parts().into_iter().map(read).collect();
        let shows = |part: Option<&str>| parts.iter().any(|(name, echo, _)| name.as_deref() == part && echo[0].is_finite());
        // Where hardly any rests are left, a loud echo may have filled them.
        let mut others = vec![false; song.phrases.len()];
        for (part, ..) in parts.iter().filter(|(part, _, enough)| *enough && !shows(part.as_deref())) {
            others
                .iter_mut()
                .zip(rig.lines_in(part.as_deref()))
                .for_each(|(all, line)| *all |= line);
        }
        let mut own = Vec::new();
        if others.contains(&true) && song.lines.len() == others.len() {
            // An echo stays where the voice is. A vibrato can make a reverb look like one, but that is as wide as the others' is.
            let others = song.over(&others);
            let dry = others.space.tail_early <= FLOOR + 0.5;
            let wide = if dry { others.width } else { others.space.tail_width };
            let narrow = |part: Option<&str>| song.over(&rig.lines_in(part)).space.tail_width <= wide - ECHO_NARROWER;
            let shown = parts.iter().map(|x| &x.0).filter(|part| shows(part.as_deref()));
            own = shown.filter(|part| narrow(part.as_deref())).cloned().collect();
        }
        Echoing {
            parts,
            own,
            song: song.space.delay.is_finite(),
        }
    }

    pub(crate) fn is_own(&self, part: Option<&str>) -> bool {
        self.own.iter().any(|own| own.as_deref() == part)
    }

    /// Whether the original echoes in this part, by itself or with all of the song.
    pub(crate) fn has(&self, part: Option<&str>) -> bool {
        let shows = |x: &(Option<String>, [f64; 3], bool)| x.0.as_deref() == part && x.1[0].is_finite();
        self.is_own(part) || (self.song && self.parts.iter().any(shows))
    }

    /// Whether there is one echo all through the song, as far as anyone can tell.
    pub(crate) fn is_everywhere(&self) -> bool {
        self.song && self.own.is_empty() && self.parts.iter().all(|(_, echo, enough)| echo[0].is_finite() || !enough)
    }

    /// The echo of some lines, where the song's says nothing about them: that of the part that they are in, or none if none of
    /// their parts has one.
    pub(crate) fn over(&self, rig: &Rig, lines: &[bool]) -> Option<[f64; 3]> {
        let mut there = (0..lines.len()).filter(|&p| lines[p]).map(|p| rig.reference.part_of(p));
        let first = there.next().filter(|_| !self.own.is_empty())?;
        let own = self.is_own(first);
        if !there.all(|part| if own { part == first } else { !self.is_own(part) }) {
            return None;
        }
        let found = self.parts.iter().find(|x| own && x.0.as_deref() == first);
        Some(found.map_or([f64::NAN; 3], |x| x.1))
    }
}

/// Which parts a match may give a reverb or an echo of their own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Parts {
    /// None.
    Alike,
    /// Those where a reading is surely off, and only there.
    Odd,
    /// Those too where how wide the voice is and how loud its tail is say the same, even if neither would be sure by itself. For
    /// whoever holds the outcome against one setting for all of the song.
    Heard,
}

impl Parts {
    pub(crate) fn odd(by_part: bool) -> Parts {
        if by_part { Parts::Odd } else { Parts::Alike }
    }
}

/// A part that gets a reverb or an echo of its own.
#[derive(Clone, Debug)]
pub(crate) struct Named {
    pub part: String,
    /// The music hides the original's tail there, so all that is known is that yours is too wet.
    pub hidden: bool,
    /// Named by `wetter`, so `still_odd` has no say in it.
    pub heard: bool,
}

/// The parts where the original's reverb or echo is another one than in the rest of the song, once the song's is set in `chain`.
/// How wide the voice or its tail is never says so: doubles read like that.
pub(crate) fn named(rig: &Rig, chain: &Chain, unit: Unit, which: Parts) -> Result<Vec<Named>, String> {
    let echoing = rig.echoing();
    let echoes = |part: Option<&str>| !chain.within(part).echoes().is_empty();
    let is_quiet = echoing.own.is_empty() && !echoing.is_everywhere() && !rig.parts().into_iter().any(echoes);
    if unit == Unit::Delay && is_quiet {
        return Ok(Vec::new());
    }
    let take = rig.play(chain);
    let found = rig.compare(chain, &rig.measure(&take)?)?.odd;
    let heard = if which == Parts::Heard && unit == Unit::Room {
        wetter(rig, &take)?
    } else {
        Vec::new()
    };
    let mut out = Vec::new();
    for part in rig.parts().into_iter().flatten() {
        let there = rig.within(part)?;
        let orig = &there.reference.space;
        let yours = there.tails(&take.track);
        let is_odd = |keys: &[&str]| found.iter().any(|x| x.part == part && keys.contains(&x.key));
        let too_dry = found.iter().any(|x| x.part == part && x.key == "tail_early" && x.diff < 0.0);
        let has_echo = echoing.has(Some(part));
        let differs = if unit == Unit::Delay {
            let louder = too_dry && yours[5] > orig.tail_width;
            echoing.is_own(Some(part)) || (echoing.is_everywhere() && (is_odd(&["delay"]) || louder))
        } else {
            !has_echo && is_odd(&TAILS)
        };
        // An echo that the chain has there is what is too wet, before any reverb is.
        let mine = unit == Unit::Room || echoes(Some(part));
        let is_hidden = orig.tail_early < orig.tail_floor + REVERB_ROOM && yours[0] - orig.tail_early >= TOO_WET;
        let hidden = !differs && mine && !has_echo && is_hidden && there.rests().len() >= FEW_RESTS;
        let filled = !differs && unit == Unit::Room && !has_echo && fills_its_rests(&there, chain, &take)?;
        let heard = heard.iter().any(|x| x == part);
        if differs || hidden || filled || heard {
            let part = part.into();
            out.push(Named { part, hidden, heard });
        }
    }
    Ok(out)
}

/// The parts that are too wet or too dry beside the one with the most lines, by how wide the voice is there and by how loud its tail
/// is. Doubles only make a voice wider, and a breath or a note that is held only makes a rest louder.
fn wetter(rig: &Rig, take: &Take) -> Result<Vec<String>, String> {
    let mut all: Vec<(String, usize, [f64; 2])> = Vec::new();
    for part in rig.parts().into_iter().flatten().filter(|part| !rig.echoing().has(Some(part))) {
        let there = rig.within(part)?;
        all.push((part.into(), count(&rig.lines_in(Some(part))), there.too_wet(take)?));
    }
    let Some((most, _, usual)) = all.iter().max_by_key(|x| x.1).cloned() else {
        return Ok(Vec::new());
    };
    let differs = |x: &[f64; 2]| {
        let [wide, loud] = [x[0] - usual[0], x[1] - usual[1]];
        wide.abs() >= WETTER && loud.abs() >= WETTER && wide.signum() == loud.signum()
    };
    Ok(all.into_iter().filter(|x| x.0 != most && differs(&x.2)).map(|x| x.0).collect())
}

/// Whether a reverb of the original goes on into the next line nearly all through this part. Then `odd` has too few rests to be sure,
/// but in the one that is left yours is far drier, and all of the voice is narrower.
fn fills_its_rests(there: &Rig, chain: &Chain, take: &Take) -> Result<bool, String> {
    let (space, width) = (&there.reference.space, there.reference.width);
    if there.rests().len() >= FEW_RESTS || echoing(space.tail_early, space.tail_width, width) {
        return Ok(false);
    }
    let rows = there.compare(chain, &there.read(take)?)?.space;
    let under = |key: &str, by: f64| rows.iter().any(|x| x.key == key && x.status == Status::Fix && x.diff <= -by);
    Ok(under("tail_early", TOO_DRY) && under("width", 0.0))
}

/// Which of these parts still sound another way than the rest, now that `chain` has values for them.
pub(crate) fn still_odd(rig: &Rig, chain: &Chain, unit: Unit, parts: &[Named]) -> Result<Vec<String>, String> {
    let found = if unit == Unit::Room { rig.report(chain)?.odd } else { Vec::new() };
    let mut out = Vec::new();
    for Named { part, .. } in parts.iter().filter(|x| !x.heard) {
        let there = rig.within(part)?;
        let set = chain.within(Some(part));
        let gone = !set.sends.iter().any(|b| b.works() && b.does.unit() == unit);
        let odd = if unit == Unit::Room {
            let of_it = |x: &Odd| TAILS.contains(&x.key) || (["width", "tail_width"].contains(&x.key) && x.diff > 0.0);
            // Your breath in the rests can seem to be a reverb that the original doesn't have. Without any, the voice is then far
            // narrower than the original's.
            let narrow = || Ok::<_, String>(there.reference.width - there.read(&rig.play(chain))?.width >= NARROW);
            found.iter().any(|x| x.part == *part && of_it(x)) || (gone && narrow()?)
        } else {
            let bare = set.switched(false, |b| b.does.unit() == Unit::Room);
            (gone && rig.echoing().is_own(Some(part))) || there.whole(&bare)?.delay.status == Status::Fix
        };
        if odd {
            out.push(part.clone());
        }
    }
    Ok(out)
}
