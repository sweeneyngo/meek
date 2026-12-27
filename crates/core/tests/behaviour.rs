mod common;

use std::ops::Range;

use common::*;
use meek_core::align::separate;
use meek_core::compare::{Band, Fit, Kind, Report, Status, WORTH, analyse, analyse_with, fit_eq, render};
use meek_core::dsp::{Audio, BINS, Framer, HOP, Pitcher, SR, T, coarse_lag, envelope, fine_lag, n_frames, shift, subtract};
use meek_core::features::{Profile, profile, track};
use meek_core::gaps::{BySides, Repeat};
use meek_core::mixer::{Checked, Rig, Settings};
use meek_core::plot::timeline;
use meek_core::sections::{detect, merge, parse};
use meek_core::space::FLOOR;
use meek_core::stats::{db, nanmedian, percentile};
use meek_core::tone::{Mixed, SHARE, does, known};

fn error_db(got: &Audio, want: &Audio, reference: &Audio) -> f64 {
    let power = |a: &Audio, b: Option<&Audio>| -> f64 {
        let n = a.len() * 2;
        (0..2)
            .flat_map(|c| (0..a.len()).map(move |s| (c, s)))
            .map(|(c, s)| {
                let d = f64::from(a.0[c][s]) - b.map_or(0.0, |b| f64::from(b.0[c][s]));
                d * d
            })
            .sum::<f64>()
            / n as f64
    };
    db(power(got, Some(want))) - db(power(reference, None))
}

#[test]
fn beyond_its_two_ends_a_song_is_silent() {
    let short = shaped_noise(&mut Rng::new(1), 0.05, 0.0, 0.1);
    // The same with three hops of silence on both sides, so that none of these frames reaches an end of it.
    let padded = shift(&short, 3 * HOP as isize, short.len() + 6 * HOP).unwrap();
    let (mut at_the_ends, mut inside) = (Framer::new(&short), Framer::new(&padded));
    for frame in 0..n_frames(short.len()) {
        assert!(at_the_ends.at(frame) == inside.at(frame + 3), "frame {frame}");
    }
}

#[test]
fn subtract_recovers_vocal_from_shifted_eqd_full() {
    let s = &*SONG;
    let coloured = scale(
        &eq(
            &s.inst,
            &[Band {
                kind: Kind::Bell,
                freq: 1000.0,
                gain: 1.5,
                bw: 2.0,
            }],
        ),
        20.0 * 0.9f64.log10(),
    );
    let full = shift(&mix(&coloured, &s.vocal), 1234, s.inst.len() + 1234).unwrap();
    let env = envelope(&track(&full, false).k);
    let (coarse, _) = coarse_lag(&envelope(&s.it.k), &env);
    let lag = fine_lag(&s.inst, &full, coarse, &env).unwrap();
    assert_eq!(lag, -1234);
    let (vocal, _) = subtract(&shift(&full, lag, s.inst.len()).unwrap(), &s.inst);
    assert!(error_db(&vocal, &s.vocal, &s.vocal) < -30.0);
}

#[test]
fn subtract_tracks_a_gain_ride() {
    let s = &*SONG;
    let frames = s.inst.len() / 480 + 1;
    let ride: Vec<f32> = (0..s.inst.len())
        .map(|i| 10f64.powf((20.0 * (i / 480) as f64 / (frames - 1) as f64).sin() / 20.0) as f32)
        .collect();
    let apply = |x: &Audio| Audio(x.0.clone().map(|ch| ch.iter().zip(&ride).map(|(v, r)| v * r).collect()));
    let (vocal, _) = subtract(&apply(&mix(&s.inst, &s.vocal)), &s.inst);
    assert!(error_db(&vocal, &apply(&s.vocal), &s.vocal) < -25.0);
}

fn ridden(x: &Audio, ride: impl Fn(usize) -> f64) -> Audio {
    Audio(
        x.0.clone()
            .map(|ch| ch.iter().enumerate().map(|(s, &v)| (f64::from(v) * ride(s)) as f32).collect()),
    )
}

/// 20 s of noise for a voice, that rests for the last 0.3 s of every second.
fn resting(rms: f64) -> Audio {
    let sings = |s: usize| if s % SR < SR * 7 / 10 { 1.0 } else { 0.0 };
    ridden(&shaped_noise(&mut Rng::new(2), 20.0, 0.0, rms), sings)
}

/// What is left in the vocal between the lines of `looped`, in dB under the music there.
fn left_between_lines(vocal: &Audio, inst: &Audio) -> f64 {
    let between = |a: &Audio| -> f64 {
        a.0.iter()
            .flat_map(|ch| ch.iter().enumerate())
            .filter(|(s, _)| (26..39).contains(&(s % (4 * SR) * 10 / SR)))
            .map(|(_, &v)| f64::from(v) * f64::from(v))
            .sum()
    };
    db(between(vocal)) - db(between(inst))
}

#[test]
fn a_voice_that_follows_the_music_leaves_none_of_it_behind() {
    let (inst, voice) = looped(32);
    let (vocal, _) = subtract(&mix(&inst, &voice), &inst);
    let left = left_between_lines(&vocal, &inst);
    assert!(left < -30.0, "{left} dB left between the lines");
    let error = error_db(&vocal, &voice, &voice);
    assert!(error < -18.0, "the voice is {error} dB off");
}

/// The same voice, but it rests for only 0.8 s in every 4. The first gain takes so much of it for music that the rests are
/// hardly quieter than the lines, so fitting once more is not enough.
#[test]
fn a_voice_that_follows_the_music_and_hardly_rests_is_still_told_from_it() {
    let (inst, voice) = looped(32);
    let on = Audio(voice.0.map(|ch| (0..inst.len()).map(|s| ch[s % (2 * SR)]).collect()));
    let voice = ridden(&on, |s| if s % (4 * SR) < 16 * SR / 5 { 1.0 } else { 0.0 });
    let left = error_db(&subtract(&mix(&inst, &voice), &inst).0, &voice, &inst);
    assert!(left < -22.0, "{left} dB of the music left");
}

#[test]
fn a_gain_fitted_again_follows_a_gain_ride() {
    let (inst, voice) = looped(32);
    let frames = inst.len() / 480;
    let ride = |s: usize| 10f64.powf(3.0 * (20.0 * (s / 480) as f64 / frames as f64).sin() / 20.0);
    let full = ridden(&mix(&inst, &voice), ride);
    let left = left_between_lines(&subtract(&full, &inst).0, &inst);
    assert!(left < -30.0, "{left} dB left between the lines");
}

/// What is left of the music in a voice that rests for 0.2 s in every 4, away from where the song starts and ends. The
/// off-vocal is 20 s long.
fn left_under_noise(song: Range<usize>) -> f64 {
    let inst = shaped_noise(&mut Rng::new(1), 20.0, 0.0, 0.1);
    let voice = shaped_noise(&mut Rng::new(2), 20.0, 0.0, 0.06);
    let voice = ridden(&voice, |s| if s % (4 * SR) < 19 * SR / 5 { 1.0 } else { 0.0 });
    let full = ridden(&mix(&inst, &voice), |s| if song.contains(&s) { 1.0 } else { 0.0 });
    let inside = |x: &Audio| Audio(x.0.clone().map(|ch| ch[song.start + SR..song.end - SR].to_vec()));
    error_db(&inside(&subtract(&full, &inst).0), &inside(&voice), &inside(&inst))
}

/// In the seconds without a rest the gain has to fit by itself, at 1. And two files are rarely as long as each other: where
/// only the off-vocal plays nothing is left over, and yet that says nothing about the gain.
#[test]
fn a_gain_fitted_again_is_right_by_itself_and_beside_a_longer_off_vocal() {
    for (song, what) in [(0..20 * SR, "as long as"), (SR / 2..18 * SR, "shorter than")] {
        let left = left_under_noise(song);
        assert!(left < -80.0, "{left} dB of the music left in a song {what} its off-vocal");
    }
}

/// Noise for a voice, and no rests. No moment says more about the gain than another, and a level for each frame would only
/// follow the voice.
#[test]
fn noise_for_a_voice_moves_neither_the_gain_nor_the_level() {
    let inst = shaped_noise(&mut Rng::new(1), 20.0, 0.0, 0.1);
    let voice = shaped_noise(&mut Rng::new(2), 20.0, 0.0, 0.03);
    let error = error_db(&subtract(&mix(&inst, &voice), &inst).0, &voice, &voice);
    assert!(error < -30.5, "the voice is {error} dB off");
}

