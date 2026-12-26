//! From a vocal and its settings to a finished song.
mod common;

use common::*;
use meek_core::align::separate;
use meek_core::careful::Guess;
use meek_core::chain::{Block, Chain, Does, Fader};
use meek_core::compare::{Band, Kind, Status, analyse};
use meek_core::dsp::{Audio, SR};
use meek_core::features::{profile, track};
use meek_core::files::{Wrong, alike, wrong};
use meek_core::finish::{Done, Wanted, Yours};
use meek_core::last::{finish, loudness};
use meek_core::mixer::{Checked, Comp, Repeats, Rig, Room, Settings, impulse};
use meek_core::music::{Moves, Music};
use meek_core::sound::{Voice, sound};
use meek_core::stats::db;
use meek_core::take::{Aside, Found, centred, clipped, faded, flat_topped, hush};

const MS: usize = SR / 1000;

fn at(seconds: f64) -> usize {
    (seconds * SR as f64) as usize
}

fn rms(x: &Audio, from: f64, to: f64) -> f64 {
    let range = (from * SR as f64) as usize..(to * SR as f64) as usize;
    let power: f64 =
        x.0.iter()
            .flat_map(|side| &side[range.clone()])
            .map(|&v| f64::from(v) * f64::from(v))
            .sum();
    db(power / (2 * range.len()) as f64)
}

/// `yours`, ready to be matched to an original over the same music.
fn rig(original: &Audio, yours: &Audio, inst: &Audio) -> Rig {
    let (it, original) = (track(inst, false), track(original, true));
    let reference = profile(&original, &it, -120.0, None, None).expect("reference");
    let checked = Checked {
        bleed: -120.0,
        bleed_bands: vec![-120.0; 24],
        lag_ms: 0.0,
        corr: 1.0,
    };
    Rig::new(yours, track(yours, true), it, original.k, reference, checked)
}

