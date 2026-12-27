//! A match for a song that nobody turns a knob on afterwards. Where the original's reverb can hardly be read, it gets one that can't
//! be far off. On the page somebody hears a wrong guess and turns it down.

use serde_json::Map;

use crate::chain::{Block, Chain, Does};
use crate::dsp::FPS;
use crate::features::Track;
use crate::gaps::Whole;
use crate::heard::By as Who;
use crate::mixer::{Rig, Room, SILENT};
use crate::recipe::{FAINTEST, LOUDEST, USUAL, Unit, nearer, rounded};
use crate::space::{ECHO_RESTS, FLOOR, Rest};
use crate::stats::{clip, db, mean32, median, percentile};
use crate::unheard::{Unheard, unheard};

/// Why the original's reverb, and its echo, are a guess.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Guess {
    /// Music is left over in the voice. `unheard` says it in words.
    Files,
    /// It rests only so many times for long enough.
    Rests(usize),
    /// Its reverb is soon under what is left of the music, so nobody can say how long it is.
    Drowned,
    /// Something else in the rests, such as a breath, was read as a long reverb.
    Misread,
    /// An echo rings where the reverb does, so nobody can tell the two apart for sure.
    Echo,
    /// Its rests and the gaps between its words don't agree on how long the reverb is.
    Length,
}

/// How far a reverb has to be over what is left of the music, in dB, before its length is believed whatever it is.
const CLEAR: f64 = 20.0;
/// Most reverbs on a voice are this long, in seconds. One that drowns in the music and that reads longer or shorter was misread more
/// often than not.
const LENGTHS: [f64; 2] = [1.0, 2.0];
/// A reverb falls in a straight line, in dB. A rest that gets this far under the line had a breath or a word in it, and that was read
/// as a long reverb. Right readings came to 13 at most, wrong ones to 17 and more.
const SOONER: f64 = 15.0;

/// A voice this much wider than the original's has too loud a reverb, in dB.
const TOO_WIDE: f64 = 3.0;

/// A reverb this near to the right level, in dB, and to the right length and width, in octaves, stays as it was found.
const NEARLY: f64 = 2.0;
const NEARLY_AS_LONG: f64 = 0.2;
const NEARLY_AS_WIDE: f64 = 0.5;

/// What a reverb is brought to the original's by.
#[derive(Clone, Copy, PartialEq, Eq)]
enum By {
    /// How loud it is in the rests.
    Rests,
    /// That, its length and its tone.
    Everything,
    /// Only its tone and its width there.
    Tone,
    /// How wide the voice is, where you still sing in the rests.
    Width,
}

/// A moment, and from one to the next, in frames.
const MOMENT: usize = 20;
const NEXT: usize = 5;
/// A move begins this long before its phrase, in seconds.
const LEAD: f64 = 0.2;
/// This far under its loud moments the original's voice is breath and ends of words, in dB.
const SOFT: f64 = 12.0;
/// This far under the original you don't sing at all. The lines that are missing are named by themselves.
const MISSING: f64 = 30.0;

/// Whether music hides the original's reverb, so that its rests say nothing.
fn hides(guess: Option<Guess>) -> bool {
    matches!(guess, Some(Guess::Files | Guess::Drowned))
}

impl Room {
    /// Whether nobody would hear which of the two it is, by how loud, how long and how wide they are.
    fn is_nearly(&self, other: &Room) -> bool {
        let octaves = |a: f64, b: f64| (a / b).log2().abs();
        let as_long = octaves(self.decay, other.decay) <= NEARLY_AS_LONG;
        (self.send - other.send).abs() <= NEARLY && as_long && octaves(self.width, other.width) <= NEARLY_AS_WIDE
    }
}

impl Rig {
    /// A match as `matched` finds it, but for a reverb that it can't be sure of. The reason, if it is a guess.
    pub fn careful(&self, chain: &Chain) -> Result<(Chain, Option<Guess>), String> {
        self.careful_from(chain, self.matched(chain, None)?)
    }