/// A third of a dB of ride, under loud noise for a voice that rests for a moment in every second. Counted by their
/// energy, the sung moments would have the ride left out. Each moment is judged by what it leaves instead.
#[test]
fn a_ride_that_only_the_rests_show_is_followed() {
    let inst = shaped_noise(&mut Rng::new(1), 20.0, 0.0, 0.1);
    let ride = |s: usize| 10f64.powf(0.3 * (std::f64::consts::TAU * s as f64 / (7 * SR) as f64).sin() / 20.0);
    let full = ridden(&mix(&inst, &resting(0.3)), ride);
    let (vocal, _) = subtract(&full, &inst);
    let rests = |a: &Audio| -> f64 {
        a.0.iter()
            .flat_map(|ch| ch.iter().enumerate())
            .filter(|(s, _)| (75..95).contains(&(s % SR * 100 / SR)))
            .map(|(_, &v)| f64::from(v) * f64::from(v))
            .sum()
    };
    let left = db(rests(&vocal)) - db(rests(&inst));
    assert!(left < -60.0, "{left} dB left in the rests");
}

/// How far meek's own guess of the music it leaves in a voice is off, in dB, over the frames that `at` picks.
fn guess_is_off(full: &Audio, inst: &Audio, voice: &Audio, at: impl Fn(usize) -> bool) -> f64 {
    let (vocal, [left, _]) = subtract(full, inst);
    let (wrong, music) = (track(&mix(&vocal, &ridden(voice, |_| -1.0)), false), track(inst, false));
    let sum = |of: &dyn Fn(usize) -> f64| (0..left.len()).filter(|&t| at(t)).map(of).sum::<f64>();
    db(sum(&|t| f64::from(left[t]) * f64::from(music.k[t]))) - db(sum(&|t| f64::from(wrong.k[t])))
}

#[test]
fn a_voice_says_how_much_of_the_music_may_be_left_in_it() {
    // A song 6 dB louder than its off-vocal, whose level jumps by 1 dB every 0.15 s. No one level for a frame can follow
    // that, and a limiter does it too.
    let s = &*SONG;
    let jumps = |i: usize| if (i / (SR * 3 / 20)).is_multiple_of(2) { 2.0 } else { 1.78 };
    let sung = |t: usize| s.phrases.iter().any(|&(a, b)| a * 100.0 < t as f64 && (t as f64) < b * 100.0);
    let off = guess_is_off(&ridden(&mix(&s.inst, &s.vocal), jumps), &s.inst, &ridden(&s.vocal, jumps), |t| {
        !sung(t)
    });
    assert!(off.abs() < 4.0, "{off} dB off after jumps");
    // Loud noise for a voice, which hides the level that the music is at. And under it music that stops for a moment: then
    // there is no level to find, and none that changes.
    let (voice, slow) = (resting(0.3), |i: usize| 1.0 + 0.03 * (i as f64 / SR as f64).sin());
    let music = shaped_noise(&mut Rng::new(1), 20.0, 0.0, 0.1);
    let stopping = ridden(&music, |i| if (40..50).contains(&(i % SR * 100 / SR)) { 1e-5 } else { 1.0 });
    for (inst, what) in [(music, "under a loud voice"), (stopping, "where the music stops")] {
        let full = ridden(&mix(&inst, &voice), slow);
        let off = guess_is_off(&full, &inst, &ridden(&voice, slow), |t| t % 100 < 70);
        assert!(off.abs() < 4.0, "{off} dB off {what}");
    }
}

/// What meek says about a perfect copy of the voice in a full song.
fn copied(full: &Audio, inst: &Audio, voice: &Audio) -> Report {
    let it = track(inst, false);
    let s = separate(full, inst, &it).expect("separate");
    let orig = profile(&s.track, &it, s.bleed_db, Some(s.bleed_bands), None).expect("the original");
    let copy = profile(&track(voice, true), &it, -120.0, None, Some(&orig)).expect("the copy");
    analyse(&orig, &copy, None, 0, 0.0, 1.0)
}

/// Music without any treble says little about its own level, and the reverb hides that even more. But without a level of
/// its own none is used, so that is no reason to leave the reverb out.
#[test]
fn a_level_that_is_not_used_hides_no_reverb() {
    let (inst, tone, _) = synth_song(40.0, 3);
    let inst = lowpass(&inst, 3000.0);
    // Under its lowest note a voice has little, so give it some room there.
    let lows = Band {
        kind: Kind::LowShelf,
        freq: 200.0,
        gain: 3.0,
        bw: 1.0,
    };
    let sung = eq(&mix(&tone, &breath(&tone)), &[lows]);
    let voice = reverb(&sung, 1.4, -12.0, 1, -4.0);
    let space = copied(&mix(&inst, &voice), &inst, &voice).space;
    let lows = space.iter().find(|row| row.key == "tail_lows").expect("the lows of the reverb");
    assert!(lows.status == Status::Ok, "{:?} {}", lows.status, lows.diff);
}

/// The tone of a dull voice and of its perfect copy, in a song whose treble changes while someone sings: it is `duck` times
/// as loud, and has noise of its own that is 5 dB quieter in the rests.
fn under_other_treble(duck: f64, noise: f64) -> Fit {
    let top = |x: &Audio| mix(x, &ridden(&lowpass(x, 9000.0), |_| -1.0));
    let hiss = |seed: u64| top(&shaped_noise(&mut Rng::new(seed), 40.0, 0.0, 1.0));
    let (inst, tone, phrases) = synth_song(40.0, 3);
    let sung = |s: usize| phrases.iter().any(|&(a, b)| (a..b).contains(&(s as f64 / SR as f64)));
    let while_sung = |x: &Audio, on: f64, off: f64| ridden(x, |s| if sung(s) { on } else { off });
    let voice = lowpass(&mix(&tone, &breath(&tone)), 9000.0);
    let voice = mix(&voice, &while_sung(&hiss(9), 3e-4, 0.0));
    let music = mix(&lowpass(&inst, 9000.0), &while_sung(&top(&inst), duck, 1.0));
    let full = mix(&mix(&music, &voice), &while_sung(&hiss(12), noise, noise * 0.56));
    copied(&full, &inst, &voice).tone.fit.expect("a tone")
}

/// A master that is pressed in bands turns the treble of the music down with the voice, and an encoder leaves more of it
/// while someone sings. The quietest seconds are rests, and have none of that. The bands under it are as good as ever.
#[test]
fn treble_left_while_someone_sings_is_not_taken_for_the_voice() {
    for (duck, noise, what) in [(0.85, 0.0, "pressed in bands"), (1.0, 3.9e-4, "encoded")] {
        let fit = under_other_treble(duck, noise);
        assert!(
            fit.bands.is_empty() && fit.top_hz > 7900.0,
            "{what}, up to {} Hz: {:?}",
            fit.top_hz,
            fit.bands
        );
    }
}

/// Sung again: the timing drifts up to 40 ms either way.
fn drifted(x: &Audio) -> Audio {
    Audio(x.0.clone().map(|ch| {
        (0..ch.len())
            .map(|i| {
                let t = i as f64 / SR as f64;
                let from = ((t + 0.04 * (0.9 * t).sin()) * SR as f64).max(0.0);
                let at = |k: usize| ch.get(k).copied().unwrap_or(0.0);
                let (k, share) = (from as usize, from.fract() as f32);
                at(k) * (1.0 - share) + at(k + 1) * share
            })
            .collect()
    }))
}

/// A breath of 0.4 s.
fn breathe(x: &mut Audio, at: f64, rms: f64) {
    let noise = shaped_noise(&mut Rng::new(8), 0.4, 0.3, rms);
    for (ch, noise) in x.0.iter_mut().zip(&noise.0) {
        ch[(at * SR as f64) as usize..].iter_mut().zip(noise).for_each(|(v, n)| *v += n);
    }
}

