//! What the music left over in the original's voice keeps from meek, which better files would give back.

use crate::compare::{DECAY_ROOM, Status, analyse, repeats_fill};
use crate::features::{NO_BLEED, Profile};
use crate::space::FLOOR;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Unheard {
    /// Not even whether there is a reverb, and not the delay.
    ReverbAndDelay,
    /// Not even whether there is a reverb. A delay is still judged, and can be wrong.
    Reverb,
    /// How much reverb there is, and not how it sounds. A delay read from such files can be wrong too.
    ReverbSound,
}

impl Unheard {
    /// In a few words, for a list of songs.
    pub fn short(self) -> &'static str {
        match self {
            Unheard::ReverbAndDelay => "can't hear reverb or delay",
            Unheard::Reverb => "can't hear reverb",
            Unheard::ReverbSound => "reverb sound unsure",
        }
    }

    /// What is hidden, and which files would show it. The voice alone helps where no lossless pair would: nothing has to
    /// be taken out of it.
    pub fn full(self) -> String {
        let (hidden, them) = match self {
            Unheard::ReverbAndDelay => ("can't hear the reverb or the delay in these files", "them"),
            Unheard::Reverb => ("can't hear the reverb in these files, and may get the delay wrong", "both"),
            Unheard::ReverbSound => (
                "can't hear how the reverb sounds in these files, and may get the delay wrong",
                "both",
            ),
        };
        format!(
            "meek {hidden}. The original and its off-vocal from the same release, as WAV or FLAC, or the original's voice alone, would show {them}."
        )
    }
}

/// What better files would let meek hear in this original, if anything.
pub fn unheard(original: &Profile) -> Option<Unheard> {
    let p = original;
    // Nothing is left of the music, or there is no rest to listen in, or no reverb to hide, or an echo fills the rests.
    // None of that is for better files to change.
    if p.bleed <= NO_BLEED || p.rests == 0 || p.space.tail_early <= FLOOR || repeats_fill(p) {
        return None;
    }
    // Held against a perfect copy of itself, what meek still can't say is down to the original. So the limits are the
    // readings' own.
    let copy = analyse(p, p, None, 0, 0.0, 1.0);
    let silent = |key| copy.space.iter().any(|row| row.key == key && row.status == Status::Unknown);
    if silent("tail_early") {
        // A delay can have room to be judged where the reverb has none, and the page then asks you to change it.
        return Some(if copy.delay.status == Status::Unknown {
            Unheard::ReverbAndDelay
        } else {
            Unheard::Reverb
        });
    }
    // The decay takes the most room of all that makes up the sound of a reverb. An echo hides it too, so its row can't say why.
    (p.space.tail_early < p.space.tail_floor + DECAY_ROOM).then_some(Unheard::ReverbSound)
}