/// Every reading of the sound itself is what `play` said it would be, with every kind of block at work.
#[test]
fn a_vocal_sounds_as_its_settings_read() {
    let (inst, tone, _) = synth_song(40.0, 7);
    let dry = mix(&tone, &breath(&tone));
    let it = track(&inst, false);
    let rig = rig(&reverb(&dry, 1.4, -12.0, 1, -4.0), &dry, &inst);
    let reference = rig.reference.clone();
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

/// Nobody turns a knob after `careful`: what it can't read must not end up far off, and it has to say so.
#[test]
fn a_reverb_that_is_hard_to_read_is_never_far_off() {
    let (inst, tone, phrases) = synth_song(40.0, 7);
    let dry = mix(&tone, &breath(&tone));
    let found = |original: &Audio, yours: &Audio, inst: &Audio| {
        let (chain, guess) = rig(original, yours, inst).careful(&Chain::usual()).expect("a match");
        (Settings::from(chain), guess)
    };
    let wet = reverb(&dry, 1.4, -12.0, 1, -4.0);
    let (clean, guess) = found(&wet, &dry, &inst);
    // Where you don't sing, no word of yours is off.
    let half = Audio(
        dry.0
            .each_ref()
            .map(|side| [&side[..side.len() / 2], &vec![0.0; side.len() - side.len() / 2]].concat()),
    );
    let moments = rig(&wet, &half, &inst).moments(&Chain::from(&clean));
    assert!(moments.off.abs() < 2.0, "{} dB in what you do sing", moments.off);
    let clean = clean.room.expect("a reverb");
    assert!(guess.is_none() && (clean.decay - 1.4).abs() < 0.2, "{guess:?} {clean:?}");

    // Noise in the rests hides what a reverb adds to a take, and so do notes that are held longer.
    let hiss = shaped_noise(&mut Rng::new(3), 40.0, 0.0, 0.003);
    let mut held = dry.clone();
    for &(_, end) in &phrases {
        for s in (end * SR as f64) as usize..((end + 0.7) * SR as f64) as usize {
            held.0.iter_mut().for_each(|side| side[s] += 0.1 * (s as f32 * 0.03).sin());
        }
    }
    for (what, yours) in [("noise", mix(&dry, &hiss)), ("held notes", held)] {
        let room = found(&wet, &yours, &inst).0.room.unwrap_or_else(|| panic!("no reverb with {what}"));
        let apart = [room.decay - clean.decay, (room.send - clean.send) / 10.0];
        assert!(apart.iter().all(|x| x.abs() < 0.4), "with {what} {room:?} instead of {clean:?}");
    }

    // Where music is left over, a loud reverb is only answered with an ordinary one. Another that is open doesn't add the rest.
    let mut rig = rig(&reverb(&dry, 1.4, -4.0, 1, -4.0), &dry, &inst);
    rig.reference.bleed = -30.0;
    rig.reference.space.tail_floor = rig.reference.space.tail_early - 10.0;
    let mut two = Chain::usual();
    let first = two.sends[0].clone();
    two.sends.push(Block { id: 8, ..first });
    let (chain, guess) = rig.careful(&two).expect("a match");
    let loud = chain.sends.iter().filter(|b| matches!(b.does, Does::Verb(_)) && b.works());
    assert!(
        guess == Some(Guess::Files) && loud.map(|b| b.id).eq([8]),
        "{guess:?} {:?}",
        chain.sends
    );

    // Two rests are enough for a long reverb that falls in a straight line, and it is still a guess whether an echo is missing.
    let few = |x: &Audio| Audio(x.0.each_ref().map(|side| side[..(phrases[2].0 * SR as f64) as usize].to_vec()));
    let long = reverb(&dry, 2.8, -9.0, 1, -4.0);
    let whole = found(&long, &dry, &inst).0.room.expect("a reverb");
    let (short, guess) = found(&few(&long), &few(&dry), &few(&inst));
    let room = short.room.expect("a reverb");
    let near = (room.decay - whole.decay).abs() < 0.4 && (room.send - whole.send).abs() < 3.0;
    assert!(guess == Some(Guess::Rests(2)) && near, "{guess:?} {room:?} instead of {whole:?}");

    // A breath in the rests makes a short one seem far too long, and in a dry song there seems to be one.
    let mut breaths = Audio::zeros(dry.len());
    for &(_, end) in &phrases {
        for s in ((end + 0.1) * SR as f64) as usize..((end + 0.7) * SR as f64) as usize {
            breaths.0.iter_mut().for_each(|side| side[s] = 0.002 * (s as f32 * 0.03).sin());
        }
    }
    let rooms = [reverb(&dry, 0.6, -12.0, 1, -4.0), dry.clone()].map(|x| {
        let heard = mix(&x, &breaths);
        found(&few(&heard), &few(&dry), &few(&inst)).0.room
    });
    assert!(
        rooms[0].as_ref().is_some_and(|room| room.decay <= 2.0) && rooms[1].is_none(),
        "{rooms:?}"
    );
}

/// One of the original's lines is soft, and you sing it louder and may hold its last word until the next line.
#[test]
fn a_word_held_longer_stays_as_quiet_as_its_line() {
    let (inst, tone, phrases) = synth_song(40.0, 7);
    let [(a, b), (next, _)] = [phrases[4], phrases[5]];
    let mut soft = tone.clone();
    for side in &mut soft.0 {
        let line = (a * SR as f64) as usize..(b * SR as f64) as usize;
        side[line].iter_mut().for_each(|x| *x *= 0.4);
    }
    let (chain, _) = rig(&soft, &tone, &inst).careful(&Chain::usual()).expect("a match");
    let moves = Settings::from(chain).moves;
    // Where two moves overlap, the later one counts.
    let line = moves
        .iter()
        .rev()
        .find(|m| m[0] < a + 0.1 && m[1] > b - 0.1)
        .expect("a move for the line");
    let until = next - line[1];
    assert!(
        line[2] < -5.0 && (0.0..0.3).contains(&until),
        "{moves:?}, and the next line starts at {next}"
    );
}

/// What you have set stays, everything beside it is found, and the page can open what is wrong.
#[test]
fn what_you_set_stays_and_the_rest_is_found() {
    let (inst, tone, phrases) = synth_song(40.0, 7);
    let mut soft = tone.clone();
    let (a, b) = phrases[4];
    for side in &mut soft.0 {
        let line = (a * SR as f64) as usize..(b * SR as f64) as usize;
        side[line].iter_mut().for_each(|x| *x *= 0.4);
    }
    let rig = rig(&soft, &tone, &inst);
    let looked = Found {
        looked: true,
        clipped: vec![1.0],
        moved: 2 * SR as isize,
        ..Found::default()
    };
    let moves = Some(Moves {
        rests: vec![0.0],
        dip: -3.0,
        stays: Vec::new(),
        fades: None,
    });
    let music = Music { moves, ..Music::at(-3.0) };
    let made = |chain: &Chain, yours: Yours, file: &Found| -> Done {
        let (chain, goal) = (chain.clone(), loudness(&mix(&soft, &inst)));
        meek_core::finish::finish(Wanted {
            rig: &rig,
            vocal: &tone,
            inst: &inst,
            music: &music,
            goal,
            chain,
            yours,
            file,
        })
        .expect("a song")
    };
    let mut chain = Chain::usual();
    chain.steps[0].on = false;
    chain.steps[1].lock = true;
    chain.steps[1].does = Does::Comp(Comp {
        threshold: -20.0,
        ratio: 3.0,
    });
    let fader = |done: &Done| match &done.chain.fader.does {
        Does::Fader(fader) => fader.clone(),
        other => panic!("{other:?} in the place of the fader"),
    };
    let level = Some(6.0);
    let found = made(&chain, Yours::default(), &looked);
    let louder = made(&chain, Yours { level, moves: None }, &looked);
    assert_eq!(louder.chain.steps, chain.steps, "off stays off, and locked stays as it is");
    let (is, yours) = (fader(&found), fader(&louder));
    assert!(
        yours.level == 6.0 && !is.moves.is_empty() && yours.moves == is.moves,
        "{is:?} and {yours:?}"
    );

    // The music goes down in the lines and comes back after them, and a page can play it so.
    let loud = |s: f64| found.music[(10.0 * s) as usize];
    let after = phrases[4].1 + 0.9;
    assert!(
        (loud(a + 1.0) + 3.0).abs() < 0.1 && loud(after) > -0.5,
        "{} and {}",
        loud(a + 1.0),
        loud(after)
    );
    assert!(found.all.iter().any(|say| say.text.contains("down by 3 dB")), "{:?}", found.all);

    // Without moves the level is found for a voice without them.
    let still = made(
        &chain,
        Yours {
            level: None,
            moves: Some(Vec::new()),
        },
        &looked,
    );
    let left = rig.report(&still.chain).expect("a report").level;
    assert!(
        fader(&still).moves.is_empty() && left.abs() < 0.5,
        "{left} dB off, {:?}",
        fader(&still)
    );
    let mut locked = chain.clone();
    locked.fader.lock = true;
    locked.fader.does = Does::Fader(Fader {
        level: 2.0,
        moves: vec![[a, b + 0.1, 3.0]],
    });
    let older = made(&locked, Yours::default(), &Found::default());
    assert_eq!(older.chain.fader, locked.fader);

    // A second into a file that starts two seconds into the song.
    let clipped = &found.says[0];
    assert!(
        clipped.text.contains("clipped once at 0:01") && clipped.line.as_deref() == Some("go 0:03"),
        "{clipped:?}"
    );
    let unknown = older.says.iter().find(|say| say.text.contains("older meek"));
    assert!(unknown.is_some_and(|say| say.line.as_deref() == Some("vocal")), "{:?}", older.says);
}

#[test]
fn the_wrong_files_are_noticed() {
    let (inst, vocal, _) = synth_song(30.0, 5);
    let (other, _, _) = synth_song(30.0, 6);
    let song = mix(&inst, &vocal);
    let pressed = compress(&song, rms(&song, 0.0, 30.0) - 6.0, 8.0);
    let off = compress(&inst, rms(&inst, 0.0, 30.0) - 6.0, 8.0);
    assert_eq!([wrong(&song, &inst), wrong(&pressed, &scale(&off, -6.0))], [None; 2]);
    assert_eq!(wrong(&inst, &song), Some(Wrong::Swapped));
    assert_eq!(
        [wrong(&song, &other), wrong(&song, &vocal)].map(|x| x == Some(Wrong::Strangers)),
        [true, false]
    );
    assert!(alike(&vocal, &inst) < 0.1 && alike(&song, &inst) > 0.5);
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
    let [first, second] = [impulse(&room, 0), impulse(&Room { decay: 0.4, ..room }, 0)];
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

    let done = finish(voice.clone(), &inst, &[1.0], before + 3.0);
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

    let quiet = finish(voice.clone(), &inst, &[1.0], before - 20.0);
    assert!(quiet.gain.iter().all(|&g| g > 0.9999), "nothing to limit");

    let full = finish(voice, &inst, &[1.0], before + 30.0);
    let deep = full.gain.iter().filter(|&&g| g < 10f32.powf(-3.0 / 20.0)).count() as f64 / full.gain.len() as f64;
    assert!(
        full.loudness < before + 25.0,
        "it ends quieter than it was asked to: from {before} to {}",
        full.loudness
    );
    let long = |gain: &[f32]| gain.split(|&g| g >= 10f32.powf(-3.0 / 20.0)).map(<[f32]>::len).max();
    let longest = long(&full.gain).unwrap_or_default();
    assert!(
        deep <= 0.05 && longest <= 400 && (deep >= 0.04 || longest >= 300),
        "the limiter is over 3 dB down for {deep} of the time, and for {longest} ms at once"
    );

    // One long loud note is far less than a twentieth of the song, and the music would duck under all of it.
    let mut shout = vocal.clone();
    for side in &mut shout.0 {
        for (s, x) in side.iter_mut().enumerate().skip(8 * SR).take(SR * 9 / 10) {
            *x = 0.9 * (s as f32 * 0.03).sin();
        }
    }
    let done = finish(shout, &inst, &[1.0], before + 6.0);
    assert!(long(&done.gain) <= Some(400), "{:?} ms at once", long(&done.gain));
}

/// The voice has to sit in the music as it does in the original, whatever was done to the two files.
#[test]
fn the_music_is_as_loud_under_the_voice_as_in_the_original() {
    let (inst, vocal, phrases) = synth_song(40.0, 5);
    let song = mix(&inst, &vocal);
    let pressed = compress(&song, rms(&song, 0.0, 40.0) - 6.0, 8.0);
    let off = scale(&compress(&inst, rms(&inst, 0.0, 40.0) - 6.0, 8.0), -6.0);
    let found = separate(&pressed, &off, &track(&off, false)).expect("separate");
    let turned = scale(&off, Music::read(&pressed, &found.vocal, &off, found.bleed_db).sung);
    let over = |voice: &Audio, music: &Audio| {
        let lines = phrases.iter().map(|&(a, b)| rms(voice, a, b) - rms(music, a, b));
        lines.sum::<f64>() / phrases.len() as f64
    };
    let (is, should) = (over(&found.vocal, &turned), over(&vocal, &inst));
    assert!((is - should).abs() < 0.5, "{is} dB over the music, in the original {should}");
    let untouched = over(&found.vocal, &off);
    assert!((untouched - should).abs() > 2.0, "this song has nothing to find: {untouched}");

    // Where the music goes down for the voice, some of it is left in the voice that meek takes out. However far it goes down, in the
    // rests it is the off-vocal and nothing else, so nobody has to guess.
    let mut ducked = inst.clone();
    for &(a, b) in &phrases {
        let line = (a * SR as f64) as usize..(b * SR as f64) as usize;
        let sides = ducked.0.iter_mut();
        sides.for_each(|side| side[line.clone()].iter_mut().for_each(|x| *x *= 10f32.powf(-8.0 / 20.0)));
    }
    let left = mix(&vocal, &scale(&ducked, -10.0));
    let read = Music::read(&mix(&ducked, &vocal), &left, &inst, -40.0);
    assert!((read.sung + 8.0).abs() < 0.5 && !read.is_guess, "{read:?} instead of -8 dB");
    // Another song's off-vocal is in none of it, and still the finished song needs music that can be heard.
    let (other, _, _) = synth_song(40.0, 6);
    let read = Music::read(&song, &vocal, &other, -40.0);
    assert!(read.is_guess && read.sung.abs() < 6.0, "{read:?}");
}

/// Where the original turns its music down for the voice, the song does it for yours, whenever you sing.
#[test]
fn the_music_goes_down_while_you_sing_as_in_the_original() {
    let (inst, _, _) = synth_song(40.0, 5);
    // Lines of 3 s with 2.5 s between them. `without` is one that isn't sung, and `soft` one that is far softer than the others.
    let line = |n: usize| (2.0 + 5.5 * n as f64, 5.0 + 5.5 * n as f64);
    let sung = |without: usize, soft: usize| {
        let mut side = vec![0f32; inst.len()];
        for n in (0..7).filter(|&n| n != without) {
            let ((a, b), loud) = (line(n), if n == soft { 0.01 } else { 0.2 });
            (at(a)..at(b)).for_each(|s| side[s] = loud * (s as f32 * 0.03).sin());
        }
        Audio([side.clone(), side])
    };
    let (theirs, yours) = (sung(9, 9), sung(3, 1));
    let lines = [0, 1, 2, 4, 5, 6].map(|n| [line(n).0, line(n).1, line(n).1].map(|s| (100.0 * s) as usize));
    // Down by 4 dB in the lines, for half a second after them, and slowly back in the next. After the fifth line it stays down.
    let down = |s: usize| {
        let after = |n: usize| if n == 4 { 0.0 } else { (s as f64 / SR as f64 - line(n).1).max(0.0) };
        let n = (0..7).rev().find(|&n| s >= at(line(n).0));
        n.map_or(0.0, |n| (2.0 - 2.0 * after(n)).clamp(0.0, 1.0))
    };
    let turned = |by: f64| {
        let side = |x: &Vec<f32>| {
            x.iter()
                .enumerate()
                .map(|(s, x)| x * 10f64.powf(by * down(s) / 20.0) as f32)
                .collect()
        };
        mix(&Audio(inst.0.each_ref().map(side)), &theirs)
    };
    let full = turned(-4.0);
    let moving = Music::read(&full, &theirs, &inst, -40.0);
    let gain = vec![1f32; inst.len() / MS + 1];
    // So quiet that no limiter has to work, and then only the music, in which one gain is left.
    let music = |of: &Music| finish(Audio::zeros(0), &inst, &of.under(&yours, &gain, &lines), -40.0).song;
    let song = music(&moving);
    let level = |a: f64, b: f64| rms(&song, a, b) - rms(&inst, a, b);
    let rest = level(6.5, 7.0);
    let under = [0, 1, 2, 4, 5, 6].map(line).map(|(a, b)| level(a + 0.3, b) - rest);
    assert!(
        under.iter().all(|by| (by + 4.0).abs() < 0.3),
        "{under:?} dB in the lines, {:?}",
        moving.moves
    );
    let unsung = level(line(3).0, line(3).1) - rest;
    assert!(unsung.abs() < 0.3, "{unsung} dB in a line that you leave out");
    let stays = level(line(4).1 + 1.0, line(5).0) - rest;
    assert!(
        (stays + 4.0).abs() < 0.3,
        "{stays} dB where the original leaves it down between two lines"
    );
    let (is, should) = (moving.moves.as_ref().map(|m| f64::from(m.rests[0]) + m.dip), moving.sung);
    assert!(
        is.is_some_and(|is| (is - should).abs() < 0.05),
        "{is:?} under your voice instead of {should}"
    );
    // A limiter that takes another dB off your lines does a part of it.
    let limiter: Vec<f32> = moving.under(&yours, &gain, &lines).iter().map(|by| by.powf(0.25)).collect();
    let less = moving.pressed(&yours, &gain, &lines, &limiter).and_then(|less| less.moves);
    let (is, rests) = less.as_ref().map_or((0.0, 0.0), |less| (less.dip, less.rests[0]));
    assert!((is + 3.0).abs() < 0.2 && (rests + 1.0).abs() < 0.2, "{less:?} beside a limiter");

    // meek takes the music down by 6 dB at most, and in a loud song the limiter does a part of that.
    let (deep, loud) = (turned(-8.0), scale(&theirs, 9.0));
    let done = meek_core::finish::finish(Wanted {
        rig: &rig(&loud, &yours, &inst),
        vocal: &yours,
        inst: &inst,
        music: &Music::read(&deep, &theirs, &inst, -40.0),
        goal: loudness(&mix(&deep, &loud)) + 6.0,
        chain: Chain::usual(),
        yours: Yours::default(),
        file: &Found::default(),
    })
    .expect("a song");
    let told = "by more than 6 dB while they sing. yours goes down by 6";
    let (rests, under) = done
        .music
        .iter()
        .fold((-99f32, 99f32), |(most, least), &by| (most.max(by), least.min(by)));
    assert!(
        done.all.iter().any(|say| say.text.contains(told)) && rests < -2.5 && (under + 8.0).abs() < 0.5,
        "{rests} dB in the rests and {under} under the voice, {:?}",
        done.all
    );

    // Music that goes down no further than a limiter takes it, or that belongs to another mix, is turned by one number.
    let plain = Music::read(&turned(-1.0), &theirs, &inst, -40.0);
    let strange = Music::read(&full, &theirs, &inst, -10.0);
    assert_eq!(
        [&plain, &strange].map(|music| music.under(&yours, &gain, &lines).len()),
        [1; 2],
        "{plain:?} and {strange:?}"
    );
}

/// A long last line has no rest that says where the music goes. If it goes away under it, that isn't before its time, and the voice only
/// goes too where the original's does.
#[test]
fn music_that_goes_away_under_a_long_line_does_so_there() {
    let (mut inst, _, _) = synth_song(38.0, 5);
    // For a while there is hardly any music under the long line, in both files, and that says nothing about its level.
    inst.0
        .iter_mut()
        .for_each(|side| side[at(20.5)..at(26.5)].iter_mut().for_each(|x| *x *= 0.03));
    // The short lines begin and end softly, and the music only goes down where they are loud.
    let lines = [(3.0, 6.0), (8.5, 11.5), (14.0, 17.0), (19.5, 37.9)];
    let loud = |s: usize| {
        let t = s as f64 / SR as f64;
        let line = lines.iter().find(|(a, b)| (*a..*b).contains(&t));
        line.map_or(0.0, |(a, b)| {
            if b - a > 5.0 || (a + 1.0..b - 1.0).contains(&t) {
                0.2
            } else {
                0.03
            }
        })
    };
    let falls = |by: f64, s: usize| 10f64.powf(by * ((s as f64 / SR as f64 - 28.0) / 4.0).clamp(0.0, 1.0) / 20.0);
    let both = |by: f64, voice: f64| {
        let sung: Vec<f32> = (0..inst.len())
            .map(|s| (loud(s) * falls(voice, s) * (s as f64 * 0.03).sin()) as f32)
            .collect();
        let side = |x: &Vec<f32>| {
            let down = |s: usize| if loud(s) > 0.1 { 10f64.powf(-4.0 / 20.0) } else { 1.0 };
            x.iter()
                .enumerate()
                .map(|(s, x)| (f64::from(*x) * down(s) * falls(by, s)) as f32)
                .collect()
        };
        let voice = Audio([sung.clone(), sung]);
        let read = Music::read(&mix(&Audio(inst.0.each_ref().map(side)), &voice), &voice, &inst, -40.0);
        (read, voice)
    };
    let frames = lines.map(|(a, b)| [a, b, b].map(|s| (100.0 * s) as usize));
    let (_, yours) = both(0.0, 0.0);
    let gain = vec![1f32; inst.len() / MS + 1];
    let k = |voice: &Audio| track(voice, true).k;
    for (music, voice, ends) in [(-20.0, 0.0, 0.0), (-40.0, -40.0, -40.0), (-8.0, -8.0, 0.0)] {
        let (read, theirs) = both(music, voice);
        let level = read.under(&yours, &gain, &frames);
        let there = |a: f64, b: f64| {
            let some = &level[(1000.0 * a) as usize..(1000.0 * b) as usize];
            20.0 * f64::from(some.iter().sum::<f32>() / some.len() as f32).log10()
        };
        let is = [there(10.0, 10.4), there(12.5, 13.5), there(22.0, 26.0), there(36.0, 37.8)];
        let should = [-4.0, 0.0, -4.0, music - 4.0];
        let off = is.iter().zip(should).map(|(is, should)| (is - should).abs()).fold(0.0, f64::max);
        assert!(
            off < 2.0,
            "{is:?} dB instead of {should:?}, {:?}",
            read.moves.map(|m| (m.dip, m.stays))
        );
        let fade = read.fade(&k(&theirs), &k(&yours), &frames.map(|line| (line, true)));
        let end = fade.last().copied().unwrap_or(0.0);
        // A match would have turned a line that fades down by now, and that comes back.
        assert!(
            (end - ends).abs() < 8.0 && fade.is_empty() == (ends == 0.0),
            "the voice ends {end} dB down instead of {ends}"
        );
    }
}

/// The voice goes with the music when a song fades out, also where the original's own lines are too faint to be found.
#[test]
fn a_song_that_fades_out_takes_your_voice_with_it() {
    let (inst, tone, phrases) = synth_song(40.0, 5);
    // From the middle of the song on, 30 dB in 18 s.
    let fading = |s: usize| 10f64.powf(-30.0 * (s as f64 / SR as f64 - 20.0).clamp(0.0, 18.0) / 18.0 / 20.0) as f32;
    let faded = |x: &Audio| {
        Audio(
            x.0.each_ref()
                .map(|side| side.iter().enumerate().map(|(s, x)| x * fading(s)).collect()),
        )
    };
    let [music, voice] = [&inst, &tone].map(faded);
    let full = mix(&music, &voice);
    let done = meek_core::finish::finish(Wanted {
        rig: &rig(&voice, &tone, &inst),
        vocal: &tone,
        inst: &inst,
        music: &Music::read(&full, &voice, &inst, -40.0),
        goal: loudness(&full),
        chain: Chain::usual(),
        yours: Yours::default(),
        file: &Found::default(),
    })
    .expect("a song");
    // What is left of the finished song without its music.
    let mut left = done.song.clone();
    let turned = rms(&done.song, 0.5, 1.5) - rms(&inst, 0.5, 1.5) - f64::from(done.music[10]);
    for (side, music) in left.0.iter_mut().zip(&inst.0) {
        for (s, (x, m)) in side.iter_mut().zip(music).enumerate() {
            let by = done.music.get(s * 10 / SR).or(done.music.last()).copied().unwrap_or(0.0);
            *x -= m * 10f64.powf((f64::from(by) + turned) / 20.0) as f32;
        }
    }
    let apart: Vec<f64> = phrases
        .iter()
        .map(|&(a, b)| (rms(&left, a, b) - rms(&voice, a, b)) - (rms(&done.song, a, b) - rms(&full, a, b)))
        .collect();
    assert!(
        done.live.contains("fade at the end") && apart.iter().all(|by| by.abs() < 3.0),
        "the voice is {apart:?} dB off in its lines, {:?}",
        done.chain.fader
    );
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

    // The same take out of a program that writes nothing at all before the first line and after the last.
    let mut bare = take.clone();
    for side in &mut bare.0 {
        side[..5 * SR / 2].fill(0.0);
        side[17 * SR..].fill(0.0);
    }
    let mut gain = vec![1f32; 20_000];
    let same = hush(&bare, &lines, &mut gain);
    assert!(
        (same - noise).abs() < 1.0 && gain[9500] == 0.0,
        "{same} dB under the voice instead of {noise}, {} between two lines",
        gain[9500]
    );

    let mut left = Audio([take.0[0].clone(), vec![0.0; take.len()]]);
    assert!(
        centred(&mut left) == Some(Aside::OneSide) && left.0[1] == take.0[0],
        "a voice on one side goes to both"
    );
    let mut leaning = Audio([take.0[0].clone(), take.0[1].iter().map(|x| x / 2.0).collect()]);
    assert_eq!(centred(&mut leaning), Some(Aside::Leaning));
    let apart = leaning.0[0]
        .iter()
        .zip(&leaning.0[1])
        .map(|(l, r)| (l - r).abs())
        .fold(0.0, f32::max);
    assert!(apart < 0.01, "a voice that leans is {apart} apart after it");
    assert!(centred(&mut take).is_none(), "one in the middle stays as it is");

    // It ends at 8 s, or it is cut off a second before that, in the middle of a note.
    let before = take.clone();
    assert!(
        !faded(&mut take, 10 * SR) && take.0 == before.0,
        "a take that has ended is left alone"
    );
    assert!(faded(&mut take, 7 * SR));
    let near = |s: f64| {
        take.0[0][(s * SR as f64) as usize..]
            .iter()
            .take(480)
            .fold(0f32, |top, x| top.max(x.abs()))
    };
    assert!(near(6.79) > 0.09 && (0.03..0.07).contains(&near(6.9)) && near(6.99) < 0.001);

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

    // An mp3 moves every sample a little, and then no two are the same.
    let mut rng = Rng::new(4);
    let mut small = |x: &Audio| {
        Audio(
            x.0.each_ref()
                .map(|side| side.iter().map(|v| v + rng.normal() as f32 * 0.001).collect()),
        )
    };
    let (_, voice, _) = synth_song(20.0, 3);
    let pressed = Audio(voice.0.each_ref().map(|side| side.iter().map(|v| v.clamp(-0.1, 0.1)).collect()));
    let [whole, flat] = [small(&voice), small(&pressed)];
    assert!(clipped(&flat, SR as f64).is_empty() && flat_topped(&flat) && !flat_topped(&whole));
}