#[test]
fn a_take_is_placed_where_it_belongs_or_called_unsure() {
    let join = |parts: &[&Audio]| Audio(std::array::from_fn(|c| parts.iter().flat_map(|p| p.0[c].iter().copied()).collect()));
    let cut = |x: &Audio, a: f64, b: f64| {
        Audio(
            x.0.clone()
                .map(|ch| ch[(a * SR as f64) as usize..(b * SR as f64) as usize].to_vec()),
        )
    };
    let wait = |x: &Audio, seconds: f64| Audio(x.0.clone().map(|ch| [vec![0.0; (seconds * SR as f64) as usize], ch].concat()));
    let envelope_of = |x: &Audio| envelope(&track(x, false).k);
    let found = |song: &[f64], take: &Audio| {
        let found = meek_core::align::place(song, &envelope_of(take));
        (found.lag as f64 / SR as f64, found.sure)
    };
    let is_at = |song: &[f64], take: &Audio, seconds: f64, within: f64| {
        let (at, sure) = found(song, take);
        assert!(sure && (at - seconds).abs() < within, "{at} s, sure: {sure}, not {seconds} s");
    };

    // A verse, something else, and the verse again. The verse has a line every 4 s, the rest comes as it likes.
    let (verse, (_, other, lines)) = (rhythm(1, 0.25, 0.8), synth_song(40.0, 2));
    let song = join(&[&verse, &other, &verse]);
    let sung = envelope_of(&song);
    assert!(
        !found(&sung, &cut(&song, 9.7, 13.3)).1,
        "a line that comes back, cut out of the song"
    );
    // The same line rendered from the start of the song.
    is_at(&sung, &with_span(&cut(&song, 0.0, 13.3), (0.0, 9.7), None), 0.0, 0.02);
    // One held line rendered from the start to the end of the song, with a faint breath leading into it. It is so
    // little of the render that the silence around it sets the floor of its loudness.
    let (from, to) = (40.0 + lines[3].0, 40.0 + lines[3].1);
    let mut held = with_span(&with_span(&song, (0.0, from - 0.1), None), (to + 0.1, 120.0), None);
    breathe(&mut held, from - 0.4, 0.002);
    is_at(&sung, &held, 0.0, 0.02);
    // Lines that are sung once, cut out from far into the song. Three of them also fit the start of the song well,
    // but a render from the start would not be singing yet.
    let from = 40.0 + lines[1].0 - 0.3;
    assert!(
        !found(&sung, &cut(&song, from, 40.0 + lines[3].1 + 0.3)).1,
        "three lines cut out of the song"
    );
    is_at(&sung, &cut(&song, from, 40.0 + lines[7].1 + 0.3), from, 0.02);
    // The first verse alone, which fits the last one just as well.
    is_at(&sung, &cut(&song, 0.0, 40.0), 0.0, 0.02);
    // A whole take, quiet and after a count-in of 2 s.
    is_at(&sung, &wait(&scale(&song, -20.0), 2.0), -2.0, 0.02);

    // Six verses alike after an intro of 6 s, and another singer's timing.
    let short = cut(&verse, 1.9, 17.9);
    let alike = join(&[&short; 6]);
    let with_intro = wait(&alike, 6.0);
    let sung = envelope_of(&with_intro);
    // The first verse from the start, with a breath before it.
    let mut breath = drifted(&cut(&with_intro, 0.0, 22.0));
    breathe(&mut breath, 4.0, 0.02);
    is_at(&sung, &breath, 0.0, 0.1);
    // The same with a drum left over in the original, far louder than its singer.
    let mut drum = with_intro.clone();
    drum.0.iter_mut().for_each(|side| side[2 * SR..2 * SR + 100].fill(30.0));
    is_at(&envelope_of(&drum), &breath, 0.0, 0.1);
    // The whole take after a count-in. One verse later it fits almost as well.
    is_at(&sung, &wait(&drifted(&with_intro), 2.0), -2.0, 0.1);
    // The same song without its intro sings at once. A line cut out of it is not at its start for that.
    let line = drifted(&cut(&alike, 39.8, 43.4));
    assert!(!found(&envelope_of(&alike), &line).1, "a line cut out of a song that sings at once");
}

#[test]
fn quiet_bleed_is_not_a_phrase() {
    let s = &*SONG;
    let mut bleed = s.vocal.clone();
    let (a, b) = ((36.5 * SR as f64) as usize, (38.5 * SR as f64) as usize);
    let g = 10f32.powf(-14.0 / 20.0);
    for c in 0..2 {
        for i in a..b {
            bleed.0[c][i] += s.inst.0[c][i] * g;
        }
    }
    assert_eq!(measure(&bleed, &s.it).phrases.len(), s.phrases.len());
}

fn median_pitch(hz: f64) -> f64 {
    let tone: Vec<f32> = (0..SR)
        .map(|i| {
            (1..10)
                .map(|h| (2.0 * std::f64::consts::PI * hz * f64::from(h) * i as f64 / SR as f64).sin() / f64::from(h))
                .sum::<f64>() as f32
        })
        .collect();
    let audio = Audio([tone.clone(), tone]);
    let (mut framer, mut pitcher) = (Framer::new(&audio), Pitcher::default());
    let f0: Vec<f64> = (0..n_frames(audio.len()))
        .map(|t| {
            let power: Vec<f32> = framer.at(t)[0].iter().map(|c| c.norm_sqr()).collect();
            assert_eq!(power.len(), BINS);
            f64::from(pitcher.f0(&power))
        })
        .collect();
    nanmedian(&f0)
}

#[test]
fn pitch_of_harmonic_tone() {
    assert!((median_pitch(150.0) - 150.0).abs() < 3.0);
}

#[test]
fn pitch_reaches_c2() {
    let f0 = median_pitch(65.4);
    assert!((f0 - 65.4).abs() < 1.5, "{f0}");
}

#[test]
fn phrases_match_the_synth() {
    let s = &*SONG;
    assert_eq!(s.reference.phrases.len(), s.phrases.len());
    for (p, (a, b)) in s.reference.phrases.iter().zip(&s.phrases) {
        assert!((p[0] - a).abs() < 0.1, "start {} vs {a}", p[0]);
        assert!((p[1] - b).abs() < 0.15, "end {} vs {b}", p[1]);
    }
}

#[test]
fn wet_tails_split_phrases_with_gaps_over_a_second() {
    let s = &*SONG;
    let wet = reverb(&delay(&s.vocal, 0.4, -8.0, -6.0), 3.0, -2.0, 1, 0.0);
    let short_gaps = s.phrases.windows(2).filter(|w| w[1].0 - w[0].1 < 1.1).count();
    assert_eq!(measure(&wet, &s.it).phrases.len(), s.phrases.len() - short_gaps);
}

#[test]
fn dry_vocal_has_floor_tail_and_mono_width() {
    assert_eq!(SONG.reference.space.tail_early, FLOOR);
    assert_eq!(SONG.reference.width, FLOOR);
}

#[test]
fn shelf_and_bell_responses() {
    let hs = band_response(Kind::HighShelf, 3000.0, 6.0, 1.0);
    assert!((hs[23] - 6.0).abs() < 0.3 && hs[0].abs() < 0.1);
    let ls = band_response(Kind::LowShelf, 300.0, -6.0, 1.0);
    assert!((ls[0] + 6.0).abs() < 0.6 && ls[23].abs() < 0.1);
    let bell = band_response(Kind::Bell, 2000.0, 4.0, 1.0);
    let at = T.centers.iter().position(|c| c.round() == 2000.0).unwrap();
    assert!((bell[at] - 4.0).abs() < 0.1);
}

#[test]
fn identity_is_all_ok() {
    let (_, text) = check(&SONG.vocal);
    for line in table_rows(&text) {
        assert!(line.ends_with("ok") || line.ends_with("ok (both dry)"), "{line}");
    }
    assert!(text.contains("Delay: neither has audible echoes"));
    assert!(text.contains("none needed"));
    assert!(text.contains("(0 off by"));
}

#[test]
fn gain() {
    let (_, text) = check(&scale(&SONG.vocal, 3.0));
    assert!(row(&text, "Level vs inst").contains("lower the vocal 3.0 dB"));
    assert!(row(&text, "Esses").ends_with("ok"));
    assert!(row(&text, "Presence").ends_with("ok"));
}

