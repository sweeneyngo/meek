//! From a vocal and its settings to a finished song.
mod common;

use common::*;
use meek_core::align::separate;
use meek_core::careful::Guess;
use meek_core::chain::{Block, Chain, Does, Fader, Own};
use meek_core::compare::{Band, Kind, Status, analyse};
use meek_core::dsp::{Audio, SR};
use meek_core::features::{Track, profile, track};
use meek_core::files::{Wrong, alike, wrong};
use meek_core::finish::{Done, Wanted, Yours};
use meek_core::last::{finish, loudness};
use meek_core::mixer::{Checked, Comp, Repeats, Rig, Room, Settings, impulse};
use meek_core::music::{Moves, Music};
use meek_core::notes::Notes;
use meek_core::places::Places;
use meek_core::sections::Section;
use meek_core::sound::{Voice, sound};
use meek_core::stats::db;
use meek_core::take::{Aside, Found, Pauses, centred, clipped, faded, flat_topped, hush};
use meek_core::tone::known;
use meek_core::words::Words;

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
    let whole = track(yours, true);
    rig_of(original, yours, inst, |_| whole)
}

/// The same with the numbers of `yours` that count, by the original's lines.
fn rig_of(original: &Audio, yours: &Audio, inst: &Audio, counts: impl FnOnce(&[[usize; 3]]) -> Track) -> Rig {
    let (it, original) = (track(inst, false), track(original, true));
    let reference = profile(&original, &it, -120.0, None, None).expect("reference");
    let checked = Checked {
        bleed: -120.0,
        bleed_bands: vec![-120.0; 24],
        lag_ms: 0.0,
        corr: 1.0,
    };
    let voice = counts(&reference.spans);
    Rig::new(yours, voice, it, original.k, reference, checked)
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
        places: &rig.places(&chain),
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
    let rig_of_half = rig(&wet, &half, &inst);
    let louder = rig_of_half.louder(&rig_of_half.play(&Chain::from(&clean)).track);
    assert!(louder.abs() < 2.0, "{louder} dB in what you do sing");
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

/// Lines of your own, music from headphones and hiss: none of it is a reverb, and only what a match reads is without it.
#[test]
fn what_lies_in_the_rests_moves_no_setting() {
    let (inst, tone, phrases) = synth_song(40.0, 7);
    let dry = mix(&tone, &breath(&tone));
    let wet = reverb(&dry, 1.4, -12.0, 1, -4.0);
    let taken = |yours: &Audio| {
        let mut found = (false, None);
        let rig = rig_of(&wet, yours, &inst, |lines| {
            let mut voice = track(yours, true);
            let pauses = Pauses::of(&voice, lines);
            let leaks = pauses.leak(yours, &inst);
            found = (leaks, pauses.noise(leaks));
            pauses.silence(&mut voice);
            voice
        });
        let room = Settings::from(rig.careful(&Chain::usual()).expect("a match").0).room;
        (rig, room.expect("a reverb"), found)
    };
    let (_, clean, nothing) = taken(&dry);
    assert_eq!(nothing, (false, None));

    // In every other rest you sing on, with a piece of the line before that dies away.
    let rests: Vec<_> = phrases.windows(2).map(|two| (two[0], two[1].0)).step_by(2).collect();
    let mut more = dry.clone();
    for &((from, end), next) in &rests {
        let own = at(end + 0.2)..at(next - 0.25);
        for (side, dry) in more.0.iter_mut().zip(&dry.0) {
            let long = own.len();
            side[own.clone()].copy_from_slice(&dry[at(from + 0.3)..at(from + 0.3) + long]);
            let end = &mut side[own.end - at(0.25)..own.end];
            end.iter_mut()
                .enumerate()
                .for_each(|(i, x)| *x *= 10f32.powf(-3.0 * i as f32 / at(0.25) as f32));
        }
    }
    let leak = Audio(inst.0.each_ref().map(|_| {
        let late = at(0.13);
        (0..dry.len())
            .map(|s| {
                if s < late {
                    0.0
                } else {
                    0.03 * (inst.0[0][s - late] + inst.0[1][s - late])
                }
            })
            .collect()
    }));
    let hiss = shaped_noise(&mut Rng::new(3), 40.0, 0.0, 0.003);
    let all = [&more, &mix(&dry, &leak), &mix(&dry, &hiss)].map(taken);
    for (what, (rig, room, _)) in ["lines", "music", "hiss"].iter().zip(&all) {
        let heard = rig.report(&Chain::usual()).expect("a report");
        let reverb = heard.space.iter().find(|row| row.key == "tail_early").expect("a reverb").yours;
        assert!(reverb < -40.0, "{what} are taken for a reverb of {reverb} dB");
        let apart = [room.decay - clean.decay, (room.send - clean.send) / 10.0];
        assert!(apart.iter().all(|x| x.abs() < 0.3), "with {what} {room:?} instead of {clean:?}");
    }
    let [(own, _, sung), (_, _, music), (_, _, noise)] = all;
    let between = |x: Option<f64>, a: f64, b: f64| x.is_some_and(|x| (a..b).contains(&x));
    assert!(music.0 && between(music.1, 15.0, 35.0), "{music:?}");
    assert!(!noise.0 && between(noise.1, 25.0, 45.0), "{noise:?}");
    assert_eq!(sung, (false, None), "a second voice is no noise");
    let mut hum = dry.clone();
    let loud = 10f64.powf((rms(&dry, phrases[0].0, phrases[0].1) - 12.0) / 20.0) * 2f64.sqrt();
    for two in phrases.windows(2) {
        for s in at(two[0].1)..at(two[1].0) {
            hum.0.iter_mut().for_each(|side| side[s] += (loud * (s as f64 * 0.03).sin()) as f32);
        }
    }
    let soft = Pauses::of(&track(&hum, true), &own.reference.spans).noise(false);
    assert_eq!(soft, None, "nor is one that holds a soft note");

    // The song's own music comes back between the lines, and stays down for one of your own.
    let loud = mix(&more, &scale(&leak, 8.0));
    let (rig_with_leak, _, (leaks, noise)) = taken(&loud);
    let moves = Some(Moves {
        rests: vec![0.0],
        dip: -4.0,
        stays: Vec::new(),
        fades: None,
    });
    let done = meek_core::finish::finish(Wanted {
        rig: &rig_with_leak,
        vocal: &loud,
        inst: &inst,
        music: &Music { moves, ..Music::at(-4.0) },
        goal: loudness(&mix(&wet, &inst)),
        chain: Chain::usual(),
        yours: Yours::default(),
        file: &Found {
            looked: true,
            leaks,
            noise,
            ..Found::default()
        },
    })
    .expect("a song");
    for (n, two) in phrases.windows(2).enumerate() {
        let near = &done.music[(10.0 * two[0].1) as usize + 3..(10.0 * two[1].0) as usize - 3];
        let most = near.iter().copied().fold(f32::NEG_INFINITY, f32::max);
        assert!(
            between(noise, 10.0, 25.0) && if n % 2 == 0 { most < -3.0 } else { most > -0.7 },
            "{most} dB after line {n}, with a leak {noise:?} dB down"
        );
    }

    // A voice that already has an echo keeps its last repeats, which are quiet too.
    let mut chain = Chain::usual();
    chain.sends[1].does = Does::Echo(Repeats {
        ms: 250.0,
        level: -10.0,
        feedback: -8.0,
    });
    let voice = Voice {
        vocal: &dry,
        places: &Places::from(&chain),
        gain: &[1.0],
    };
    let mut echoing = sound(&[voice], dry.len());
    echoing.0.iter_mut().for_each(|side| side.truncate(dry.len()));
    let (it, whole) = (track(&inst, false), track(&echoing, true));
    let original = profile(&whole, &it, -120.0, None, None).expect("an original");
    let mut left = track(&echoing, true);
    Pauses::of(&left, &original.spans).silence(&mut left);
    let copy = profile(&left, &it, -120.0, None, Some(&original)).expect("a copy");
    let [is, should] = [&copy, &original].map(|p| p.space.delay_feedback);
    let between_lines = || original.spans.windows(2).flat_map(|two| two[0][2]..two[1][0]);
    let gone = between_lines().filter(|&t| left.k[t] == 0.0).count() as f64 / between_lines().count() as f64;
    assert!(
        (is - should).abs() < 0.3 && gone < 0.22,
        "repeats {is} dB apart instead of {should}, {gone} of the rests are gone"
    );

    // Your own lines are still in the song, so they are squeezed like all the others.
    let mut chain = Chain::usual();
    chain.steps[0].does = Does::Eq {
        bands: vec![Band {
            kind: Kind::HighShelf,
            freq: 1000.0,
            gain: 8.0,
            bw: 1.0,
        }],
    };
    chain.steps[1].does = Does::Comp(Comp {
        threshold: -30.0,
        ratio: 4.0,
    });
    let [gain, whole] = [&own, &rig(&wet, &more, &inst)].map(|rig| rig.play(&chain).gain);
    for ((_, end), next) in rests {
        let there = (1000.0 * (end + 0.4)) as usize..(1000.0 * (next - 0.4)) as usize;
        let mean = |gain: &[f32]| 20.0 * f64::from(gain[there.clone()].iter().sum::<f32>() / there.len() as f32).log10();
        let [is, should] = [&gain, &whole].map(|gain| mean(gain));
        assert!(
            should < -3.0 && (is - should).abs() < 1.0,
            "{is} dB at {end} s, and it should be {should}"
        );
    }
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

/// What you have set stays, everything beside it is found, and the page can open what is wrong. What an EQ leaves of the tone is
/// only said where meek set it.
#[test]
fn what_you_set_stays_and_the_rest_is_found() {
    let (inst, tone, phrases) = synth_song(40.0, 7);
    let mut soft = tone.clone();
    let (a, b) = phrases[4];
    for side in &mut soft.0 {
        let line = (a * SR as f64) as usize..(b * SR as f64) as usize;
        side[line].iter_mut().for_each(|x| *x *= 0.4);
    }
    let shelf = Band {
        kind: Kind::HighShelf,
        freq: 4000.0,
        gain: -10.0,
        bw: 1.0,
    };
    let dull = eq(&tone, std::slice::from_ref(&shelf));
    let (dark, rig) = (rig(&soft, &dull, &inst), rig(&soft, &tone, &inst));
    let looked = Found {
        looked: true,
        clipped: vec![1.0],
        moved: 2 * SR as isize,
        key: Some(-2.97),
        leaks: true,
        noise: Some(33.0),
        ..Found::default()
    };
    let moves = Some(Moves {
        rests: vec![0.0],
        dip: -3.0,
        stays: Vec::new(),
        fades: None,
    });
    let music = Music {
        moves,
        is_guess: true,
        ..Music::at(-3.0)
    };
    // Whoever sets the level here sang in a room with a fan.
    let noisy = mix(&tone, &shaped_noise(&mut Rng::new(3), 40.0, 0.0, 0.003));
    let made_of = |rig: &Rig, vocal: &Audio, chain: &Chain, yours: Yours, file: &Found| -> Done {
        let (chain, goal) = (chain.clone(), loudness(&mix(&soft, &inst)));
        meek_core::finish::finish(Wanted {
            rig,
            vocal,
            inst: &inst,
            music: &music,
            goal,
            chain,
            yours,
            file,
        })
        .expect("a song")
    };
    let made = |chain: &Chain, yours: Yours, file: &Found| {
        let vocal = if yours.level.is_some() { &noisy } else { &tone };
        made_of(&rig, vocal, chain, yours, file)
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
    let louder = made(&chain, Yours { level, ..Yours::default() }, &looked);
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
            moves: Some(Vec::new()),
            ..Yours::default()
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
    assert!(
        found.says[0].text.contains("have to be 3 half tones lower, or 9 higher"),
        "{:?}",
        found.says[0]
    );
    let clipped = &found.says[1];
    assert!(
        clipped.text.contains("clipped once at 0:01") && clipped.line.as_deref() == Some("go 0:03"),
        "{clipped:?}"
    );
    // Nothing was turned off in the rests of this take, and the music may be only a little of the noise.
    let noise = "there is noise 33 dB under your voice, with music from your headphones in it. it stays under your words";
    assert!(found.says.iter().any(|say| say.text == noise), "{:?}", found.says);
    let off = noise.replace("it stays", "it is off in the longer rests, and stays");
    assert!(louder.says.iter().any(|say| say.text == off), "{:?}", louder.says);
    let unknown = older.says.iter().find(|say| say.text.contains("older meek"));
    assert!(unknown.is_some_and(|say| say.line.as_deref() == Some("vocal")), "{:?}", older.says);

    let of_tone = |rig: &Rig, vocal: &Audio, chain: &Chain| {
        let done = made_of(rig, vocal, chain, Yours::default(), &looked);
        let lines = [&done.says, &done.all].map(|all| all.iter().filter(|say| say.line.as_deref() == Some("eq")).count());
        assert!(done.all.iter().all(|say| done.says.contains(say)), "{:?}", done.says);
        // It comes before a guess, or a song with much to say about it would leave it out.
        let at = |what: &str| done.says.iter().position(|say| say.text.contains(what));
        assert!(at("your tone") < at("is a guess"), "{:?}", done.says);
        (lines, done.leaves_tone)
    };
    let mut by_hand = Chain::usual();
    assert_eq!(of_tone(&dark, &dull, &by_hand), ([1, 1], true), "what meek's own EQ leaves");
    assert_eq!(of_tone(&rig, &tone, &by_hand), ([0, 0], false), "a tone that is the original's");
    by_hand.steps[0].lock = true;
    by_hand.steps[0].does = Does::Eq {
        bands: vec![Band { gain: 3.0, ..shelf }],
    };
    assert_eq!(of_tone(&dark, &dull, &by_hand), ([0, 0], false), "an EQ that is yours");
}

/// A chorus that is wetter in the original, or that has an echo, is so in the finished song too, and the verse isn't. What is said of
/// it is true of the original. Where only the singer changes, or a part would get further off, all parts stay alike, and so does a
/// block that you have set.
#[test]
fn a_wet_chorus_is_as_wet_in_the_finished_song() {
    let (inst, tone, lines) = synth_song(60.0, 7);
    let dry = mix(&tone, &breath(&tone));
    let before = |line: usize| lines[line].0 - 0.4;
    let starts = [0.0, before(3), before(7), before(10), 60.0];
    let within = |x: &Audio, chorus: bool| {
        let is_chorus = |s: usize| {
            starts
                .iter()
                .rposition(|start| *start <= s as f64 / SR as f64)
                .is_some_and(|n| n % 2 == 1)
        };
        let gate = |side: &Vec<f32>| {
            side.iter()
                .enumerate()
                .map(|(s, x)| if is_chorus(s) == chorus { *x } else { 0.0 })
                .collect()
        };
        Audio(x.0.each_ref().map(gate))
    };
    let named = |original: &Audio, yours: &Audio, starts: &[f64], third: &str| {
        let mut rig = rig(original, yours, &inst);
        let names = ["Verse", "Chorus", third, "Chorus"];
        let parts = starts
            .windows(2)
            .zip(names)
            .map(|(at, name)| Section(at[0], at[1], name.into(), 0.0));
        rig.reference.sections = parts.collect();
        rig
    };
    // Only the voice, and so quiet that no limiter touches it.
    let made_with = |original: &Audio, take: &Audio, chain: Chain, starts: &[f64], third: &str| -> Done {
        meek_core::finish::finish(Wanted {
            rig: &named(original, take, starts, third),
            vocal: take,
            inst: &Audio::zeros(inst.len()),
            music: &Music::at(0.0),
            goal: -40.0,
            chain,
            yours: Yours::default(),
            file: &Found {
                looked: true,
                ..Found::default()
            },
        })
        .expect("a song")
    };
    let made = |original: &Audio, chain: Chain| made_with(original, &dry, chain, &starts, "Verse");
    let wet = |decay, verse, chorus| {
        let room = |x, send| reverb(&x, decay, send, 1, -4.0);
        mix(&room(within(&dry, false), verse), &room(within(&dry, true), chorus))
    };
    let much = wet(1.8, -22.0, -8.0);
    let echo = mix(&much, &minus(&delay(&within(&dry, true), 0.32, -10.0, -7.0), &within(&dry, true)));
    for (what, original) in [
        ("much more", &much),
        ("a little more", &wet(1.5, -15.0, -10.0)),
        ("an echo too", &echo),
    ] {
        let done = made(original, Chain::usual());
        let rig = named(original, &dry, &starts, "Verse");
        let tone = rig.read(&rig.play(&done.chain)).expect("a voice").tone;
        assert_eq!(rig.mixed().expect("mixed").song, tone, "what the next check knows the song by");
        let mut song = done.song;
        song.0.iter_mut().for_each(|side| side.resize(inst.len(), 0.0));
        let heard = named(original, &song, &starts, "Verse");
        for part in ["Verse", "Chorus"] {
            let report = heard
                .within(part)
                .and_then(|there| there.report(&Settings::default()))
                .expect("a report");
            let off = report
                .space
                .iter()
                .filter(|row| row.status == Status::Fix && ["width", "tail_early"].contains(&row.key));
            let off: Vec<_> = off.map(|row| format!("{} {:+.1}", row.key, row.diff)).collect();
            assert!(off.is_empty(), "{what}, in the {part}: {off:?} with {:?}", done.chain.sends);
        }
        let more = done
            .all
            .iter()
            .find(|say| say.text.contains("reverb than the rest. yours does too"));
        assert!(
            more.is_some_and(|say| say.line.as_ref().is_some_and(|line| line.starts_with("go 0:"))),
            "{:?}",
            done.all
        );
        let echoes = done
            .all
            .iter()
            .any(|say| say.text == "the chorus has an echo, and the rest has none. yours does too");
        assert!(
            echoes == (what == "an echo too") && done.live.contains("what a part has of its own"),
            "{:?}",
            done.all
        );
    }

    // The original's bridge is as dry as its verse, so it isn't the rest that has a reverb.
    let bridge = |s: usize| s > at(before(7)) && s < at(before(10));
    let bridge = Audio(
        dry.0
            .each_ref()
            .map(|side| side.iter().enumerate().map(|(s, x)| if bridge(s) { *x } else { 0.0 }).collect()),
    );
    let three = mix(&wet(2.0, -60.0, -9.0), &minus(&delay(&bridge, 0.3, -8.0, -6.0), &bridge));
    let three = made_with(&three, &dry, Chain::usual(), &starts, "Bridge").all;
    let none = "the verse has no reverb, and the chorus does. yours has none there either";
    assert!(three.iter().any(|say| say.text == none), "{three:?}");

    // With music left over, a little reverb seems far longer than it is. The verse gets an ordinary one, and that stays a guess.
    let faint = within(&minus(&reverb(&dry, 5.0, -26.0, 1, -4.0), &dry), false);
    let drowned = mix(&wet(1.2, -18.0, -9.0), &faint);
    let mut rig = named(&drowned, &dry, &starts, "Verse");
    let sections = rig.reference.sections;
    let bleed = -38.0;
    rig.reference = profile(&track(&drowned, true), &track(&inst, false), bleed, Some(vec![bleed; 24]), None).expect("reference");
    rig.reference.sections = sections;
    let (chain, guess) = rig.careful(&Chain::usual()).expect("a match");
    let [verse, chorus] = ["Verse", "Chorus"].map(|part| Settings::from(chain.within(Some(part))).room.expect("a reverb"));
    assert!(
        guess == Some(Guess::Files) && verse.decay <= 2.0 && verse.send < chorus.send - 5.0,
        "{guess:?} {verse:?} {chorus:?}"
    );

    // Nothing is said of a reverb that you switch off, or of what you have set yourself.
    let own = |part: &str, knob: &str, by: f64| Own {
        part: part.into(),
        on: None,
        set: [(knob.into(), by.into())].into_iter().collect(),
        auto: Vec::new(),
    };
    let mut chain = made(&much, Chain::usual()).chain;
    chain.sends[0].on = false;
    chain.sends[1].own = vec![own("Solo", "level", -6.0)];
    let off = made(&much, chain);
    assert!(off.all.is_empty() && !off.live.contains("a part"), "{:?}, {}", off.all, off.live);
    let mut chain = Chain::usual();
    chain.sends[0].own = vec![own("Chorus", "send", -6.0)];
    let set = made(&much, chain.clone());
    assert_eq!(set.chain.sends[0].own, chain.sends[0].own, "you have set how much");
    assert!(!set.all.iter().any(|say| say.text.contains("the chorus has")), "{:?}", set.all);
    chain.sends[0].lock = true;
    assert_eq!(made(&much, chain.clone()).chain.sends[0], chain.sends[0], "a locked block");

    let twice = within(&dry, true)
        .0
        .map(|side| [vec![0.0; 23 * MS], side[..side.len() - 23 * MS].to_vec()].concat());
    let [left, _] = scale(&Audio(twice), -6.0).0;
    let doubled = Audio([left.clone(), left.iter().map(|x| -x).collect()]);
    let alike = |x: &Audio, send| reverb(x, 1.4, send, 1, -4.0);
    let room = mix(&within(&dry, false), &reverb(&within(&dry, true), 0.8, -14.0, 3, -4.0));
    let chorus = mix(&within(&dry, true), &doubled);
    let both = mix(
        &reverb(&within(&dry, false), 1.0, -19.0, 1, -4.0),
        &reverb(&chorus, 1.0, -15.0, 1, -4.0),
    );
    for (what, original, take, starts) in [
        ("doubles in the chorus", &alike(&mix(&dry, &doubled), -12.0), &dry, starts),
        ("you sing the chorus in a room", &alike(&dry, -20.0), &room, starts),
        ("hardly wetter", &wet(1.5, -15.0, -12.0), &dry, starts),
        // A reverb as wide as the doubles would ring on after every line.
        ("doubles, and a little wetter", &both, &dry, starts),
        // Lines of the verse would get the chorus's reverb.
        ("cut in the wrong place", &much, &dry, [0.0, before(2), before(5), before(9), 60.0]),
        ("cut a line too early", &much, &dry, [0.0, before(2), before(6), before(9), 60.0]),
    ] {
        let done = made_with(original, take, Chain::usual(), &starts, "Verse");
        assert!(
            !done.chain.has_own() && !done.live.contains("a part"),
            "{what}: {:?}",
            done.chain.sends
        );
    }
}

/// `a` without what is in `b` too.
fn minus(a: &Audio, b: &Audio) -> Audio {
    Audio(std::array::from_fn(|c| a.0[c].iter().zip(&b.0[c]).map(|(a, b)| a - b).collect()))
}

/// A word that only you shout goes back to its line. One that the original shouts too stays, and so does one that you turned up.
#[test]
fn a_word_that_jumps_out_goes_back_to_its_line() {
    let (inst, tone, phrases) = synth_song(40.0, 7);
    // Hardly any music, so that the song is the voice.
    let inst = scale(&inst, -50.0);
    let word = |line: usize| [1.0, 1.6].map(|s| phrases[line].0 + s);
    let shout = |voice: &mut Audio, [a, b]: [f64; 2]| {
        let sides = voice.0.iter_mut();
        sides.for_each(|side| side[at(a)..at(b)].iter_mut().for_each(|x| *x *= 3.0));
    };
    let (mut theirs, mut yours) = (tone.clone(), tone.clone());
    // You are a little late with the word that both of you shout.
    let both = word(2).map(|s| s + 0.12);
    shout(&mut theirs, word(2));
    (0..phrases.len()).for_each(|line| shout(&mut yours, if line == 2 { both } else { word(line) }));
    let rig = rig(&theirs, &yours, &inst);
    // A compressor would do some of the work.
    let mut chain = Chain::usual();
    chain.steps[1].on = false;
    let made = |as_sung: bool, moves: Option<Vec<[f64; 3]>>| {
        meek_core::finish::finish(Wanted {
            rig: &rig,
            vocal: &yours,
            inst: &inst,
            music: &Music::at(0.0),
            goal: loudness(&theirs) - 6.0,
            chain: chain.clone(),
            yours: Yours {
                as_sung,
                moves,
                ..Yours::default()
            },
            file: &Found::default(),
        })
        .expect("a song")
    };
    let (sung, even) = (made(true, None), made(false, None));
    let turned = |a: f64, b: f64| rms(&even.song, a, b) - rms(&sung.song, a, b);
    for (line, &(a, b)) in phrases.iter().enumerate() {
        let before = turned(a + 0.1, a + 0.7);
        let whole = turned(a, b);
        assert!(whole.abs() < 0.5, "line {line} is {whole} dB louder than it was");
        if line == 2 {
            let end = turned(both[1] - 0.1, both[1]) - before;
            assert!(end.abs() < 1.0, "{end} dB at the end of a word that the original shouts too");
        } else {
            let [from, to] = word(line);
            let by = turned(from + 0.1, to - 0.1) - before;
            assert!(by < -3.0, "{by} dB in a word that only you shout, in line {line}");
        }
    }
    let told = |done: &Done| done.all.iter().any(|say| say.text.contains("they are evened out, most at 0:"));
    assert!(told(&even) && !told(&sung), "{:?}", even.all);
    // What is still off is read from the song as it is. The shouts were what buried the other words.
    let buried = [&even, &sung].map(|done| done.off.iter().any(|line| line.starts_with("presence")));
    assert_eq!(buried, [false, true], "{:?}, and as you sang it {:?}", even.off, sung.off);

    // A word that you turn up on purpose goes up, whether the others are evened out or not.
    let (a, _) = phrases[3];
    let up = |as_sung: bool| {
        let song = made(as_sung, Some(vec![[a + 0.2, a + 0.7, 8.0]])).song;
        rms(&song, a + 0.3, a + 0.6) - rms(&song, a + 1.1, a + 1.5)
    };
    let apart = up(false) - up(true);
    assert!(apart > 3.0, "it is {apart} dB louder beside a shouted word that went down");

    // One shout in a whole song goes down and is worth no line, and a word that is a little louder stays.
    let lines = [100, 600, 1100].map(|a| ([a, a + 400, a + 400], true));
    let sings = |word: usize, by: f32| {
        let there = move |t: usize| lines.iter().any(|([a, b, _], _)| (*a..*b).contains(&t));
        (0..1600)
            .map(move |t| {
                if (word..word + 60).contains(&t) {
                    by
                } else {
                    f32::from(u8::from(there(t)))
                }
            })
            .collect::<Vec<f32>>()
    };
    let [shouted, louder] = [(250, 9.0), (750, 1.6)].map(|(word, by)| Words::of(&sings(0, 0.0), &sings(word, by), &lines));
    assert!(shouted.told.is_none() && shouted.gain[280] < -3.0, "{:?}", shouted.told);
    assert!(
        louder.gain.iter().all(|by| by.abs() < 0.3),
        "{:?} dB in a word that is 2 dB louder",
        louder.gain[780]
    );
}

/// Words that you shout are brighter than the rest, so with those evened out a finished song is darker than its settings alone make
/// it. It is still known as meek's own, and isn't asked for the same EQ again.
#[test]
fn the_voice_in_a_finished_song_is_known() {
    let (inst, tone, phrases) = synth_song(40.0, 7);
    let inst = scale(&inst, -50.0);
    let shelf = |gain| Band {
        kind: Kind::HighShelf,
        freq: 3000.0,
        gain,
        bw: 1.0,
    };
    let (mut yours, shouted) = (eq(&tone, &[shelf(-20.0)]), scale(&eq(&tone, &[shelf(-4.0)]), 12.0));
    for (side, loud) in yours.0.iter_mut().zip(&shouted.0) {
        for &(start, _) in &phrases {
            let word = at(start + 1.0)..at(start + 1.4);
            side[word.clone()].copy_from_slice(&loud[word]);
        }
    }
    let rig = rig(&tone, &yours, &inst);
    let done = meek_core::finish::finish(Wanted {
        rig: &rig,
        vocal: &yours,
        inst: &inst,
        music: &Music::at(0.0),
        goal: loudness(&tone) - 6.0,
        chain: Chain::usual(),
        yours: Yours::default(),
        file: &Found::default(),
    })
    .expect("a song");
    let it = track(&inst, false);
    let read = |x: &Audio| profile(&track(x, true), &it, -120.0, None, Some(&rig.reference)).expect("a voice");
    let (take, mixed) = (read(&yours), rig.mixed().expect("mixed"));
    let mut song = done.song;
    song.0.iter_mut().for_each(|side| side.truncate(yours.len()));
    let song = read(&song);
    assert!(!mixed.asks.is_empty());
    assert_eq!(
        known(&rig.reference, &song, [(&take, &mixed)]),
        Some(mixed.asks.clone()),
        "{:?}",
        mixed.asks
    );
}

/// The off-vocal is in the original's key, whatever voice sings over it.
#[test]
fn somebody_who_sings_in_another_key_is_told() {
    // Another singer has other strong overtones, and breath.
    let sung = |half_tones: f64| {
        let (_, tone, _) = synth_song_moved(40.0, 7, half_tones);
        let bell = |freq, gain| Band {
            kind: Kind::Bell,
            freq,
            gain,
            bw: 1.0,
        };
        Notes::of(&mix(&eq(&tone, &[bell(400.0, -9.0), bell(1500.0, 9.0)]), &breath(&tone)))
    };
    let (_, original, _) = synth_song(40.0, 7);
    let original = Notes::from_bytes(&Notes::of(&original).to_bytes());
    let moved = |half_tones: f64| original.moved(&sung(half_tones));
    for (is, near) in [(3.0, 3.0), (-1.0, -1.0), (15.0, 3.0)] {
        let told = moved(is).unwrap_or_else(|| panic!("nothing about {is}"));
        assert!((told - near).abs() < 0.15, "{told} for {is}");
    }
    assert_eq!([0.0, 0.35, -0.35, 12.0].map(moved), [None; 4], "that is out of tune, or an octave");
    let other = Notes::of(&synth_song(40.0, 8).1);
    assert_eq!(original.moved(&other), None, "other notes are no other key");
    // What is left of the music in the original, and what hums in your room, sounds in the rests too, and that may be most of the song.
    let start = |x: &Audio| Audio(x.0.each_ref().map(|side| [&side[..24 * SR], &vec![0.0; 36 * SR]].concat()));
    let (inst, theirs, _) = synth_song(60.0, 7);
    let (_, yours, _) = synth_song_moved(60.0, 7, 3.0);
    let fan: Vec<f32> = (0..60 * SR).map(|s| 0.003 * (s as f32 * 0.02).sin()).collect();
    let [theirs, yours] = [
        mix(&start(&theirs), &scale(&inst, -30.0)),
        mix(&start(&yours), &Audio([fan.clone(), fan])),
    ]
    .map(|x| Notes::of(&x));
    let told = theirs.moved(&yours);
    assert!(told.is_some_and(|told| (told - 3.0).abs() < 0.15), "{told:?} beside a hum");
    // Rap fits as well in one key as in the next. With every note half an octave higher too, `beside` it, a song fits in two.
    let sings = |notes: [f64; 2], beside: f64| {
        let tone = |hz: f64, s: usize| (std::f64::consts::TAU * hz * s as f64 / SR as f64).sin();
        let both = |s: usize| {
            let hz = notes[s / SR % 2];
            (0.1 * (tone(hz, s) + beside * tone(hz * 2f64.sqrt(), s))) as f32
        };
        let side: Vec<f32> = (0..20 * SR).map(both).collect();
        Notes::of(&Audio([side.clone(), side]))
    };
    assert_eq!(sings([200.0; 2], 0.0).moved(&sings([252.0; 2], 0.0)), None, "rap");
    let two = [200.0, 238.0];
    let higher = two.map(|hz| hz * 1.189_207);
    assert_eq!(
        sings(two, 1.0).moved(&sings(higher, 1.0)),
        None,
        "it is 3 half tones higher, or 3 lower"
    );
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
    // One file picked twice, also as a louder copy with some noise. A quiet singer who only comes in for two seconds is still a singer.
    let copy = mix(&scale(&song, 3.0), &shaped_noise(&mut Rng::new(8), 30.0, 0.0, 0.002));
    let twins = [wrong(&song, &song), wrong(&copy, &song), wrong(&inst, &inst)];
    assert_eq!(twins, [Some(Wrong::Twins); 3]);
    let mut rare = scale(&vocal, -6.0);
    for side in &mut rare.0 {
        side.iter_mut().skip(10 * SR).for_each(|x| *x = 0.0);
    }
    assert_eq!(wrong(&mix(&inst, &rare), &inst), None);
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

    let echoing = Places::from(&with(&[Does::Echo(echo)]));
    let gain = vec![1.0; 41];
    let voice = |places| Voice {
        vocal: &click,
        places,
        gain: &gain,
    };
    let one = sound(&[voice(&echoing)], 1200);
    [(1000, 1.0), (1480, half), (1960, half / 10.0), (1481, 0.0)].map(|(at, level)| near(one.0[0][at], level));
    assert!(one.0[1].iter().all(|&x| x == 0.0), "an echo stays on its side");
    assert_eq!(one.len(), 1000 + 3 * 480 + 1, "it ends where the last repeat is 60 dB down");

    let roomy = Places::from(&with(&[
        Does::Verb(room.clone()),
        Does::Verb(Room {
            decay: 0.4,
            ..room.clone()
        }),
    ]));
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
    let falling = Voice {
        vocal: &steady,
        places: &Places::from(&Chain::usual()),
        gain: &[1.0, 0.0],
    };
    near(sound(&[falling], 0).0[0][MS / 2], 0.5);
}

/// One note held all through a song whose chorus has an EQ, a fader, a reverb and an echo of its own. Each changes at the border and
/// nowhere else, what the sends already have rings on, and nothing clicks. How a whole part reads is in `mixer.rs`.
#[test]
fn a_part_begins_without_a_click_and_its_tail_rings_on() {
    let (inst, tone, lines) = synth_song(40.0, 7);
    let turn = 2.0 * std::f64::consts::PI * 1000.0 / SR as f64;
    let note = |s: usize| (0.1 * (s as f64 * turn).sin() * (s as f64 / SR as f64 / 0.5).min(1.0)) as f32;
    let side: Vec<f32> = (0..tone.len()).map(note).collect();
    let held = Audio([side.clone(), side]);
    let mut rig = rig(&tone, &held, &inst);
    // Both in the middle of a rest, which is longer than a second.
    let borders = [lines[3].1 + 0.5, lines[5].1 + 0.5];
    let part = |start, end, name: &str| Section(start, end, name.into(), 0.0);
    rig.reference.sections = vec![
        part(0.0, borders[0], "Verse"),
        part(borders[0], borders[1], "Chorus"),
        part(borders[1], 40.0, "Verse"),
    ];
    let in_chorus = |block: &mut Block, on, set: serde_json::Value| {
        let set = set.as_object().expect("knobs").clone();
        let part = "Chorus".into();
        block.own = vec![Own {
            part,
            on,
            set,
            auto: Vec::new(),
        }];
    };
    // The sends on in the song, and in its chorus. Both are loud and long.
    let with = |song: bool, chorus: bool| {
        let bell = |gain| Band {
            kind: Kind::Bell,
            freq: 1000.0,
            gain,
            bw: 1.0,
        };
        let mut chain = Chain::usual();
        chain.steps[0].does = Does::Eq { bands: vec![bell(-3.0)] };
        in_chorus(&mut chain.steps[0], None, serde_json::json!({ "bands": [bell(3.0)] }));
        in_chorus(&mut chain.fader, None, serde_json::json!({ "level": 2.0 }));
        let room = Room {
            decay: 1.5,
            send: -6.0,
            ..Room::default()
        };
        let echo = Repeats {
            ms: 400.0,
            level: -6.0,
            feedback: -4.0,
        };
        for (block, does) in chain.sends.iter_mut().zip([Does::Verb(room), Does::Echo(echo)]) {
            (block.does, block.on) = (does, song);
            in_chorus(block, Some(chorus), serde_json::json!({}));
        }
        let voice = Voice {
            vocal: &held,
            places: &rig.places(&chain),
            gain: &rig.play(&chain).gain,
        };
        let mut out = sound(&[voice], held.len());
        out.0.iter_mut().for_each(|side| side.truncate(held.len()));
        out
    };
    let [dry, here, elsewhere, all] = [(false, false), (false, true), (true, false), (true, true)].map(|(song, chorus)| with(song, chorus));

    let at = |seconds: f64| (seconds * SR as f64) as usize;
    let top = |x: &Audio, from: f64| x.0[0][at(from)..at(from) + 10 * MS].iter().fold(0f32, |top, v| top.max(v.abs()));
    for (border, steps) in [(borders[0], [-3.0, 5.0]), (borders[1], [5.0, -3.0])] {
        for (from, level) in [(border - 0.06, steps[0]), (border + 0.05, steps[1])] {
            let said = 2.0 * db(f64::from(top(&dry, from)));
            assert!((said + 20.0 - level).abs() < 0.1, "{said} dB at {from} s, not {level}");
        }
    }
    // The reverb is heard 20 ms after what goes into it, and nothing goes in before the chorus.
    let is_wet = |s: &usize| (here.0[0][*s] - dry.0[0][*s]).abs() > 1e-5;
    let first = (0..dry.len()).find(is_wet).expect("a wet chorus");
    let late = first as f64 / SR as f64 - borders[0] - 0.02;
    assert!((-0.02..0.02).contains(&late), "the chorus is sent {late} s after its border");
    // What the chorus sends and what the rest sends is all there is, so neither loses its tail at a border.
    for s in 0..dry.len() {
        let [dry, here, elsewhere, all] = [&dry, &here, &elsewhere, &all].map(|x| f64::from(x.0[1][s]));
        let lost = here + elsewhere - dry - all;
        assert!(lost.abs() < 1e-5, "{lost} at {} s", s as f64 / SR as f64);
    }
    // Two samples of a steady note say what the next one is, through a reverb and an echo too. A click is what they don't.
    for (name, x) in [("dry", &dry), ("wet in the chorus", &here), ("dry in the chorus", &elsewhere)] {
        for side in &x.0 {
            let off = |w: &[f32]| (f64::from(w[0]) + f64::from(w[2]) - 2.0 * turn.cos() * f64::from(w[1])).abs();
            let click = side[SR..].windows(3).map(off).fold(0.0, f64::max);
            assert!(click < 1e-4, "{name}: a click of {click}");
        }
    }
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
    assert!(hush(&take, &lines, &mut gain));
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
    assert!(
        hush(&bare, &lines, &mut gain) && gain[9500] == 0.0,
        "{} between two lines",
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