    /// The same, once `matched` has `found` its match.
    pub(crate) fn careful_from(&self, chain: &Chain, found: Chain) -> Result<(Chain, Option<Guess>), String> {
        let (guess, room) = self.ordinary(&found);
        let verb = found.open(Unit::Room).pop().and_then(|id| found.block(id)).cloned();
        let (Some(room), Some(verb)) = (room, verb) else {
            return Ok((self.held(found), guess));
        };
        // All the others are found anew beside it: a long reverb hides how uneven a voice is, and how loud.
        let does = if room.send > FAINTEST {
            Does::Verb(room)
        } else {
            verb.does.at_rest()
        };
        // Another reverb that is open stays as it is, too. It would be set by the very reading that this one isn't.
        let rooms = found
            .blocks()
            .filter(|b| b.does.unit() == Unit::Room && b.is_open() && b.id != verb.id);
        let mut set: Vec<Block> = rooms.cloned().collect();
        set.push(Block { does, ..verb });
        let locked = set.iter().map(|b| Block { lock: true, ..b.clone() });
        let again = self.matched(&locked.fold(chain.clone(), Chain::with), None)?;
        Ok((self.held(set.into_iter().fold(again, Chain::with)), guess))
    }

    /// `chain` with volume moves that hold until the next phrase, or until the song is over. A match lets one go soon after the
    /// original's phrase, and a word that you hold longer would jump back in the middle.
    /// A fader that is locked or off is somebody else's, and stays as it is.
    fn held(&self, mut chain: Chain) -> Chain {
        if !chain.fader.is_open() {
            return chain;
        }
        if let Does::Fader(fader) = &mut chain.fader.does {
            let phrases = &self.reference.phrases;
            for [_, end, _] in &mut fader.moves {
                if !phrases.iter().any(|p| p[0] < *end && *end < p[1]) {
                    let next = phrases.iter().map(|p| p[0]).find(|start| start >= end);
                    *end = next.map_or(end.max(self.frames() as f64 / FPS), |next| next - ((next - *end) / 2.0).min(LEAD));
                }
            }
        }
        chain
    }