#[test]
fn eq_is_fitted_back() {
    let boosted = eq(
        &SONG.vocal,
        &[Band {
            kind: Kind::Bell,
            freq: 3150.0,
            gain: 6.0,
            bw: 1.0,
        }],
    );
    let (prof, text) = check(&boosted);
    let target: Vec<f64> = SONG.reference.tone.iter().zip(&prof.tone).map(|(a, b)| a - b).collect();
    let mask: Vec<bool> = T.centers.iter().map(|&c| c >= 400.0).collect();
    let (bands, before, after) = fit_eq(&target, &mask, 400.0, WORTH);
    assert!(before > 1.5 && after < 0.5, "{before} -> {after}");
    let main = bands.iter().max_by(|a, b| a.gain.abs().total_cmp(&b.gain.abs())).unwrap();
    assert_eq!(main.kind, Kind::Bell);
    assert!((main.freq / 3150.0).log2().abs() < 0.34);
    assert!((main.gain + 6.0).abs() < 1.5);
    assert!(text.contains("Level vs inst"));
}

fn with_span(x: &Audio, (a, b): (f64, f64), gain_db: Option<f64>) -> Audio {
    let mut out = x.clone();
    let (a, b) = ((a * SR as f64) as usize, (b * SR as f64) as usize);
    let g = gain_db.map_or(0.0, |d| 10f32.powf(d as f32 / 20.0));
    for ch in &mut out.0 {
        ch[a..b].iter_mut().for_each(|v| *v *= g);
    }
    out
}

#[test]
fn phrase_ride() {
    let (_, text) = check(&with_span(&SONG.vocal, SONG.phrases[3], Some(4.0)));
    let rides: Vec<&str> = text.split("Phrase rides").nth(1).unwrap().lines().skip(1).collect();
    assert_eq!(rides.len(), 1, "{rides:?}");
    assert!(rides[0].contains("-4.0 dB"));
}

#[test]
fn missing_phrase_is_skipped_not_ridden() {
    let (_, text) = check(&with_span(&SONG.vocal, SONG.phrases[2], None));
    assert!(text.contains("skipped 1 phrases"));
    assert!(text.contains("(0 off by"));
    assert!(row(&text, "Level vs inst").ends_with("ok"));
    assert!(row(&text, "Phrase-to-phrase").ends_with("ok"));
}

#[test]
fn compression() {
    let s = &*SONG;
    let p99 = percentile(&s.vocal.0[0].iter().map(|&v| f64::from(v) * f64::from(v)).collect::<Vec<_>>(), 99.0);
    let squashed = compress(&s.vocal, db(p99) - 15.0, 6.0);
    let (prof, text) = check(&squashed);
    assert!(prof.micro < s.reference.micro - 1.0);
    assert!(row(&text, "Syllable").contains("more compressed than the original"));
    let (_, text) = check_against(&s.vocal, &measure(&squashed, &s.it));
    assert!(row(&text, "Syllable").contains("compress harder"));
}

#[test]
fn reverb_and_width() {
    let s = &*SONG;
    let wet_ref = measure(&reverb(&s.vocal, 1.5, -10.0, 1, 0.0), &s.it);
    assert!(wet_ref.space.tail_early > -30.0 && wet_ref.width > -25.0);
    let (_, text) = check_against(&s.vocal, &wet_ref);
    assert!(row(&text, "Reverb level").contains("yours is dry: add reverb"));
    assert!(row(&text, "Vocal width").contains("yours is mono"));
    let (_, text) = check_against(&reverb(&s.vocal, 1.5, -20.0, 1, 0.0), &wet_ref);
    assert!(row(&text, "Reverb level").contains("raise reverb sends ~10 dB"));
}

#[test]
fn reverb_decay_and_tone() {
    let s = &*SONG;
    let reference = measure(&reverb(&s.vocal, 1.0, -12.0, 1, -6.0), &s.it);
    assert!((reference.space.tail_rt60 - 1.0).abs() < 0.15, "rt60 {}", reference.space.tail_rt60);
    assert!(reference.space.tail_highs < -3.0);
    let (_, text) = check_against(&reverb(&s.vocal, 2.0, -12.0, 1, 0.0), &reference);
    assert!(row(&text, "Reverb decay").contains("shorten reverb decay to ~1.0 s"));
    assert!(row(&text, "Reverb tone: highs").contains("brighter above 4 kHz"));
    assert!(row(&text, "Reverb tone: lows").ends_with("ok"));
    assert!(text.contains("Delay: neither has audible echoes"));
}

#[test]
fn delay_time_and_feedback() {
    let s = &*SONG;
    let reference = measure(&delay(&s.vocal, 0.45, -12.0, -6.0), &s.it);
    assert!((reference.space.delay - 0.45).abs() < 0.015, "delay {}", reference.space.delay);
    assert!((reference.space.delay_feedback + 6.0).abs() < 2.0);
    let (_, text) = check_against(&s.vocal, &reference);
    assert!(text.contains("yours has none: add a delay send"));
    let (_, text) = check_against(&delay(&s.vocal, 0.6, -12.0, -6.0), &reference);
    assert!(text.contains("set time to 450 ms"));
    let verdict = text.lines().skip_while(|l| !l.starts_with("Delay:")).nth(2).unwrap();
    assert!(!verdict.contains("send") && !verdict.contains("feedback"), "{verdict}");
}

#[test]
fn sung_rhythm_is_not_an_echo() {
    let s = &*SONG;
    for (name, vocal) in [
        ("reverb", reverb(&rhythm(11, 0.5, 0.95), 1.6, -13.0, 15, -4.0)),
        ("short notes", reverb(&rhythm(16, 0.25, 0.5), 2.0, -10.0, 13, -4.0)),
        ("a note too short to be a phrase, in the rest", rhythm(18, 0.4, 0.6)),
    ] {
        let delay = measure(&vocal, &s.it).space.delay;
        assert!(delay.is_nan(), "{name}: heard an echo every {delay} s");
    }
}

#[test]
fn a_delay_on_sung_rhythm_is_still_an_echo() {
    let s = &*SONG;
    let wet = reverb(&rhythm(11, 0.5, 0.95), 1.6, -12.0, 21, -4.0);
    let found = measure(&delay(&wet, 0.4, -16.0, -6.0), &s.it).space.delay;
    assert!((found - 0.4).abs() < 0.015, "delay {found}");
}

/// The rests say nothing here, because there are none. The gaps between the words say what space there is, and that there is none.
#[test]
fn a_song_without_rests_is_heard_between_its_words() {
    let s = &*SONG;
    let sung = close_words(1, 0.03);
    let read = |x: &Audio| {
        let p = measure(x, &s.it);
        assert!(p.rests == 0 && p.space.tail_early.is_nan(), "{} rests", p.rests);
        p.space.whole.expect("what the gaps say")
    };
    let wet = read(&reverb(&sung, 1.2, -10.0, 1, 0.0));
    let near = (wet.rt60 / 1.2 - 1.0).abs() < 0.25 && (wet.send + 10.0).abs() <= 3.0;
    assert!(near && wet.sure && !wet.none && wet.echo.is_none(), "{wet:?}");
    let echoes = read(&delay(&sung, 0.3, -14.0, -8.0));
    let same = |x: &Repeat| (x.time - 0.3).abs() < 0.011 && (x.level + 14.0).abs() < 4.0;
    assert!(echoes.repeats().as_ref().is_some_and(same), "{echoes:?}");
    // Words that end softly, and a breath before each of them. Both are louder than nothing, and neither is a reverb.
    let soft = close_words(1, 0.25);
    let breaths = shift(&scale(&breath(&soft), -8.0), -(SR as isize) / 5, soft.len()).expect("early");
    let dry = read(&mix(&soft, &breaths));
    assert!(dry.sure && dry.none && dry.echo.is_none(), "{dry:?}");
}

fn inverted(x: &Audio) -> Audio {
    Audio(x.0.each_ref().map(|side| side.iter().map(|v| -v).collect()))
}

