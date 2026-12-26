//! From a vocal and its settings to a finished song.
mod common;

use common::*;
use meek_core::align::separate;
use meek_core::chain::{Chain, Does, Fader};
use meek_core::compare::{Band, Kind, Status, analyse};
use meek_core::dsp::{Audio, SR};
use meek_core::features::{profile, track};
use meek_core::last::{finish, loudness, sits};
use meek_core::mixer::{Checked, Comp, Repeats, Rig, Room, Settings, impulse};
use meek_core::sound::{Voice, sound};
use meek_core::stats::db;
use meek_core::take::{centred, clipped, hush};

const MS: usize = SR / 1000;

fn rms(x: &Audio, from: f64, to: f64) -> f64 {
    let range = (from * SR as f64) as usize..(to * SR as f64) as usize;
    let power: f64 =
        x.0.iter()
            .flat_map(|side| &side[range.clone()])
            .map(|&v| f64::from(v) * f64::from(v))
            .sum();
    db(power / (2 * range.len()) as f64)
}

/// Every reading of the sound itself is what `play` said it would be, with every kind of block at work.
#[test]
fn a_vocal_sounds_as_its_settings_read() {
    let (inst, tone, _) = synth_song(40.0, 7);
    let dry = mix(&tone, &breath(&tone));
    let it = track(&inst, false);
    let original = track(&reverb(&dry, 1.4, -12.0, 1, -4.0), true);
    let reference = profile(&original, &it, -120.0, None, None).expect("reference");
    let checked = Checked {
        bleed: -120.0,
        bleed_bands: vec![-120.0; 24],
        lag_ms: 0.0,
        corr: 1.0,
    };
    let rig = Rig::new(&dry, track(&dry, true), it.clone(), original.k, reference.clone(), checked);
    let band = |kind, freq, gain| Band { kind, freq, gain, bw: 1.0 };
    let chain = Chain::from(&Settings {
        eq: vec![
            band(Kind::LowCut, 150.0, 0.0),
            band(Kind::Bell, 700.0, -4.0),
            band(Kind::HighShelf, 5000.0, 5.0),
        ],
        comp: Some(Comp {
            threshold: -28.0,
            ratio: 3.0,
        }),
        room: Some(Room {
            decay: 1.4,
            send: -10.0,
            ..Room::default()
        }),
        delay: Some(Repeats {
            ms: 380.0,
            level: -14.0,
            feedback: -8.0,
        }),
        level: 5.0,
        moves: vec![[10.0, 20.0, 3.0]],
    });
    let gain = rig.play(&chain).gain;
    let voice = Voice {
        vocal: &dry,
        chain: &chain,
        gain: &gain,
    };
    let mut heard = sound(&[voice], dry.len());
    heard.0.iter_mut().for_each(|side| side.truncate(dry.len()));
    let yours = profile(&track(&heard, true), &it, -120.0, None, Some(&reference)).expect("yours");
    let (real, said) = (analyse(&reference, &yours, None, 0, 0.0, 1.0), rig.report(&chain).expect("report"));
    let rows = |r: &meek_core::compare::Report| r.dynamics.iter().chain(&r.space).cloned().collect::<Vec<_>>();
    for (a, b) in rows(&said).iter().zip(&rows(&real)) {
        let unknown = [a, b].map(|row| row.status == Status::Unknown);
        assert!(
            unknown == [true; 2] || (a.yours - b.yours).abs() < 0.8,
            "{}: said {}, is {}",
            a.key,
            a.yours,
            b.yours
        );
    }
}