    /// Whether the original's reverb is a guess, and one to take instead of what `found` has.
    fn ordinary(&self, found: &Chain) -> (Option<Guess>, Option<Room>) {
        let orig = &self.reference.space;
        let verb = found.open(Unit::Room).pop().and_then(|id| found.block(id));
        let Some((id, Does::Verb(set))) = verb.map(|b| (b.id, &b.does)) else {
            return (None, None);
        };
        let who = self.reference.heard();
        let (known, likely) = (who.and_then(|who| who.length), self.reference.likely());
        let echoes = self.reference.repeats().is_some() || orig.whole.as_ref().is_some_and(|x| x.echo.is_some());
        // How long it is can be a guess even where the gaps are sure of how loud it is. `matched` has set that if the rests say nothing.
        let sure = self.reference.surely();
        // The sides can be sure of the length alone. Beside an echo how loud it is stays a guess then.
        let sides = orig.whole.as_ref().map(Whole::by_sides).unwrap_or_default();
        let how_loud = sides.length && echoes && sure.is_none();
        if sure.is_some() || !how_loud && who.is_some_and(|who| who.level == Some(Who::Gaps)) {
            let guess = if echoes { Guess::Echo } else { Guess::Length };
            let decay = |sure: &Whole| if known == Some(Who::Rests) { orig.tail_rt60 } else { sure.rt60 };
            let room = sure.and_then(|sure| self.as_the_gaps_say(found, id, set, sure, decay(sure)));
            return (likely.filter(|_| known.is_none() && !sides.length).map(|_| guess), room);
        }
        let rests = self.rests().len();
        let guess = match unheard(&self.reference) {
            _ if known.is_some() => None,
            Some(_) => Some(Guess::Files),
            None if orig.tail_early <= FLOOR => None,
            None if rests < ECHO_RESTS => Some(Guess::Rests(rests)),
            None if orig.tail_early < orig.tail_floor + CLEAR => Some(Guess::Drowned),
            None => None,
        };
        if let Some(likely) = likely.filter(|_| known.is_none() || how_loud) {
            let guess = guess.or(echoes.then_some(Guess::Echo));
            let guess = guess.or(self.falls_sooner(orig.tail_rt60).then_some(Guess::Misread));
            if guess.is_some() {
                return (guess, self.likeliest(found, id, set, likely, echoes || !hides(guess)));
            }
        }
        // An echo fills the rests, and `matched` goes by other signs then. So it does where nothing at all is heard in them.
        let nothing = matches!(unheard(&self.reference), Some(Unheard::Reverb | Unheard::ReverbAndDelay));
        if self.reference.repeats().is_some() || nothing || orig.tail_early.is_nan() || orig.tail_early <= FLOOR {
            return (guess, None);
        }
        // A reverb is wider than the voice it comes from. Rests that aren't are full of an echo that nobody could make out, and the
        // long narrow reverb that `matched` finds is the nearest thing to it.
        let misread = known.is_none() && self.falls_sooner(orig.tail_rt60);
        if guess != Some(Guess::Files) && orig.tail_width <= self.reference.width && !misread {
            return (guess, None);
        }
        let bare = found.rested(&[id]);
        if guess == Some(Guess::Files) {
            // What is heard in the rests may be music, so no more than usual.
            return (guess, Some(self.like_the_original(&bare, id, USUAL, By::Rests, USUAL.send)));
        }
        let works = found.block(id).is_some_and(Block::works);
        let [least, most] = LENGTHS;
        let length = if works { set.decay } else { orig.tail_rt60 };
        let guess = guess.or(misread.then_some(Guess::Misread));
        let drowned = guess == Some(Guess::Drowned);
        let unusual = (drowned || orig.tail_rt60.is_nan()) && !(least..=most).contains(&length);
        let odd = misread || guess.is_some() && (unusual || self.wider(found) > TOO_WIDE);
        // Noise, a room or notes held longer hide what a reverb adds to yours. It is there all the same.
        let yours = self.tails(&self.play(&bare).track)[0];
        let louder = !works && yours > orig.tail_early;
        let hidden = yours.is_nan() || louder;
        if !odd && !hidden {
            return (guess, None);
        }
        let sure = !misread && !drowned && orig.tail_rt60.is_finite();
        let by = match (louder, sure) {
            (true, _) => By::Width,
            (false, true) => By::Everything,
            (false, false) => By::Rests,
        };
        let start = Room {
            decay: if sure { orig.tail_rt60 } else { USUAL.decay },
            ..USUAL
        };
        (guess, Some(self.like_the_original(&bare, id, start, by, LOUDEST)))
    }

    /// The reverb that the gaps are `sure` of, if it isn't about what `found` has `set`. How loud one rings after a line hangs on how you
    /// end the line too, so by the rests alone yours can get far too much of it, or none. They only say how it sounds.
    fn as_the_gaps_say(&self, found: &Chain, id: u32, set: &Room, sure: &Whole, decay: f64) -> Option<Room> {
        let works = found.block(id).is_some_and(Block::works);
        let bare = found.rested(&[id]);
        let silent = Room { send: SILENT, ..USUAL };
        if self.missing(sure, &bare) <= 0.0 {
            return works.then_some(silent);
        }
        let start = Room {
            decay,
            ..if works {
                set.clone()
            } else if self.reference.repeats().is_some() {
                USUAL
            } else {
                self.like_the_original(&bare, id, Room { decay, ..USUAL }, By::Tone, LOUDEST)
            }
        };
        let start = Room {
            width: sure.width().unwrap_or(start.width),
            ..start
        };
        match self.sent_like(&bare, id, start, sure, &Map::new()) {
            Some(room) => (!works || !room.is_nearly(set)).then_some(room),
            None => works.then_some(silent),
        }
    }

