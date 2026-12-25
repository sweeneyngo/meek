mod common;

use common::{Rng, SONG, mix, reverb, shaped_noise};
use meek_core::align::separate;
use meek_core::dsp::{Audio, SR};
use meek_core::features::{Profile, profile, track};
use meek_core::space::FLOOR;
use meek_core::unheard::{Unheard, unheard};

/// What meek measures of an original with this voice, when one of its two files has this much noise the other hasn't.
fn original(voice: &Audio, noise: f64) -> Profile {
    let seconds = SONG.inst.len() as f64 / SR as f64;
    let full = mix(&mix(&SONG.inst, voice), &shaped_noise(&mut Rng::new(9), seconds, 0.5, noise));
    let music = track(&SONG.inst, false);
    let parted = separate(&full, &SONG.inst, &music).expect("separate");
    profile(&parted.track, &music, parted.bleed_db, Some(parted.bleed_bands), None).expect("profile")
}

#[test]
fn files_are_only_blamed_for_what_better_ones_would_show() {
    let wet = reverb(&SONG.vocal, 1.2, -10.0, 3, 0.0);
    let clean = original(&wet, 0.0);
    assert_eq!(unheard(&clean), None);
    // As much noise as a poor mp3 leaves behind.
    assert_eq!(unheard(&original(&wet, 0.01)), Some(Unheard::Reverb));

    // Music left over, with room over it for how much reverb there is and no more, as from one mp3.
    let mut thin = clean.clone();
    thin.bleed = -30.0;
    thin.space.tail_floor = thin.space.tail_early - 10.0;
    assert_eq!(unheard(&thin), Some(Unheard::ReverbSound));
    // No rest to listen in, or no reverb at all, is the song's own.
    let mut no_rests = thin.clone();
    no_rests.rests = 0;
    let mut dry = thin;
    dry.space.tail_early = FLOOR;
    assert_eq!((unheard(&no_rests), unheard(&dry)), (None, None));
}