/// Beside an echo neither the rests nor the gaps say how long a reverb is. At the sides, where the voice and its echo aren't, it is there
/// by itself. An echo that is only at the sides is heard there. A doubled voice is at the sides too, and is neither.
#[test]
fn a_space_is_heard_at_the_sides_of_the_voice() {
    let s = &*SONG;
    let repeats = |x: &Audio, level: f64| mix(&delay(x, 0.3, level, -8.0), &inverted(x));
    let read = |x: &Audio| {
        let p = measure(x, &s.it);
        let whole = p.space.whole.clone().expect("what the whole song says");
        let by = whole.sides.expect("something at the sides");
        (p.repeats().map(|x| x.time), whole, by)
    };
    let (echo, whole, by) = read(&mix(&reverb(&s.vocal, 1.2, -14.0, 1, 0.0), &repeats(&s.vocal, -12.0)));
    let near = (whole.rt60 / 1.2 - 1.0).abs() < 0.25 && (whole.send + 14.0).abs() <= 3.0;
    assert!(
        by.length && by.level && near && echo.is_some_and(|x| (x - 0.3).abs() < 0.01),
        "{echo:?} {whole:?}"
    );
    assert!(by.width.is_some_and(|width| width.abs() < 3.0), "{by:?}");

    let sung = close_words(1, 0.03);
    let echoes = repeats(&sung, -8.0);
    let at_the_sides = Audio([echoes.0[0].clone(), inverted(&echoes).0[1].clone()]);
    let (echo, whole, by) = read(&mix(&sung, &at_the_sides));
    assert!(
        by.echo_alone && !by.length && echo.is_some_and(|x| (x - 0.3).abs() < 0.01),
        "{echo:?} {whole:?}"
    );

    let late = [vec![0.0; SR / 80], sung.0[1][..sung.len() - SR / 80].to_vec()].concat();
    let (echo, whole, by) = read(&Audio([sung.0[0].clone(), late]));
    assert!(by == BySides::default() && echo.is_none(), "{whole:?}");
}

/// Advice has one band of each kind per frequency, and boosts nothing above `top_hz`.
fn assert_usable(bands: &[Band], top_hz: f64) {
    for (i, b) in bands.iter().enumerate() {
        assert!(
            !bands[..i].iter().any(|a| a.kind == b.kind && a.freq == b.freq),
            "stacked: {bands:?}"
        );
        assert!(b.gain <= 0.0 || b.freq <= top_hz, "boost where there is nothing: {bands:?}");
    }
}

#[test]
fn eq_leaves_out_bands_either_voice_lacks() {
    let s = &*SONG;
    let full = measure(&airy(&s.vocal, &s.phrases), &s.it);
    for cut in [8000.0, 11000.0, 14000.0] {
        let dull = track(&lowpass(&s.vocal, cut), true);
        let dull = profile(&dull, &s.it, -120.0, None, Some(&full)).unwrap();
        for (orig, yours) in [(&full, &dull), (&dull, &full)] {
            let fit = analyse(orig, yours, None, 0, 0.0, 1.0).tone.fit.unwrap();
            assert!(
                fit.top_hz < cut * 2f64.powf(1.0 / 6.0),
                "fitted up to {} with nothing above {cut}",
                fit.top_hz
            );
            assert_usable(&fit.bands, fit.top_hz);
        }
    }
}

/// The voice of the song with this much more at each frequency, in dB.
fn toned(by: impl Fn(f64) -> f64) -> Profile {
    let mut p = SONG.reference.clone();
    p.lines.clear();
    p.tone.iter_mut().zip(T.centers).for_each(|(x, hz)| *x += by(hz));
    p
}

/// Octaves over `from`, and nothing below it.
fn over(from: f64) -> impl Fn(f64) -> f64 {
    move |hz| (hz / from).log2().max(0.0)
}

/// What the EQ says and leaves, on takes whose tone is known.
#[test]
fn what_is_said_of_a_tone_fits_where_it_is_off() {
    let original = toned(|_| 0.0);
    let said = |u: &Profile| analyse(&original, u, None, 0, 0.0, 1.0);
    let says = |u: &Profile| said(u).tone.fit.expect("a tone").says.unwrap_or_default();

    // Sung high, so only two bands under 900 Hz are compared. They stand out the most, and nothing is wrong with them.
    let high = |mut u: Profile| {
        u.f0[1] = 370.0;
        u
    };
    let muffled = high(toned(|hz| -7.0 * over(2000.0)(hz) + if hz < 900.0 { 1.5 } else { 0.0 }));
    assert!(says(&muffled).contains("under the original from 4 kHz"), "{}", says(&muffled));
    let boomy = says(&high(toned(|hz| if hz < 900.0 { 9.0 } else { 0.0 })));
    assert!(boomy.contains("over the original below 900 Hz"), "{boomy}");

    // However large a gap is, its bands together go for 12 dB of it up and 12 down. Where they overlap they do a little more.
    let gone = said(&toned(|hz| if hz > 4500.0 { -40.0 } else { 0.0 }))
        .tone
        .fit
        .expect("a tone")
        .bands;
    let all = does(&gone);
    let most = all.iter().copied().fold(f64::MIN, f64::max) - all.iter().copied().fold(f64::MAX, f64::min);
    assert!(most > 4.0 && most < SHARE * 24.0 + 1.5, "{most} dB from {gone:?}");

    // Words that are buried and esses that hiss are asked for where the tone is the original's.
    let mut u = original.clone();
    (u.presence_p10, u.sib_peak) = (u.presence_p10 - 6.0, u.sib_peak + 6.0);
    let off = said(&u)
        .dynamics
        .iter()
        .filter(|r| r.status == Status::Fix)
        .map(|r| r.key)
        .collect::<Vec<_>>();
    assert_eq!(off, ["presence_p10", "sib_peak"]);
}

/// A render is known by its tone. So is a render of a take that needed no EQ, or the compressor's part of the tone would be asked
/// back. A take that is only brighter than the last one is not a render.
#[test]
fn a_brighter_take_is_not_taken_for_a_render() {
    let original = toned(|_| 0.0);
    // Two singers differ here and there, and nothing that a wide band could mend.
    let singer = |hz: f64| if (hz.log2() * 3.0).round() as i64 % 2 == 0 { 1.5 } else { -1.5 };
    let take = |by: &dyn Fn(f64) -> f64| toned(|hz| singer(hz) + by(hz));
    let plus = |p: &Profile, by: &[f64]| p.tone.iter().zip(by).map(|(a, b)| a + b).collect::<Vec<_>>();
    let asks = |u: &Profile, has: Option<&[Band]>| analyse_with(&original, u, has, None, 0, 0.0, 1.0).tone.fit.expect("a tone").bands;
    let with = |tone: Vec<f64>| Profile { tone, ..original.clone() };

    let dull = take(&|hz| -2.0 * over(3000.0)(hz));
    let eq = asks(&dull, None);
    assert!(!eq.is_empty());
    let rendered = plus(&dull, &does(&eq));
    let mixed = Mixed {
        has: None,
        asks: eq.clone(),
        tone: rendered.clone(),
        plain: dull.tone.clone(),
        song: rendered.clone(),
    };
    assert_eq!(known(&original, &with(rendered), [(&dull, &mixed)]), Some(eq));
    assert_eq!(known(&original, &take(&|_| 0.0), [(&dull, &mixed)]), None, "a better microphone");

    let fine = take(&|_| 0.0);
    assert_eq!(asks(&fine, None), []);
    let squashed: Vec<f64> = T.centers.map(|hz| if (900.0..2600.0).contains(&hz) { -5.0 } else { 0.0 }).to_vec();
    let render = with(plus(&fine, &squashed));
    let none = Mixed {
        has: None,
        asks: Vec::new(),
        tone: render.tone.clone(),
        plain: render.tone.clone(),
        song: render.tone.clone(),
    };
    let has = known(&original, &render, [(&fine, &none)]);
    assert_eq!((has.as_deref(), known(&original, &fine, [(&fine, &none)])), (Some(&[][..]), None));
    assert!(!asks(&render, None).is_empty() && asks(&render, has.as_deref()).is_empty());
}

#[test]
fn eq_never_stacks_one_band_on_another() {
    let target: Vec<f64> = T.centers.iter().map(|&c| if c > 15000.0 { 60.0 } else { 0.0 }).collect();
    let mask: Vec<bool> = T.centers.iter().map(|&c| c >= 400.0).collect();
    let (bands, ..) = fit_eq(&target, &mask, 400.0, WORTH);
    assert!(!bands.is_empty());
    assert_usable(&bands, f64::INFINITY);
}

