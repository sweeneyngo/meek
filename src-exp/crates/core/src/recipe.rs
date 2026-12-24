//! Finds the settings that bring a vocal to the original, trying each one through `mixer` first.
//! Every effect is worked out with the others in place, because each one moves the others' readings.

use serde::{Deserialize, Serialize};

use crate::compare::{Band, Report, Status, TAIL_ROOM, WORTH, tone};
use crate::dsp::{NB, T};
use crate::mixer::{Comp, Repeats, Rig, Room, Settings, high_cut, low_cut};
use crate::space::{FLOOR, Space};
use crate::stats::{db, mean};

const PASSES: usize = 2;
/// How much of what the check lets pass an EQ may leave. No render comes out quite as meek works it out: with all of it,
/// the check wanted one more band after every ninth recipe.
const AIM: f64 = 0.8;
const RATIOS: [f64; 5] = [2.0, 3.0, 4.0, 6.0, 10.0];
const DEEPEST_DIP: f64 = 9.0;
const UNEVEN: f64 = 1.0;
const RIDE_MIN: f64 = 1.5;
/// Where to start when the original's reverb can't be measured.
const USUAL: Room = Room {
    decay: 1.5,
    send: -14.0,
    high_cut: 7000.0,
    low_cut: 200.0,
    width: 1.0,
};
/// As loud as a reverb gets when only the voice's width asks for it.
const LOUDEST_GUESS: f64 = -8.0;
const LOUDEST: f64 = 0.0;
/// A reverb quieter than this is not worth adding.
const FAINTEST: f64 = -26.0;
const CUTS: [[f64; 2]; 2] = [[2000.0, 20_000.0], [20.0, 600.0]];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Unit {
    Eq,
    Comp,
    Room,
    Delay,
    Level,
}

pub const UNITS: [Unit; 5] = [Unit::Eq, Unit::Comp, Unit::Room, Unit::Delay, Unit::Level];

fn step(x: f64, size: f64) -> f64 {
    let digits = if size < 1.0 { (-size.log10()).ceil() as usize } else { 0 };
    format!("{:.digits$}", (x / size).round() * size).parse().unwrap_or(x)
}

/// Three digits, like the numbers people type into a plugin.
fn tidy(hz: f64) -> f64 {
    step(hz, 10f64.powf(hz.log10().floor() - 2.0))
}

/// The point between `lo` and `hi` where `f` crosses zero, if it falls (or rises) all the way across.
fn cross(lo: f64, hi: f64, steps: usize, f: impl Fn(f64) -> f64) -> f64 {
    let rising = f(hi) >= f(lo);
    let (mut lo, mut hi) = (lo, hi);
    for _ in 0..steps {
        let mid = (lo + hi) / 2.0;
        if (f(mid) > 0.0) == rising { hi = mid } else { lo = mid }
    }
    (lo + hi) / 2.0
}

fn in_db(kept: [f64; NB], lo: f64, hi: f64) -> f64 {
    let heard: Vec<f64> = (0..NB)
        .filter(|&b| T.centers[b] >= lo && T.centers[b] <= hi)
        .map(|b| db(kept[b]))
        .collect();
    mean(&heard)
}

/// How far a cut pulls the reverb's highs (or lows) under its middle, as `tail_highs` and `tail_lows` see it.
fn pull(kept: [f64; NB], highs: bool) -> f64 {
    let [lo, hi] = if highs { [4000.0, 13_000.0] } else { [100.0, 400.0] };
    in_db(kept, lo, hi) - in_db(kept, 800.0, 2600.0)
}

fn corner(now: f64, change: f64, highs: bool) -> f64 {
    let shape = |f: f64| pull(if highs { high_cut(f) } else { low_cut(f) }, highs);
    let want = shape(now) + change;
    let [lo, hi] = CUTS[usize::from(!highs)];
    cross(lo.ln(), hi.ln(), 24, |x| shape(x.exp()) - want).exp()
}

/// `room` with its decay, tone and width moved towards the original's, given the tails it makes now.
fn nearer(mut room: Room, orig: &Space, now: [f64; 6]) -> Room {
    let [_, _, decay, highs, lows, width] = now;
    let off = |orig: f64, yours: f64| if (orig - yours).is_finite() { orig - yours } else { 0.0 };
    if off(orig.tail_rt60, decay) != 0.0 {
        room.decay = (room.decay * (orig.tail_rt60 / decay).clamp(0.6, 1.6)).clamp(0.2, 8.0);
    }
    room.high_cut = corner(room.high_cut, off(orig.tail_highs, highs), true);
    room.low_cut = corner(room.low_cut, off(orig.tail_lows, lows), false);
    room.width = (room.width * 10f64.powf(off(orig.tail_width, width) / 20.0)).clamp(0.05, 1.0);
    room
}

