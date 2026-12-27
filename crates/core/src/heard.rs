//! One answer from two ways of listening: the long rests after a line, and every gap between the words. Everybody who wants to know
//! what reverb and what echo a voice has asks `Profile::heard`.

use crate::compare::{DECAY_ROOM, DELAY_TIME_TOL, REVERB_ROOM, is_music, repeats_fill};
use crate::features::Profile;
use crate::gaps::{BySides, Repeat, Whole};
use crate::space::{FLOOR, Space};
use crate::stats::db;

/// Who says so.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum By {
    Rests,
    Gaps,
}

/// Whom to believe about the space of a voice. None where nobody can tell.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Heard {
    /// How loud the reverb is, or that there is none. The rests say it as `tail_early`, the gaps as `Whole::send`, and the two are
    /// never the same number.
    pub level: Option<By>,
    /// How long it is.
    pub length: Option<By>,
    /// What echo there is, or that there is none.
    pub echo: Option<By>,
}

/// An echo that only the gaps hear has to explain them better than this.
const ALONE: f64 = 350.0;
/// The shortest echo that the gaps can tell from the voice itself, in seconds.
const SHORTEST: f64 = 0.11;
/// What an echo that comes only once falls by, in dB: as far as a delay goes.
const ONLY_ONE: f64 = -30.0;
/// Two times or lengths this near each other are the same: in seconds, as a share, and as a ratio.
const SAME: f64 = 0.01;
const NEAR: f64 = 1.35;
/// So many rests are right about the length, whatever the gaps say.
pub(crate) const MANY: usize = 6;

/// A take whose own space is this far under what a chain adds, in dB, is as good as dry.
const DROWNED: f64 = 6.0;

/// The lead of an echo that needs none, because a chain makes it, or because it is heard at the sides.
pub(crate) const KNOWN: f64 = f64::MAX;

/// What a chain puts behind a voice.
#[derive(Clone, Debug, Default)]
pub(crate) struct Behind {
    /// The energy of its reverbs against the dry voice's, and how long the loudest of them is.
    pub energy: f64,
    pub decay: f64,
    pub echo: Option<Repeat>,
}

impl Whole {
    /// The echo in the gaps, if there is one that a report can go by.
    pub fn repeats(&self) -> Option<Repeat> {
        let echo = self.echo.filter(|echo| echo.time > SHORTEST || self.lead == KNOWN)?;
        let fall = echo.fall.max(ONLY_ONE);
        Some(Repeat { fall, ..echo })
    }

    /// Whether this rings about as long as a reverb of so many seconds, or longer.
    pub(crate) fn lasts_like(&self, seconds: f64) -> bool {
        self.rt60 * NEAR >= seconds
    }

    /// Whether there is a reverb for sure.
    fn is_wet(&self) -> bool {
        self.sure && !self.none
    }

    /// How wide a reverb has to be set, from 0 to 1, to be as wide as this one, if the sides say so.
    pub(crate) fn width(&self) -> Option<f64> {
        let width = self.by_sides().width?;
        Some(10f64.powf(width / 20.0).clamp(0.05, 1.0))
    }

    /// What of this the sides are sure of.
    pub(crate) fn by_sides(&self) -> BySides {
        self.sides.unwrap_or_default()
    }

    /// What the gaps of a take would say once a chain has put this behind it. To listen again takes too long while a knob turns.
    pub(crate) fn with(&self, behind: &Behind) -> Whole {
        let mut out = self.clone();
        if let Some(echo) = behind.echo {
            out.echo = Some(echo);
            out.lead = KNOWN;
        }
        if behind.energy > 0.0 {
            let (own, more) = (if self.is_wet() { self.send } else { f64::NEG_INFINITY }, db(behind.energy));
            out.none = false;
            // Two reverbs that are about as loud read like one of some other length.
            out.sure = own <= more - DROWNED;
            out.send = db(10f64.powf(own / 10.0) + behind.energy);
            out.rt60 = behind.decay;
            out.sides = None;
        }
        out
    }
}

fn near(a: f64, b: f64) -> bool {
    (a / b).max(b / a) <= NEAR
}

impl Repeat {
    /// Whether this is an echo of the same time as `other`, as near as the gaps can tell.
    pub(crate) fn is_at(&self, other: &Repeat) -> bool {
        (self.time - other.time).abs() <= SAME.max(DELAY_TIME_TOL * other.time) + 1e-9
    }
}