#[test]
fn eq_puts_no_shelf_past_the_last_band_it_compares() {
    let target = band_response(Kind::HighShelf, 10000.0, 6.0, 1.0);
    let mask: Vec<bool> = T.centers.iter().map(|&c| (400.0..8500.0).contains(&c)).collect();
    let (bands, ..) = fit_eq(&target, &mask, 400.0, WORTH);
    assert!(!bands.is_empty());
    assert!(bands.iter().all(|b| b.freq <= 8000.0), "{bands:?}");
}

#[test]
fn bleedy_reference_withholds_decay_tone_and_delay() {
    let s = &*SONG;
    let mut reference = measure(&reverb(&s.vocal, 1.0, -12.0, 1, 0.0), &s.it);
    // The rests by themselves: the gaps between the words would say how long it is.
    reference.space.whole = None;
    reference.space.tail_floor = reference.space.tail_early - 10.0;
    let (_, text) = check_against(&reverb(&s.vocal, 2.0, -12.0, 1, 0.0), &reference);
    assert!(row(&text, "Reverb decay").contains("too bleedy"));
    assert!(row(&text, "Reverb tone: highs").contains("too bleedy"));
    assert!(!row(&text, "Reverb level").contains("too bleedy"));
    assert!(text.contains("set the delay by ear"));
    // With a little more room the tone can be read, and that there is no delay, but not the decay or the width.
    reference.space.tail_floor = reference.space.tail_early - 14.0;
    let (_, text) = check_against(&reverb(&s.vocal, 2.0, -12.0, 1, 0.0), &reference);
    assert!(row(&text, "Reverb decay").contains("too bleedy"));
    assert!(row(&text, "Reverb tail width").contains("too bleedy"));
    assert!(!row(&text, "Reverb tone: highs").contains("too bleedy"));
    assert!(text.contains("neither has audible echoes"));
    // With more still, a wide reverb can be read, and a narrow one not: the music left over is wide, and covers its sides.
    reference.space.tail_floor = reference.space.tail_early - 17.0;
    for (width, hidden) in [(-1.0, false), (-12.0, true)] {
        reference.space.tail_width = width;
        let (_, text) = check_against(&reverb(&s.vocal, 2.0, -12.0, 1, 0.0), &reference);
        assert!(!row(&text, "Reverb decay").contains("too bleedy"));
        assert_eq!(row(&text, "Reverb tail width").contains("too bleedy"), hidden, "{width} dB");
    }
    // Clear of the music as a whole, but not in the lows.
    reference.space.tail_floor = reference.space.tail_early - 20.0;
    reference.space.tail_lows = f64::NAN;
    reference.bleed = -50.0;
    let (_, text) = check_against(&reverb(&s.vocal, 2.0, -12.0, 1, 0.0), &reference);
    assert!(row(&text, "Reverb tone: lows").contains("too bleedy"));
    assert!(!row(&text, "Reverb tone: highs").contains("too bleedy"));
}

#[test]
fn a_delay_is_only_judged_where_the_rests_show_one() {
    let s = &*SONG;
    let said = |r: &Profile, u: &Profile| analyse(r, u, None, 0, 0.0, 1.0).delay;
    // The music covers every rest of an original with a delay, and there is none in a clean one without.
    let covered = mix(&delay(&s.vocal, 0.38, -12.0, -6.0), &scale(&s.inst, -6.0));
    let covered = profile(&track(&covered, true), &s.it, -6.0, None, None).expect("profile");
    assert!(
        covered.space.tail_early.is_nan() && covered.space.delay.is_nan(),
        "{:?}",
        covered.space
    );
    assert_eq!(said(&covered, &s.reference).status, Status::Unknown);
    assert_eq!(said(&s.reference, &s.reference).status, Status::Ok);
    // Two rests are too few to say that there is none.
    let short = Profile {
        rests: 2,
        ..s.reference.clone()
    };
    assert_eq!(said(&short, &s.reference).status, Status::Unknown);
    // Rests that are mostly music: a real echo falls in them, and the music doesn't.
    let with = |ms: f64, level: f64, feedback: f64| {
        let mut p = s.reference.clone();
        (p.space.delay, p.space.delay_level, p.space.delay_feedback) = (ms / 1000.0, level, feedback);
        (p.space.tail_early, p.space.tail_floor, p.bleed) = (-8.0, -10.0, -12.0);
        p
    };
    let orig = with(380.0, -10.0, -12.0);
    assert_eq!(said(&orig, &s.reference).status, Status::Fix);
    for feedback in [-3.0, f64::NAN] {
        let mut flat = with(380.0, -10.0, feedback);
        assert_eq!(said(&flat, &s.reference).status, Status::Unknown, "{feedback} dB a repeat");
        // The singer's own track has no music in it.
        flat.bleed = -120.0;
        assert_eq!(said(&flat, &s.reference).status, Status::Fix, "{feedback} dB a repeat");
    }
    // What doesn't fall at all is music, however much room there seems to be. What falls slowly may be an echo then.
    for (feedback, status) in [(-0.5, Status::Unknown), (-3.0, Status::Fix)] {
        let mut roomy = with(240.0, -12.0, feedback);
        roomy.space.tail_floor = -30.0;
        assert_eq!(said(&roomy, &s.reference).status, status, "{feedback} dB a repeat");
    }
    // What is furthest over its own limit is what is off.
    for (yours, off) in [
        (with(370.0, -22.0, -12.0), Some("level")),
        (with(380.0, -10.0, -3.0), Some("feedback")),
        (with(480.0, -15.0, -12.0), Some("time")),
        (with(385.0, -11.0, -11.0), None),
    ] {
        assert_eq!(said(&orig, &yours).off, off);
    }
}

#[test]
fn section_ride() {
    let s = &*SONG;
    let mut reference = s.reference.clone();
    reference.sections = parse("0:00 Verse, 0:30 Chorus", &s.it).unwrap();
    let mut louder = scale(&s.vocal, 2.0);
    let g = 10f32.powf(3.0 / 20.0);
    for ch in &mut louder.0 {
        ch[30 * SR..].iter_mut().for_each(|v| *v *= g);
    }
    let (_, text) = check_against(&louder, &reference);
    let chorus = row(&text, "Chorus");
    assert!(chorus.contains("lower this section 3.0 dB"), "{chorus}");
    assert!(row(&text, "Verse").ends_with("ok"));
}

#[test]
fn timeline_has_a_marker_per_phrase_per_series() {
    let s = &*SONG;
    let prof = profile(&track(&s.vocal, true), &s.it, -120.0, None, Some(&s.reference)).unwrap();
    let page = timeline("test", &analyse(&s.reference, &prof, None, 0, 0.0, 1.0));
    assert_eq!(page.matches("<circle").count(), 2 * s.reference.phrases.len());
    assert_eq!(page.matches("data-tip=").count(), s.reference.phrases.len());
}

#[test]
fn detects_repeated_structure() {
    let mut rng = Rng::new(3);
    let plan = [
        ("A", 12.0, 0.5, 0.05),
        ("B", 12.0, 0.2, 0.12),
        ("A", 12.0, 0.5, 0.05),
        ("B", 12.0, 0.2, 0.12),
        ("C", 10.0, 0.8, 0.08),
        ("B", 12.0, 0.2, 0.12),
    ];
    let blocks: Vec<Audio> = plan
        .iter()
        .map(|&(_, secs, tilt, gain)| shaped_noise(&mut rng, secs, tilt, gain))
        .collect();
    let song = Audio(std::array::from_fn(|c| {
        blocks.iter().flat_map(|b| b.0[c].iter().copied()).collect()
    }));
    let found = detect(&track(&song, false), &[]);
    assert_eq!(
        found.iter().map(|s| s.2.as_str()).collect::<Vec<_>>(),
        plan.iter().map(|p| p.0).collect::<Vec<_>>()
    );
    let mut start = 0.0;
    for (s, p) in found.iter().zip(&plan) {
        assert!((s.0 - start).abs() < 1.0, "{} vs {start}", s.0);
        start += p.1;
    }
}

#[test]
fn adjacent_same_sections_merge() {
    let names: Vec<String> = ["A", "B", "B", "C", "A"].map(String::from).to_vec();
    let merged = merge(&[0.0, 10.0, 20.0, 30.0, 30.5, 40.0], &names);
    assert_eq!(
        merged,
        vec![
            (0.0, 10.0, "A".to_string()),
            (10.0, 30.0, "B".to_string()),
            (30.5, 40.0, "A".to_string())
        ]
    );
}