/// A click shows where everything comes out, and how loud.
#[test]
fn every_sound_is_where_and_as_loud_as_the_settings_say() {
    let mut click = Audio::zeros(2000);
    click.0[0][1000] = 0.5;
    let room = Room {
        decay: 0.3,
        send: -6.0,
        ..Room::default()
    };
    let echo = Repeats {
        ms: 10.0,
        level: -6.0,
        feedback: -20.0,
    };
    let fader = Does::Fader(Fader {
        level: 20.0 * 2f64.log10(),
        moves: Vec::new(),
    });
    let with = |sends: &[Does]| {
        let mut chain = Chain::usual();
        chain.fader.does = fader.clone();
        for (block, does) in chain.sends.iter_mut().zip(sends) {
            block.does = does.clone();
        }
        chain
    };
    let near = |a: f32, b: f64| assert!((f64::from(a) - b).abs() < 1e-5, "{a} instead of {b}");
    let half = 10f64.powf(-6.0 / 20.0);

    let echoing = with(&[Does::Echo(echo)]);
    let gain = vec![1.0; 41];
    let voice = |chain| Voice {
        vocal: &click,
        chain,
        gain: &gain,
    };
    let one = sound(&[voice(&echoing)], 1200);
    [(1000, 1.0), (1480, half), (1960, half / 10.0), (1481, 0.0)].map(|(at, level)| near(one.0[0][at], level));
    assert!(one.0[1].iter().all(|&x| x == 0.0), "an echo stays on its side");
    assert_eq!(one.len(), 1000 + 3 * 480 + 1, "it ends where the last repeat is 60 dB down");

    let roomy = with(&[
        Does::Verb(room.clone()),
        Does::Verb(Room {
            decay: 0.4,
            ..room.clone()
        }),
    ]);
    let both = sound(&[voice(&roomy)], 1200);
    let [first, second] = [impulse(&room), impulse(&Room { decay: 0.4, ..room })];
    // It ends where the reverb is 60 dB down, which is well before this one is over.
    assert!(
        (7000..14_400).contains(&(both.len() - 1000)),
        "{} samples of reverb",
        both.len() - 1000
    );
    for i in (960..both.len() - 1000).step_by(97) {
        let [l, r] = [first[0][i] - second[1][i], first[1][i] + second[0][i]].map(f64::from);
        near(both.0[0][1000 + i], l * half / 2.0);
        near(both.0[1][1000 + i], r * half / 2.0);
    }

    let two = sound(&[voice(&echoing), voice(&roomy)], 1200);
    for i in (0..two.len()).step_by(53) {
        let at = |x: &Audio| f64::from(x.0[0].get(i).copied().unwrap_or(0.0));
        near(two.0[0][i], at(&one) + at(&both));
    }

    let steady = Audio([vec![1.0; 2 * MS], vec![1.0; 2 * MS]]);
    let rest = Chain::usual();
    let falling = Voice {
        vocal: &steady,
        chain: &rest,
        gain: &[1.0, 0.0],
    };
    near(sound(&[falling], 0).0[0][MS / 2], 0.5);
}

/// The highest of a sound between its samples, worked out eight times as finely.
fn true_peak(x: &Audio) -> f64 {
    let highest = |side: &Vec<f32>| {
        let n = side.len();
        let mut planner = realfft::RealFftPlanner::<f64>::new();
        let mut buf: Vec<f64> = side.iter().map(|&v| f64::from(v)).collect();
        let forward = planner.plan_fft_forward(n);
        let mut spectrum = forward.make_output_vec();
        forward.process(&mut buf, &mut spectrum).expect("fft");
        let back = planner.plan_fft_inverse(8 * n);
        let mut finer = back.make_input_vec();
        finer[..spectrum.len()].copy_from_slice(&spectrum);
        finer[0].im = 0.0;
        let mut out = back.make_output_vec();
        back.process(&mut finer, &mut out).expect("ifft");
        out.iter().fold(0f64, |top, v| top.max(v.abs())) / n as f64
    };
    20.0 * x.0.iter().map(highest).fold(0.0, f64::max).log10()
}

#[test]
fn a_finished_song_is_as_loud_as_the_original_without_a_peak_over_the_ceiling() {
    // By the book, a tone of 1 kHz at -23 dB on both sides is -23 LUFS, and silence around it doesn't count.
    let tone = |s: usize| (10f64.powf(-23.0 / 20.0) * (2.0 * std::f64::consts::PI * s as f64 / 48.0).sin()) as f32;
    let side: Vec<f32> = (0..20 * SR).map(|s| if s < 10 * SR { tone(s) } else { 0.0 }).collect();
    let read = loudness(&Audio([side.clone(), side]));
    assert!((read + 23.0).abs() < 0.1, "{read}");

    let (inst, vocal, _) = synth_song(20.0, 3);
    let mut voice = scale(&vocal, 3.0);
    // A clap: the limiter has to go down a long way for it, and may not jump.
    (10 * SR..10 * SR + 96).for_each(|s| voice.0[0][s] = 1.5);
    let before = loudness(&mix(&voice, &inst));

    let done = finish(voice.clone(), &inst, 0.0, before + 3.0);
    assert!(
        (done.loudness - before - 3.0).abs() < 0.1,
        "from {before} to {} LUFS",
        done.loudness
    );
    assert!((loudness(&done.song) - done.loudness).abs() < 1e-9);
    let peak = true_peak(&done.song);
    assert!(
        peak < -0.8 && (peak - done.peak).abs() < 0.2,
        "{peak} dB, and it says {}",
        done.peak
    );
    let most = done.gain.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
    assert!(done.gain.iter().any(|&g| g < 0.5) && most < 0.25, "a step of {most}");

    let quiet = finish(voice.clone(), &inst, 0.0, before - 20.0);
    assert!(quiet.gain.iter().all(|&g| g > 0.9999), "nothing to limit");

    let full = finish(voice, &inst, 0.0, before + 30.0);
    let deep = full.gain.iter().filter(|&&g| g < 10f32.powf(-3.0 / 20.0)).count() as f64 / full.gain.len() as f64;
    assert!(
        full.loudness < before + 25.0,
        "it ends quieter than it was asked to: from {before} to {}",
        full.loudness
    );
    assert!(
        (0.04..=0.05).contains(&deep),
        "the limiter is over 3 dB down for {deep} of the time"
    );
}