/// A step from `decay` towards the reverb that is as wide as it should be, `by` dB from here.
fn longer(decay: f64, by: f64) -> f64 {
    let by = if by.is_finite() { by } else { 0.0 };
    (decay * (by / 20.0).exp().clamp(0.6, 1.6)).clamp(0.2, 8.0)
}

impl Rig {
    /// The settings that match the original. Space comes first: its tails fill the gaps between words,
    /// which a compressor would otherwise be asked to do.
    pub fn targets(&self) -> Result<Settings, String> {
        let mut s = Settings::default();
        for _ in 0..PASSES {
            for unit in [Unit::Delay, Unit::Room, Unit::Eq, Unit::Comp, Unit::Level] {
                s = self.solve(&s, unit)?;
            }
        }
        Ok(s)
    }

    /// `s` with one effect set to match the original, given the others as they are.
    pub fn solve(&self, s: &Settings, unit: Unit) -> Result<Settings, String> {
        match unit {
            Unit::Eq => self.solve_eq(s),
            Unit::Comp => Ok(self.solve_comp(s)),
            Unit::Room => self.solve_room(s),
            Unit::Delay => self.solve_delay(s),
            Unit::Level => self.solve_level(s),
        }
    }

    fn solve_eq(&self, s: &Settings) -> Result<Settings, String> {
        let bare = Settings {
            eq: Vec::new(),
            ..s.clone()
        };
        let yours = self.measure(&self.play(&bare))?;
        let bands = tone(&self.reference, &yours, WORTH.map(|x| x * AIM))
            .fit
            .map_or_else(Vec::new, |f| f.bands);
        Ok(Settings {
            eq: bands.into_iter().map(|b| Band { freq: tidy(b.freq), ..b }).collect(),
            ..bare
        })
    }

    /// The gentlest ratio that gets words as even as the original's without squashing the loud ones.
    fn solve_comp(&self, s: &Settings) -> Settings {
        let bare = Settings { comp: None, ..s.clone() };
        let uneven = |s: &Settings| self.evenness(s) - self.reference.micro;
        let start = uneven(&bare);
        if start.is_nan() || start < UNEVEN {
            return bare;
        }
        let peak = self.peak(&s.eq);
        let mut best = (f64::INFINITY, bare.clone());
        for ratio in RATIOS {
            let with = |threshold: f64| Settings {
                comp: Some(Comp { threshold, ratio }),
                ..bare.clone()
            };
            let deepest = cross(peak - 32.0, peak, 6, |t| self.dip(&with(t)) - DEEPEST_DIP);
            let found = with(step(cross(deepest, peak, 7, |t| uneven(&with(t))), 0.5));
            let miss = uneven(&found).abs();
            if miss < best.0 - 0.3 {
                best = (miss, found);
            }
            if best.0 < 0.3 {
                break;
            }
        }
        best.1
    }

    /// A reverb that brings the tails to the original's. Where they can't be read, because a delay or the
    /// backing fills the gaps, the width of the whole voice sets how much. Under a delay the width of the
    /// tails sets how long, and the rest stays as usual. Where only their fall can't be read, a voice that gets
    /// too wide needs less of a longer reverb. One that stays too narrow may just be doubled, so that says nothing.
    fn solve_room(&self, s: &Settings) -> Result<Settings, String> {
        let bare = Settings { room: None, ..s.clone() };
        let report = self.report(&bare)?;
        let is = |key, status| report.space.iter().any(|r| r.key == key && r.status == status);
        let orig = &self.reference.space;
        let hidden = orig.delay.is_finite() || is("tail_early", Status::Unknown);
        if !is(if hidden { "width" } else { "tail_early" }, Status::Fix) {
            return Ok(bare);
        }
        let mut room = USUAL;
        if !hidden && orig.tail_rt60.is_finite() {
            room.decay = orig.tail_rt60;
        }
        // Repeats stay where the voice is, so under a delay all that is wide in a rest is the reverb.
        let clear = orig.delay.is_finite() && orig.tail_early >= orig.tail_floor + TAIL_ROOM;
        let most = if hidden { LOUDEST_GUESS } else { LOUDEST };
        let alone = self.play(&bare);
        let wide = |take: &crate::mixer::Take| Ok::<f64, String>(10f64.powf(self.measure(take)?.width / 10.0));
        let by_itself = wide(&alone)?;
        let alone = alone.track;
        let dry = self.tails(&alone)[0] <= FLOOR + 0.5;
        for _ in 0..8 {
            let with = Settings {
                room: Some(room.clone()),
                ..bare.clone()
            };
            let more = if hidden {
                let wider = orig.tail_width - self.tails(&self.play(&with).track)[5];
                if clear {
                    room.decay = longer(room.decay, wider);
                }
                self.reference.width - self.measure(&self.play(&with))?.width
            } else {
                let take = self.play(&with);
                if orig.tail_rt60.is_nan() {
                    let orig_wide = 10f64.powf(self.reference.width / 10.0);
                    let wider = match std::env::var("WIDE").unwrap_or_default().as_str() {
                        // What the reverb adds against all that the original is wide.
                        "sure" => db(wide(&take)? - by_itself) - self.reference.width,
                        // The original doubled as yours is, if it is wider than yours.
                        "same" if by_itself < orig_wide => db(wide(&take)? - by_itself) - db(orig_wide - by_itself),
                        "same" => db(wide(&take)? - by_itself) - self.reference.width,
                        // Yours leaves less of it to the reverb, but never less than a part.
                        "half" => db(wide(&take)? - by_itself) - db((orig_wide - by_itself).max(0.5 * orig_wide)),
                        "most" => db(wide(&take)? - by_itself) - db((orig_wide - by_itself).max(0.7 * orig_wide)),
                        // Nothing to go by when yours is wider already.
                        "skip" if by_itself > orig_wide => f64::NAN,
                        _ => self.measure(&take)?.width - self.reference.width,
                    };
                    room.decay = longer(room.decay, wider).max(USUAL.decay);
                    if std::env::var("WIDE").unwrap_or_default() == "cap" {
                        room.decay = room.decay.min(2.0 * USUAL.decay);
                    }
                }
                let mut track = take.track;
                if dry {
                    self.hush(&mut track, &alone);
                }
                let now = self.tails(&track);
                room = nearer(room, orig, now);
                orig.tail_early - now[0]
            };
            room.send = (room.send + if more.is_finite() { more.clamp(-12.0, 12.0) } else { 0.0 }).clamp(-40.0, most);
        }
        if room.send < FAINTEST {
            return Ok(bare);
        }
        Ok(Settings {
            room: Some(Room {
                decay: step(room.decay, 0.05),
                send: step(room.send, 0.5),
                high_cut: step(room.high_cut, 100.0),
                low_cut: step(room.low_cut, 10.0),
                width: step(room.width, 0.05),
            }),
            ..bare
        })
    }