#[test]
fn parse_markers() {
    let found = parse("0:00 Intro, 0:14 Verse 1, 0:31.5 Chorus", &SONG.it).unwrap();
    assert_eq!(
        found.iter().map(|s| (s.0, s.2.as_str())).collect::<Vec<_>>(),
        vec![(0.0, "Intro"), (14.0, "Verse 1"), (31.5, "Chorus")]
    );
    assert_eq!(found[1].1, 31.5);
    assert!(parse("0:00 Intro, 9:00 Outro", &SONG.it).is_err());
    assert!(parse("0:00 Intro, banana", &SONG.it).is_err());
}

/// A song whose verses are dull and nearly dry, and whose choruses are bright, squashed and wet. Yours has 5 dB less treble
/// and less reverb all through, so meek has to say the same about it whichever parts are sung, on the page too.
#[test]
fn an_unfinished_take_gets_the_advice_of_the_finished_one() {
    let (inst, tone, lines) = synth_song(36.0, 7);
    let it = track(&inst, false);
    let dry = mix(&tone, &breath(&tone));
    let bright = |x: &Audio, gain: f64| {
        let shelf = Band {
            kind: Kind::HighShelf,
            freq: 5000.0,
            gain,
            bw: 1.0,
        };
        eq(x, &[shelf])
    };
    // Verse, chorus, verse, chorus.
    let part = |at: f64| {
        lines
            .iter()
            .position(|l| (l.0 - 0.05..l.1 + 0.05).contains(&at))
            .map(|n| n * 4 / lines.len())
    };
    let sing = |loud: [f64; 4], less: f64| {
        let only = |chorus: usize| {
            let sung = |s: usize| part(s as f64 / SR as f64).filter(|p| p % 2 == chorus);
            ridden(&dry, |s| sung(s).map_or(0.0, |p| loud[p]))
        };
        let verse = reverb(&bright(&only(0), -6.0 - less), 0.8, -18.0 - less, 1, -4.0);
        let chorus = bright(&compress(&only(1), -32.0, 6.0), 6.0 - less);
        mix(&verse, &reverb(&chorus, 1.8, -8.0 - less, 2, 0.0))
    };
    let stem = track(&sing([1.0; 4], 0.0), true);
    let original = profile(&stem, &it, -120.0, None, None).expect("the original");
    let saved = serde_json::to_string(&original).expect("saved");
    let original: Profile = serde_json::from_str(&saved).expect("opened");
    let said = |loud: [f64; 4]| {
        let vocal = sing(loud, 5.0);
        let yours = track(&vocal, true);
        let read = profile(&yours, &it, -120.0, None, Some(&original)).expect("yours");
        let checked = Checked {
            bleed: -120.0,
            bleed_bands: read.bleed_bands.clone(),
            lag_ms: 0.0,
            corr: 1.0,
        };
        let rig = Rig::new(&vocal, yours, it.clone(), stem.k.clone(), original.clone(), checked);
        let there = Rig::from_bytes(&rig.to_bytes().expect("bytes")).expect("rig");
        let page = there.report(&Settings::default()).expect("the page");
        // An older meek kept no lines to leave out, and the report says so.
        let old = Profile {
            lines: Vec::new(),
            ..original.clone()
        };
        let aged = analyse(&old, &read, None, 0, 0.0, 1.0);
        assert_eq!(aged.stale, !aged.missing.is_empty());
        (analyse(&original, &read, None, 0, 0.0, 1.0), page)
    };
    // `off` is how far apart two readings may be, as a share of what passes for the same.
    let same = |a: &Report, b: &Report, off: f64, what: &str| {
        let rows = |r: &Report| r.dynamics.iter().chain(&r.space).cloned().collect::<Vec<_>>();
        for (x, y) in rows(a).iter().zip(&rows(b)) {
            let near = x.status == y.status && (x.diff - y.diff).abs() < off * x.tol;
            assert!(
                near,
                "{what}, {}: {:.2}, {}, and {:.2}, {}",
                x.key, x.diff, x.advice, y.diff, y.advice
            );
        }
        let bands = |r: &Report| r.tone.fit.as_ref().expect("a tone").bands.clone();
        // A shelf from 5 kHz and a wide bell at 16 kHz are nearly the same once they are this small, so it goes by what they do.
        let near = does(&bands(a)).iter().zip(does(&bands(b))).all(|(x, y)| (x - y).abs() < 1.0);
        assert!(
            near && bands(a).is_empty() == bands(b).is_empty(),
            "{what}: {:?} and {:?}",
            bands(a),
            bands(b)
        );
        assert_eq!(a.delay.status, b.delay.status, "{what}: {} and {}", a.delay.advice, b.delay.advice);
        assert!(!b.stale, "{what}");
    };
    std::thread::scope(|scope| {
        let finished = scope.spawn(|| said([1.0; 4]));
        let cases = [
            ("only the first verse", [1.0, 0.0, 0.0, 0.0]),
            ("no second verse", [1.0, 1.0, 0.0, 1.0]),
            ("no last chorus", [1.0, 1.0, 1.0, 0.0]),
            // It counts as sung, and is still left out.
            ("a first verse 25 dB too quiet", [0.056, 1.0, 1.0, 1.0]),
        ];
        let some = cases.map(|(what, loud)| (what, scope.spawn(move || said(loud))));
        let (all, _) = finished.join().expect("finished");
        for (what, take) in some {
            let (check, page) = take.join().expect("unfinished");
            assert!(!check.missing.is_empty(), "{what}");
            same(&all, &check, 0.5, what);
            same(&check, &page, 0.02, what);
        }
    });
}

