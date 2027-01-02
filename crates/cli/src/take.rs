//! Reading your vocal from its file, and finding its place in the song.
use std::path::Path;
use std::thread;

use meek_core::align::align_to;
use meek_core::dsp::{Audio, SR, shift};
use meek_core::features::{Profile, Track, track};
use meek_core::files::alike;
use meek_core::notes::Notes;
use meek_core::take::{Found, Pauses, centred, clipped, faded, flat_topped};

use crate::store;
use crate::{Placed, decode, load, placed};

/// A take this close to its place, in milliseconds, was sung there: a singer is late by that much, and a file is not.
const LEAVE_MS: isize = 40;
/// A take that has to be moved by more than this, in seconds, and that fits the original no better than this, is not from this song.
/// The right takes tried reached 0.45 and more, wrong files 0.16 to 0.34.
const FAR_OFF: isize = 1;
const FITS: f64 = 0.35;

/// A take as it is in its file, and what only the file tells.
pub(crate) struct Recording {
    pub take: Audio,
    found: Found,
}

pub(crate) fn recording(path: &str) -> Result<Recording, String> {
    let take = load(path)?;
    let own = decode(path, &[])?;
    let rate = SR as f64 * own.len() as f64 / take.len().max(1) as f64;
    let clipped = clipped(&own, rate);
    let found = Found {
        looked: true,
        flat: clipped.is_empty() && flat_topped(&own),
        clipped,
        ..Found::default()
    };
    Ok(Recording { take, found })
}

/// Brings a take to its place in the song, into the middle and to a soft end, and writes down what was wrong with it. `music` is the
/// off-vocal, to look for it in the take, and `notes` are the original's.
pub(crate) fn taken_in(
    raw: Recording,
    original: &Profile,
    ref_k: &[f32],
    music: Option<(&Audio, &Track)>,
    notes: Option<&Notes>,
) -> Result<Placed, String> {
    let Recording { mut take, found } = raw;
    let aside = centred(&mut take);
    let inst = music.map(|(inst, _)| inst);
    let (music, placed) = thread::scope(|s| {
        let take = &take;
        let music = music.map(|(inst, it)| s.spawn(move || music_in(take, inst, it)));
        let placed = placed(take, ref_k, LEAVE_MS * SR as isize / 1000);
        (music.map(|m| m.join().unwrap_or(0.0)), placed)
    });
    let mut placed = placed?;
    let lost = is_lost(&placed, take.len() as f64 / placed.vocal.len() as f64);
    if lost && placed.from_start {
        let vocal = shift(&take, 0, placed.vocal.len())?;
        placed = Placed {
            track: track(&vocal, true),
            vocal,
            lag: 0,
            off: 0,
            sure: true,
            ..placed
        };
    }
    placed.pauses = Pauses::of(&placed.track, &original.spans);
    let leaks = inst.is_some_and(|inst| placed.pauses.leak(&placed.vocal, inst));
    let ends = (take.len() as isize + placed.lag).max(0) as usize;
    placed.found = Found {
        aside,
        moved: placed.lag,
        off: placed.off,
        cut_off: faded(&mut placed.vocal, ends).then_some(ends),
        music,
        leaks,
        noise: placed.pauses.noise(leaks),
        key: notes.and_then(|notes| notes.moved(&Notes::of(&placed.vocal))),
        nowhere: lost,
        from_start: placed.from_start,
        ..found
    };
    Ok(placed)
}

/// The notes that the original sings. For a song from an older meek they are worked out from its voice, and kept from then on.
pub(crate) fn notes_of(song: &str) -> Option<Notes> {
    let [kept, voice] = [store::song_file(song, "notes.bin").ok()?, store::song_file(song, "voice.wav").ok()?];
    let made = |path: &Path| path.metadata().and_then(|file| file.modified()).ok();
    // An older meek that measures the song again leaves the notes of the original before that behind.
    if let (true, Ok(bytes)) = (made(&kept) >= made(&voice), std::fs::read(&kept)) {
        return Some(Notes::from_bytes(&bytes));
    }
    let notes = Notes::of(&load(&voice.display().to_string()).ok()?);
    // The next take only waits a little longer without the file.
    let _ = store::write(&kept, notes.to_bytes());
    Some(notes)
}

/// How much of the off-vocal is in a take, from 0 to 1, wherever in it the song begins.
fn music_in(take: &Audio, inst: &Audio, it: &Track) -> f64 {
    align_to(inst, &it.k, take, true).map_or(0.0, |found| alike(&found.audio, inst))
}

/// Whether the best place for a take is far off and fits badly. A file that is only a `share` as long as the song can't fit all of it.
fn is_lost(placed: &Placed, share: f64) -> bool {
    placed.lag.abs() > FAR_OFF * SR as isize && placed.corr < FITS * share.min(1.0).sqrt()
}