impl Profile {
    /// Puts the gaps of the song together with its rests. None if an older meek measured it, or if it has next to no gaps: then the
    /// rests are all there is.
    pub fn heard(&self) -> Option<Heard> {
        let (s, whole) = (&self.space, self.space.whole.as_ref().filter(|x| x.is_heard())?);
        // What the rests say, without what the music may have made up.
        let fills = repeats_fill(self);
        let over = s.tail_early - s.tail_floor;
        let dry = !fills && s.tail_early <= FLOOR;
        let rings = !fills && !dry && over >= REVERB_ROOM;
        let own = if rings && over >= DECAY_ROOM && s.delay.is_nan() {
            s.tail_rt60
        } else {
            f64::NAN
        };
        let sides = whole.by_sides();
        let theirs = self.clearly_in_the_rests().filter(|_| !sides.no_echo);

        let repeats = whole.repeats();
        let echo = match (repeats, theirs) {
            (Some(x), _) if whole.lead > ALONE => Some((By::Gaps, x)),
            (Some(x), Some(own)) if x.is_at(&own) => Some((By::Gaps, x)),
            (None, Some(own)) => Some((By::Rests, own)),
            _ => None,
        };
        let length = if echo.is_some() || whole.echo.is_some() {
            // Beside an echo nobody can tell.
            None
        } else if own.is_finite() {
            let agree = !whole.none && near(own, whole.rt60);
            (agree || (whole.is_wet() && self.rests >= MANY)).then_some(By::Rests)
        } else {
            whole.is_wet().then_some(By::Gaps)
        };
        let level = if dry {
            Some(By::Rests)
        } else if rings {
            // An echo that only the gaps suspect may be what rings in the rests.
            (echo.is_some() || whole.echo.is_none()).then_some(By::Rests)
        } else {
            (whole.sure && (!whole.none || echo.is_none())).then_some(By::Gaps)
        };
        let echo = echo.map(|x| x.0).or(repeats.is_none().then_some(By::Gaps));
        Some(Heard { level, length, echo })
    }

    /// What the gaps of this song say beside the rests of only `some` lines. A verse may be drier than the song, so whether gaps and
    /// rests agree on how long the reverb is stays as it is for all of the lines.
    pub(crate) fn whole_beside(&self, whole: Whole, some: &Space) -> Whole {
        let echoes = whole.echo.is_some() || self.space.delay.is_finite();
        let Some(who) = self
            .heard()
            .filter(|_| !echoes && self.space.tail_rt60.is_finite() && some.tail_rt60.is_finite())
        else {
            return whole;
        };
        match who.length {
            Some(By::Rests) => Whole {
                rt60: some.tail_rt60,
                ..whole
            },
            Some(By::Gaps) => whole,
            None => Whole {
                rt60: 0.0,
                sure: false,
                ..whole
            },
        }
    }

    /// The echo that the rests have, whatever it may be.
    pub(crate) fn in_the_rests(&self) -> Option<Repeat> {
        let s = &self.space;
        s.delay.is_finite().then_some(Repeat {
            time: s.delay,
            level: s.delay_level,
            fall: s.delay_feedback,
        })
    }

    /// The same, if it can't be music that is left over.
    pub(crate) fn clearly_in_the_rests(&self) -> Option<Repeat> {
        self.in_the_rests().filter(|_| !is_music(self))
    }

    /// The echo of this voice, if it has one.
    pub fn repeats(&self) -> Option<Repeat> {
        match self.heard() {
            Some(Heard { echo: Some(By::Gaps), .. }) => self.space.whole.as_ref()?.repeats(),
            Some(Heard { echo: None, .. }) => None,
            _ => self.in_the_rests(),
        }
    }

    /// Its time in seconds, or no number.
    pub(crate) fn echo_time(&self) -> f64 {
        self.repeats().map_or(f64::NAN, |x| x.time)
    }

    /// How loud the gaps say the reverb is against the dry voice, in dB, and `FLOOR` for none. Nothing where they aren't sure. The
    /// rests can say too that there is none.
    pub(crate) fn sent(&self) -> Option<f64> {
        let whole = self.space.whole.as_ref()?;
        let dry = whole.none || (!whole.sure && self.space.tail_early <= FLOOR + 0.5);
        if dry { Some(FLOOR) } else { whole.sure.then_some(whole.send) }
    }

    /// The reverb of this voice, or that it has none, where the sides are sure of it, or the gaps are and nothing echoes that could pass
    /// for a part of it. A finished song gets just that. A report goes by `heard`, and says nothing of what only the sides know.
    pub(crate) fn surely(&self) -> Option<&Whole> {
        let whole = self.space.whole.as_ref().filter(|x| x.is_heard())?;
        let dry = self.space.tail_early <= FLOOR;
        let sides = whole.by_sides();
        let echoes = !sides.echo_alone && (whole.echo.is_some() || self.repeats().is_some());
        let by_gaps = (whole.sure || sides.length) && !echoes && !dry;
        (by_gaps || sides.level).then_some(whole)
    }

    /// The likeliest reverb of this voice, whether the gaps are sure of it or not. Nothing where they are too few, or hear none.
    pub(crate) fn likely(&self) -> Option<&Whole> {
        let whole = self.space.whole.as_ref().filter(|x| x.is_heard() && !x.none)?;
        (self.space.tail_early.is_nan() || self.space.tail_early > FLOOR).then_some(whole)
    }

    /// The time in seconds of an echo that this voice may have. Nobody can tell whether it does.
    pub(crate) fn may_repeat(&self) -> Option<f64> {
        let whole = self.space.whole.as_ref()?;
        self.heard().filter(|who| who.echo.is_none())?;
        whole.repeats().map(|x| x.time)
    }

    /// How long the gaps say the reverb is. Nothing where they aren't sure, or where an echo hides it.
    pub(crate) fn lasts(&self) -> Option<f64> {
        let whole = self.space.whole.as_ref()?;
        (whole.is_wet() && whole.echo.is_none()).then_some(whole.rt60)
    }
}