/// Every unit is set once for the whole song. So what only the verse or only the chorus has is said by name, in the check and
/// on the page. What is off all through is the song's, one odd line is no part, and a part that isn't sung is off in nothing.
#[test]
fn what_is_off_in_one_part_is_said_by_its_name() {
    let (inst, tone, lines) = synth_song(48.0, 7);
    let it = track(&inst, false);
    let dry = mix(&tone, &breath(&tone));
    let shelf = |x: &Audio, gain: f64| {
        let band = Band {
            kind: Kind::HighShelf,
            freq: 5000.0,
            gain,
            bw: 1.0,
        };
        eq(x, &[band])
    };
    // The verse is the first half. `verse` and `chorus` are how each is mixed.
    let half = lines[lines.len() / 2].0 - 0.5;
    let sing = |which: &dyn Fn(f64) -> bool| ridden(&dry, |s| if which(s as f64 / SR as f64) { 1.0 } else { 0.0 });
    let room = |x: &Audio, send: f64| reverb(x, 1.4, send, 1, -4.0);
    let song = |verse: &dyn Fn(&Audio) -> Audio, chorus: &dyn Fn(&Audio) -> Audio| {
        mix(&verse(&sing(&|t| t < half)), &chorus(&sing(&|t| t >= half)))
    };
    let plain = |x: &Audio| room(x, -11.0);
    let phone = |x: &Audio| room(&lowpass(x, 3000.0), -11.0);
    let doubled = |x: &Audio, by: f64| {
        let late = |ms: usize| [vec![0.0; ms * SR / 1000], x.0[0][..x.len() - ms * SR / 1000].to_vec()].concat();
        mix(&room(x, -11.0), &scale(&Audio([late(18), late(29)]), by))
    };
    let first = |t: f64| t < lines[0].1 + 0.3;
    let odd_line = mix(&doubled(&sing(&first), 0.0), &plain(&sing(&|t| !first(t))));
    let phoned = song(&phone, &plain);
    let all = plain(&dry);
    let begun = plain(&sing(&|t| t >= half));
    let dull = plain(&shelf(&dry, -6.0));
    // Five parts, two lines each, and the third is hardly dull at all.
    let third = |t: f64| (lines[4].0 - 0.5..lines[6].0 - 0.5).contains(&t);
    let duller = |x: f64, which: &dyn Fn(f64) -> bool| plain(&shelf(&sing(which), x));
    let mostly = mix(&duller(-4.0, &|t| !third(t)), &duller(-1.5, &third));
    // The same with the reverb: too soft by 11 dB, and by 4 in the third.
    let drier = mix(&room(&sing(&|t| !third(t)), -22.0), &room(&sing(&third), -15.0));
    // Quieter than this it wouldn't count as sung where it should be.
    let [soft, faint] = [-12.0, -25.0].map(|by| song(&|x| plain(&scale(x, by)), &plain));
    let two = format!("0:00 Verse, 0:{half:.1} Chorus");
    // The same two choruses with a name each, and two lines between them.
    let at = |line: usize| lines[line].0 - 0.5;
    let four = format!("0:00 Verse, 0:{:.1} Chorus 1, 0:{:.1} Verse, 0:{:.1} Chorus 2", at(3), at(6), at(8));
    let five = format!("0:00 A, 0:{:.1} B, 0:{:.1} C, 0:{:.1} D, 0:{:.1} E", at(2), at(4), at(6), at(8));
    let chorus = |t: f64| (at(3)..at(6)).contains(&t) || t >= at(8);
    let doubles = mix(&doubled(&sing(&chorus), -5.0), &plain(&sing(&|t| !chorus(t))));
    let said = &|original: &Audio, yours: &Audio, parts: &str| {
        let stem = track(original, true);
        let mut r = profile(&stem, &it, -120.0, None, None).expect("the original");
        r.sections = parse(parts, &it).expect("parts");
        let v = track(yours, true);
        let u = profile(&v, &it, -120.0, None, Some(&r)).expect("yours");
        let names = |x: &Report| x.odd.iter().map(|x| format!("{} {}", x.part, x.key)).collect::<Vec<_>>();
        let check = analyse(&r, &u, None, 0, 0.0, 1.0);
        let checked = Checked {
            bleed: -120.0,
            bleed_bands: u.bleed_bands,
            lag_ms: 0.0,
            corr: 1.0,
        };
        let rig = Rig::new(yours, v, it.clone(), stem.k, r, checked).to_bytes().expect("bytes");
        let page = Rig::from_bytes(&rig).expect("rig").report(&Settings::default()).expect("the page");
        assert_eq!(names(&check), names(&page));
        assert_eq!(names(&check).is_empty(), !render("", &check).contains("in only one part"));
        names(&check)
    };
    let wet = song(&|x| room(x, -24.0), &|x| room(x, -7.0));
    let cases: [(&str, &str, &Audio, &Audio, &[&str]); 11] = [
        ("a phone voice in the verse", &two, &phoned, &all, &["Verse tone"]),
        (
            "a doubled chorus",
            &two,
            &song(&plain, &|x| doubled(x, -5.0)),
            &all,
            &["Chorus width"],
        ),
        ("a wet chorus", &two, &wet, &all, &["Verse width", "Verse tail_early"]),
        ("a phone voice in a verse you haven't sung", &two, &phoned, &begun, &[]),
        ("one doubled line", &two, &odd_line, &all, &[]),
        ("less treble all through", &two, &all, &dull, &[]),
        ("less treble, but hardly in one part", &five, &all, &mostly, &[]),
        ("less reverb, but hardly in one part", &five, &all, &drier, &[]),
        ("two doubled choruses", &four, &doubles, &all, &["Chorus 2 width", "Chorus 1 width"]),
        ("a verse 12 dB too quiet", &two, &all, &soft, &[]),
        ("a verse 25 dB too quiet", &two, &all, &faint, &[]),
    ];
    std::thread::scope(|scope| {
        let found = cases.map(|(what, parts, original, yours, odd)| (what, odd, scope.spawn(move || said(original, yours, parts))));
        for (what, odd, found) in found {
            assert_eq!(found.join().expect("a report"), odd, "{what}");
        }
    });
}

/// A phone voice has its lows and highs cut off, and no shelf makes one. But a cut that nobody made is worse than none, and
/// much else has no highs: a dull mix, a file or a microphone that ends at 9 kHz, music that hides them, and a sung line
/// beside a whispered one.
#[test]
fn a_cut_is_only_asked_for_where_the_original_has_one() {
    let (inst, sung_tone, lines) = synth_song(40.0, 7);
    let it = track(&inst, false);
    let voice = mix(&sung_tone, &breath(&sung_tone));
    let band = |kind: Kind, freq: f64, gain: f64| Band { kind, freq, gain, bw: 1.0 };
    let cuts = [(Kind::LowCut, 450.0), (Kind::HighCut, 2800.0)].map(|(kind, freq)| band(kind, freq, 0.0));
    let phone = |x: &Audio| eq(&eq(x, &cuts), &cuts);
    let half = lines[lines.len() / 2].0 - 0.5;
    let during = |x: &Audio, first: bool| ridden(x, |s| if (s as f64 / SR as f64 <= half) == first { 1.0 } else { 0.0 });
    let said = |original: &Audio, yours: &Audio, left: f64| {
        let mut r = profile(&track(original, true), &it, left, Some(vec![left; 24]), None).expect("the original");
        r.sections = parse(&format!("0:00 Verse, 0:{half:.1} Chorus"), &it).expect("parts");
        let u = profile(&track(yours, true), &it, -120.0, None, Some(&r)).expect("yours");
        analyse(&r, &u, None, 0, 0.0, 1.0)
    };
    let tone = |r: &Report| r.tone.fit.clone().expect("a tone");
    let cut = |fit: &Fit| fit.bands.iter().filter(|b| b.kind.cuts()).map(|b| b.kind).collect::<Vec<_>>();

    let phoned = phone(&voice);
    let report = said(&phoned, &voice, -120.0);
    let before = tone(&report);
    assert_eq!(cut(&before), [Kind::HighCut, Kind::LowCut], "{:?}", before.bands);
    let text = render("phone", &report);
    assert!(!text.contains("high-pass around"), "a second low cut, far under the first:\n{text}");
    let after = tone(&said(&phoned, &eq(&voice, &before.bands), -120.0));
    assert!(cut(&after).is_empty(), "asked for twice: {:?}", after.bands);
    // The cuts come whole. Of what they leave between them meek mends only a share, as anywhere: that could be the singer.
    assert!(
        after.before < before.before / 2.0,
        "{} dB before, {} after",
        before.before,
        after.before
    );
    let loud_phone = scale(&phone(&during(&voice, true)), 8.0);
    let verse = said(&mix(&loud_phone, &during(&voice, false)), &voice, -120.0);
    // The voice is the same all through, so the song's EQ has nothing to do with the phone, however loud that is.
    assert!(tone(&verse).bands.is_empty(), "{:?}", tone(&verse).bands);
    let named = verse.odd.first().expect("the verse is off");
    assert_eq!(named.part, "Verse");
    assert!(
        cut(named.fit.as_ref().expect("its tone")).contains(&Kind::HighCut),
        "{}",
        named.advice
    );
    // A telephone ends in a wall, which takes a second cut. The one in the chorus is thin and the one in the verse isn't, but
    // both are telephones, so neither part is odd.
    let thin = [band(Kind::LowCut, 900.0, 0.0), band(Kind::LowCut, 900.0, 0.0)];
    let telephones = mix(
        &lowpass(&during(&voice, true), 3400.0),
        &lowpass(&eq(&during(&voice, false), &thin), 4000.0),
    );
    let both = said(&telephones, &voice, -120.0);
    assert_eq!(cut(&tone(&both)), [Kind::HighCut, Kind::HighCut], "{:?}", tone(&both).bands);
    let odd: Vec<_> = both.odd.iter().map(|x| (&x.part, x.key)).collect();
    assert!(odd.is_empty(), "a telephone in each part: {odd:?}");

    let dull = eq(
        &voice,
        &[band(Kind::HighShelf, 3000.0, -12.0), band(Kind::HighShelf, 5000.0, -10.0)],
    );
    let whisper = scale(&breath(&sung_tone), 6.0);
    for (what, original, yours, left) in [
        ("a dull mix", &dull, &voice, -120.0),
        ("a file that ends at 9 kHz", &lowpass(&voice, 9000.0), &voice, -120.0),
        ("music over the highs", &mix(&phoned, &scale(&inst, -30.0)), &voice, -30.0),
        ("a whisper of yours", &voice, &whisper, -120.0),
        (
            "a whispered verse",
            &mix(&during(&whisper, true), &during(&voice, false)),
            &voice,
            -120.0,
        ),
    ] {
        let r = said(original, yours, left);
        let parts = r.odd.iter().filter_map(|x| x.fit.as_ref()).flat_map(cut).count();
        assert!(cut(&tone(&r)).is_empty() && parts == 0, "{what}: {:?}", tone(&r).bands);
    }
}