/// The voice has to sit in the music as it does in the original, whatever was done to the two files.
#[test]
fn the_music_is_as_loud_under_the_voice_as_in_the_original() {
    let (inst, vocal, phrases) = synth_song(40.0, 5);
    let song = mix(&inst, &vocal);
    let pressed = compress(&song, rms(&song, 0.0, 40.0) - 6.0, 8.0);
    let off = scale(&compress(&inst, rms(&inst, 0.0, 40.0) - 6.0, 8.0), -6.0);
    let found = separate(&pressed, &off, &track(&off, false)).expect("separate");
    let turned = scale(&off, sits(&pressed, &found.vocal, &off));
    let over = |voice: &Audio, music: &Audio| {
        let lines = phrases.iter().map(|&(a, b)| rms(voice, a, b) - rms(music, a, b));
        lines.sum::<f64>() / phrases.len() as f64
    };
    let (is, should) = (over(&found.vocal, &turned), over(&vocal, &inst));
    assert!((is - should).abs() < 0.5, "{is} dB over the music, in the original {should}");
    let untouched = over(&found.vocal, &off);
    assert!((untouched - should).abs() > 2.0, "this song has nothing to find: {untouched}");
}

#[test]
fn a_take_is_silent_where_nobody_sings_and_untouched_where_somebody_does() {
    let frame = |s: f64| (s * 100.0) as usize;
    // The take sings from 3 to 6 s and from 6.5 to 8 s, and hums by itself at 12 s. The original sings at 15 s too.
    let hiss = shaped_noise(&mut Rng::new(3), 20.0, 0.0, 0.001);
    let sung = [(3.0, 6.0, 0.2), (6.5, 8.0, 0.1), (12.0, 13.0, 0.02)];
    let mut take = hiss.clone();
    for (a, b, level) in sung {
        for s in (a * SR as f64) as usize..(b * SR as f64) as usize {
            let v = level * (s as f32 * 0.03).sin();
            take.0.iter_mut().for_each(|side| side[s] += v);
        }
    }
    let lines = [[frame(3.0), frame(8.0), frame(8.0)], [frame(15.0), frame(16.0), frame(16.0)]];
    let mut gain = vec![1f32; 20_000];
    let noise = hush(&take, &lines, &mut gain);
    assert!((30.0..50.0).contains(&noise), "the hiss is {noise} dB under the voice");
    for (a, b, _) in sung.into_iter().chain([(6.0, 6.5, 0.0), (15.0, 16.0, 0.0)]) {
        let there = &gain[(a * 1000.0) as usize..(b * 1000.0) as usize];
        assert!(there.iter().all(|&g| g == 1.0), "something is missing between {a} and {b} s");
    }
    for at in [0, 2500, 9500, 11_500, 14_000, 17_500, 19_999] {
        assert!(gain[at] == 0.0, "{} at {at} ms", gain[at]);
    }
    assert!(
        gain.windows(2).all(|w| (w[1] - w[0]).abs() < 0.02),
        "it falls silent without a click"
    );

    let mut left = Audio([take.0[0].clone(), vec![0.0; take.len()]]);
    assert!(centred(&mut left) && left.0[1] == take.0[0], "a voice on one side goes to both");
    assert!(!centred(&mut take), "one on both stays as it is");

    let loud: Vec<f32> = (0..SR).map(|s| 1.4 * (s as f32 * 0.03).sin()).collect();
    let cut = |from: usize| {
        loud.iter()
            .enumerate()
            .map(|(s, v)| if s < from { v / 2.0 } else { v.clamp(-1.0, 1.0) })
            .collect()
    };
    assert!(
        clipped(&Audio([loud.clone(), loud.clone()]), SR as f64).is_empty(),
        "loud is not clipped"
    );
    let places = clipped(&Audio([vec![0.0; SR], cut(SR / 2)]), SR as f64);
    assert!(places.len() == 1 && (0.5..0.51).contains(&places[0]), "{places:?}");
}