    fn solve_delay(&self, s: &Settings) -> Result<Settings, String> {
        let bare = Settings { delay: None, ..s.clone() };
        let found = self.report(&bare)?.delay;
        let (Status::Fix, Some(orig), None) = (found.status, found.orig, found.yours) else {
            return Ok(bare);
        };
        let or = |x: f64, or: f64| if x.is_finite() { x } else { or };
        let (level, feedback) = (or(orig.level, -14.0), or(orig.feedback, -8.0).min(-1.0));
        let mut d = Repeats {
            ms: orig.ms,
            level,
            feedback,
        };
        for _ in 0..5 {
            let [_, now, repeats] = self.echoes(&Settings {
                delay: Some(d.clone()),
                ..bare.clone()
            });
            d.level = (d.level + (level - or(now, level - 3.0)).clamp(-6.0, 6.0)).clamp(-36.0, 0.0);
            d.feedback = (d.feedback + (feedback - or(repeats, feedback)).clamp(-4.0, 4.0)).clamp(-30.0, -1.0);
        }
        Ok(Settings {
            delay: Some(Repeats {
                level: step(d.level, 0.5),
                feedback: step(d.feedback, 0.5),
                ..d
            }),
            ..bare
        })
    }

    fn solve_level(&self, s: &Settings) -> Result<Settings, String> {
        let bare = Settings {
            level: 0.0,
            moves: Vec::new(),
            ..s.clone()
        };
        let moves = moves(&self.report(&bare)?);
        let ridden = Settings { moves, ..bare };
        let off = self.report(&ridden)?.level;
        Ok(Settings {
            level: if off.abs() >= 0.5 { step(-off, 0.1) } else { 0.0 },
            ..ridden
        })
    }
}

/// Volume automation: a move per section that is off as a whole, then one per phrase that still is.
fn moves(r: &Report) -> Vec<[f64; 3]> {
    let mut out: Vec<[f64; 3]> = r
        .sections
        .iter()
        .filter(|x| x.status == Status::Fix)
        .map(|x| [x.start, x.end, step(-x.diff, 0.5)])
        .collect();
    let sections = out.clone();
    for (i, p) in r.phrases.iter().enumerate() {
        let middle = (p.start + p.end) / 2.0;
        let lifted = sections.iter().find(|m| m[0] <= middle && middle < m[1]).map_or(0.0, |m| m[2]);
        let need = p.orig - p.yours;
        if (need - lifted).abs() >= RIDE_MIN {
            let before = i.checked_sub(1).map_or(0.0, |j| r.phrases[j].end);
            let after = r.phrases.get(i + 1).map_or(f64::INFINITY, |n| n.start);
            let (start, end) = (
                p.start - ((p.start - before) / 2.0).min(0.2),
                p.end + ((after - p.end) / 2.0).min(0.6),
            );
            out.push([start, end, step(need, 0.5)]);
        }
    }
    out
}