    /// The reverb that explains the most of the original's gaps, instead of what `found` has `set`. `softer` is whether what the rests say
    /// counts too: something else may ring in both, and then the softer of the two is nearer.
    fn likeliest(&self, found: &Chain, id: u32, set: &Room, likely: &Whole, softer: bool) -> Option<Room> {
        let works = found.block(id).is_some_and(Block::works);
        if softer && !works {
            return None;
        }
        let bare = found.rested(&[id]);
        let start = Room {
            decay: likely.rt60,
            ..if softer { set.clone() } else { USUAL }
        };
        let Some(mut room) = self.sent_like(&bare, id, start, likely, &Map::new()) else {
            return Some(Room { send: SILENT, ..USUAL });
        };
        if softer {
            room.send = room.send.min(set.send);
        }
        // It makes your voice no wider than the original's, unless it is that already.
        for _ in 0..3 {
            let more = self.wider(&bare.set(id, &Does::Verb(room.clone())));
            if !(more > 0.0 && self.wider(&bare) < 0.0) {
                break;
            }
            room.width = (room.width * 10f64.powf(-more / 20.0)).clamp(0.05, 1.0);
        }
        Some(rounded(&room))
    }

    /// Whether the original gets quiet much sooner than a reverb of this length would, in most of its rests. A single one may be cut
    /// off by the end of the song.
    fn falls_sooner(&self, length: f64) -> bool {
        let frames = |seconds: f64| (seconds * FPS) as usize;
        let level = |from: usize, to: usize| db(mean32(clip(&self.original, from as isize, to as isize)));
        let sooner = |&(_, end, next): &Rest| {
            let start = level(end + frames(0.1), end + frames(0.3));
            let line = |from: usize| start - 60.0 * ((from - end) as f64 / FPS - 0.15) / length;
            let last = next.min(end + frames(3.0)).min(self.original.len()).saturating_sub(MOMENT);
            (end + frames(0.3)..last).any(|t| level(t, t + MOMENT) < line(t) - SOONER)
        };
        let rests = self.rests();
        2 * rests.iter().filter(|rest| sooner(rest)).count() > rests.len()
    }

    /// How much wider your voice is than the original's, in dB.
    fn wider(&self, chain: &Chain) -> f64 {
        self.read(&self.play(chain))
            .map_or(f64::NAN, |yours| yours.width - self.reference.width)
    }

    /// `room` as loud as the original's, by what it adds to your voice alone, and never so loud that your voice gets wider than the
    /// original's: an echo in the rests, or music, makes a reverb seem louder than it is.
    fn like_the_original(&self, bare: &Chain, id: u32, mut room: Room, by: By, most: f64) -> Room {
        let orig = &self.reference.space;
        let alone = self.play(bare).track;
        for _ in 0..8 {
            let with = bare.set(id, &Does::Verb(room.clone()));
            let narrower = -self.wider(&with);
            let more = if by == By::Width {
                narrower
            } else {
                let mut track = self.play(&with).track;
                self.hush(&mut track, &alone);
                let now = self.tails(&track);
                if by == By::Tone {
                    let decay = room.decay;
                    room = Room {
                        decay,
                        ..nearer(room, orig, now)
                    };
                    continue;
                }
                if by == By::Everything {
                    room = nearer(room, orig, now);
                }
                (orig.tail_early - now[0]).min(narrower)
            };
            room.send = (room.send + if more.is_finite() { more.clamp(-12.0, 12.0) } else { 0.0 }).clamp(FAINTEST, most);
        }
        rounded(&room)
    }

    /// How much louder `yours` is than the original's at a usual moment where the original sings out and you sing too, in dB.
    pub fn louder(&self, yours: &Track) -> f64 {
        let yours = &yours.k;
        let level = |k: &[f32], t: usize| db(k[t..t + MOMENT].iter().map(|&x| f64::from(x)).sum());
        let last = yours.len().min(self.original.len()).saturating_sub(MOMENT);
        let all: Vec<[f64; 2]> = (0..last)
            .step_by(NEXT)
            .map(|t| [level(&self.original, t), level(yours, t)])
            .collect();
        let least = percentile(&all.iter().map(|x| x[0]).collect::<Vec<_>>(), 95.0) - SOFT;
        let sung = all.iter().filter(|x| x[0] > least && x[1] > x[0] - MISSING);
        median(&sung.map(|x| x[1] - x[0]).collect::<Vec<_>>())
    }
}
