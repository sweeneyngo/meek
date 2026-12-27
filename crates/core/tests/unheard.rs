mod common;

use common::{Rng, SONG, mix, reverb, shaped_noise};
use meek_core::align::separate;
use meek_core::dsp::{Audio, SR};
use meek_core::features::{NO_BLEED, Profile, profile, track};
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
    let mut poor = original(&wet, 0.01);
    // The gaps between the words still say that there is no delay. The rests by themselves don't.
    assert_eq!(unheard(&poor), Some(Unheard::Reverb));
    poor.space.whole = None;
    assert_eq!(unheard(&poor), Some(Unheard::ReverbAndDelay));

    // Music left over, with room over it for how much reverb there is and no more, as from one mp3.
    let mut thin = clean.clone();
    thin.space.whole = None;
    thin.bleed = -30.0;
    thin.space.tail_floor = thin.space.tail_early - 10.0;
    assert_eq!(unheard(&thin), Some(Unheard::LengthAndWidth));
    // Its tone can be heard from 12 dB on, and the rest from 16.
    let with = |room: f64| {
        let mut p = thin.clone();
        p.space.tail_floor = p.space.tail_early - room;
        unheard(&p)
    };
    assert_eq!([with(14.0), with(17.0)], [Some(Unheard::LengthAndWidth), None]);
    // No room for a reverb, and an echo that falls fast enough to be judged: the page will ask to change that one.
    let mut echo = thin.clone();
    echo.space.tail_floor = echo.space.tail_early - 3.0;
    (echo.space.delay, echo.space.delay_level, echo.space.delay_feedback) = (0.4, -12.0, -8.0);
    assert_eq!(unheard(&echo), Some(Unheard::Reverb));

    // What better files can't change: a voice by itself, no rest to listen in, no reverb at all, or an echo that fills
    // the few rests there are.
    let but = |change: fn(&mut Profile)| {
        let mut p = thin.clone();
        change(&mut p);
        unheard(&p)
    };
    assert_eq!(but(|p| p.bleed = NO_BLEED), None);
    assert_eq!(but(|p| p.rests = 0), None);
    assert_eq!(but(|p| p.space.tail_early = FLOOR), None);
    assert_eq!(
        but(|p| (p.rests, p.space.delay, p.space.tail_width) = (2, f64::NAN, p.width - 9.0)),
        None
    );
}
