//! A match for a song that nobody turns a knob on afterwards. Where the original's reverb can hardly be read, it gets one that can't
//! be far off. On the page somebody hears a wrong guess and turns it down.

use crate::chain::{Block, Chain, Does};
use crate::dsp::FPS;
use crate::mixer::{Rig, Room};
use crate::recipe::{FAINTEST, LOUDEST, USUAL, Unit, nearer, rounded};
use crate::space::{ECHO_RESTS, FLOOR};
use crate::stats::{db, median, percentile};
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
}

/// How far a reverb has to be over what is left of the music, in dB, before its length is believed whatever it is.
const CLEAR: f64 = 20.0;
/// Most reverbs on a voice are this long, in seconds. One that is hard to read and that reads longer or shorter was misread more
/// often than not.
const LENGTHS: [f64; 2] = [1.0, 2.0];

/// A voice this much wider than the original's has too loud a reverb, in dB.
const TOO_WIDE: f64 = 3.0;

/// What a reverb is brought to the original's by.
#[derive(Clone, Copy, PartialEq, Eq)]
enum By {
    /// How loud it is in the rests.
    Rests,
    /// That, its length and its tone.
    Everything,
    /// How wide the voice is, where you still sing in the rests.
    Width,
}

/// How a voice goes with the original's from moment to moment.
#[derive(Clone, Copy, Debug)]
pub struct Moments {
    /// How much louder yours is at a usual moment, in dB.
    pub off: f64,
    /// The share of the time that it is more than `FAR` louder or quieter.
    pub far: f64,
}

pub const FAR: f64 = 3.0;
/// A moment, and from one to the next, in frames.
const MOMENT: usize = 20;
const NEXT: usize = 5;
/// A move begins this long before its phrase, in seconds.
const LEAD: f64 = 0.2;
/// This far under its loud moments the original's voice is breath and ends of words, in dB.
const SOFT: f64 = 12.0;

impl Rig {
    /// A match as `matched` finds it, but for a reverb that it can't be sure of. The reason, if it is a guess.
    pub fn careful(&self, chain: &Chain) -> Result<(Chain, Option<Guess>), String> {
        let found = self.matched(chain, None)?;
        let (guess, room) = self.ordinary(&found);
        let verb = found.open(Unit::Room).pop().and_then(|id| found.block(id)).cloned();
        let (Some(room), Some(verb)) = (room, verb) else {
            return Ok((self.held(found), guess));
        };
        // All the others are found anew beside it: a long reverb hides how uneven a voice is, and how loud.
        let set = Block {
            lock: true,
            does: Does::Verb(room.clone()),
            ..verb.clone()
        };
        let again = self.matched(&chain.clone().with(set), None)?;
        let set = Block {
            does: Does::Verb(room),
            ..verb
        };
        Ok((self.held(again.with(set)), guess))
    }

    /// `chain` with volume moves that hold until the next phrase, or until the song is over. A match lets one go soon after the
    /// original's phrase, and a word that you hold longer would jump back in the middle.
    fn held(&self, mut chain: Chain) -> Chain {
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
        let rests = self.rests().len();
        let guess = match unheard(&self.reference) {
            Some(_) => Some(Guess::Files),
            None if orig.tail_early <= FLOOR => None,
            None if rests < ECHO_RESTS => Some(Guess::Rests(rests)),
            None if orig.tail_early < orig.tail_floor + CLEAR => Some(Guess::Drowned),
            None => None,
        };
        // An echo fills the rests, and `matched` goes by other signs then. So it does where nothing at all is heard in them.
        let nothing = matches!(unheard(&self.reference), Some(Unheard::Reverb | Unheard::ReverbAndDelay));
        if orig.delay.is_finite() || nothing || orig.tail_early.is_nan() || orig.tail_early <= FLOOR {
            return (guess, None);
        }
        // A reverb is wider than the voice it comes from. Rests that are narrower are full of an echo that nobody could make out, and
        // the long narrow reverb that `matched` finds is the nearest thing to it.
        if guess != Some(Guess::Files) && orig.tail_width < self.reference.width {
            return (guess, None);
        }
        let bare = found.off(|b| b.id == id);
        if guess == Some(Guess::Files) {
            // What is heard in the rests may be music, so no more than usual.
            return (guess, Some(self.like_the_original(&bare, id, USUAL, By::Rests, USUAL.send)));
        }
        let works = found.block(id).is_some_and(Block::works);
        let [least, most] = LENGTHS;
        let length = if works { set.decay } else { orig.tail_rt60 };
        let odd = guess.is_some() && (!(least..=most).contains(&length) || self.wider(found) > TOO_WIDE);
        // Noise, a room or notes held longer hide what a reverb adds to yours. It is there all the same.
        let yours = self.tails(&self.play(&bare).track)[0];
        let louder = !works && yours > orig.tail_early;
        let hidden = yours.is_nan() || louder;
        if !odd && !hidden {
            return (guess, None);
        }
        let sure = guess.is_none() && orig.tail_rt60.is_finite();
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
            let with = bare.set(id, Does::Verb(room.clone()));
            let narrower = -self.wider(&with);
            let more = if by == By::Width {
                narrower
            } else {
                let mut track = self.play(&with).track;
                self.hush(&mut track, &alone);
                let now = self.tails(&track);
                if by == By::Everything {
                    room = nearer(room, orig, now);
                }
                (orig.tail_early - now[0]).min(narrower)
            };
            room.send = (room.send + if more.is_finite() { more.clamp(-12.0, 12.0) } else { 0.0 }).clamp(FAINTEST, most);
        }
        rounded(&room)
    }

    /// Your voice after a chain against the original's, moment by moment where the original sings out.
    pub fn moments(&self, chain: &Chain) -> Moments {
        let yours = self.play(chain).track.k;
        let level = |k: &[f32], t: usize| db(k[t..t + MOMENT].iter().map(|&x| f64::from(x)).sum());
        let last = yours.len().min(self.original.len()).saturating_sub(MOMENT);
        let all: Vec<[f64; 2]> = (0..last)
            .step_by(NEXT)
            .map(|t| [level(&self.original, t), level(&yours, t)])
            .collect();
        let least = percentile(&all.iter().map(|x| x[0]).collect::<Vec<_>>(), 95.0) - SOFT;
        let off: Vec<f64> = all.iter().filter(|x| x[0] > least).map(|x| x[1] - x[0]).collect();
        let far = off.iter().filter(|x| x.abs() > FAR).count();
        Moments {
            off: median(&off),
            far: far as f64 / off.len().max(1) as f64,
        }
    }
}
