mod common;

use std::borrow::Cow;

use common::*;
use meek_core::align::separate;
use meek_core::chain::{Block, Chain, Does, Fader, Own};
use meek_core::compare::{Band, Fit, Kind, Report, Status, WORTH, analyse, analyse_with, fit_eq};
use meek_core::dsp::{Audio, SR, T};
use meek_core::features::{Profile, Track, profile, track};
use meek_core::finish::{Wanted, Yours, finish};
use meek_core::mixer::{Checked, Comp, Repeats, Rig, Room, Settings, impulse};
use meek_core::music::Music;
use meek_core::sections::{Section, parse};
use meek_core::stats::{db, percentile};
use meek_core::take::Found;
use meek_core::tone::{Mixed, known};
use realfft::RealFftPlanner;
use serde_json::{Value, json};

fn convolve(x: &[f64], ir: &[f32]) -> Vec<f64> {
    let size = (x.len() + ir.len()).next_power_of_two();
    let mut planner = RealFftPlanner::<f64>::new();
    let (fwd, inv) = (planner.plan_fft_forward(size), planner.plan_fft_inverse(size));
    let spectrum = |v: &mut dyn Iterator<Item = f64>| {
        let mut buf: Vec<f64> = v.collect();
        buf.resize(size, 0.0);
        let mut out = fwd.make_output_vec();
        fwd.process(&mut buf, &mut out).expect("fft");
        out
    };
    let (a, b) = (spectrum(&mut x.iter().copied()), spectrum(&mut ir.iter().map(|&v| f64::from(v))));
    let mut prod: Vec<_> = a.iter().zip(&b).map(|(a, b)| a * b).collect();
    prod[0].im = 0.0;
    prod[size / 2].im = 0.0;
    let mut out = vec![0.0; size];
    inv.process(&mut prod, &mut out).expect("ifft");
    out[..x.len()].iter().map(|v| v / size as f64).collect()
}

fn ride(x: &Audio, moves: &[[f64; 3]]) -> Audio {
    let gain = |i: usize| {
        let t = i as f64 / SR as f64;
        let db = moves.iter().rev().find(|m| m[0] <= t && t < m[1]).map_or(0.0, |m| m[2]);
        10f64.powf(db / 20.0) as f32
    };
    Audio(x.0.clone().map(|ch| ch.iter().enumerate().map(|(i, v)| v * gain(i)).collect()))
}

/// What a delay adds. It feeds itself, as they all do: it goes on until nothing is left.
fn feed(x: &Audio, d: &Repeats) -> Audio {
    let step = (d.ms / 1000.0 * SR as f64) as usize;
    let [level, again] = [d.level, d.feedback].map(|v| 10f64.powf(v / 20.0));
    Audio(x.0.clone().map(|ch| {
        let mut wet = vec![0.0; ch.len()];
        for s in step..ch.len() {
            wet[s] = level * f64::from(ch[s - step]) + again * wet[s - step];
        }
        wet.iter().map(|&w| w as f32).collect()
    }))
}

/// Puts the vocal through real effects, the way the page plays them.
fn render<'a>(x: &Audio, chain: impl Into<Cow<'a, Chain>>) -> Audio {
    let chain: Cow<Chain> = chain.into();
    render_in(x, &chain, &[])
}

/// The same with values for parts of the song, which begin at these seconds.
fn render_in(x: &Audio, chain: &Chain, parts: &[(f64, &str)]) -> Audio {
    let there: Vec<Chain> = std::iter::once(None)
        .chain(parts.iter().map(|part| Some(part.1)))
        .map(|part| chain.within(part))
        .collect();
    let place = |s: usize| parts.iter().rposition(|part| part.0 <= s as f64 / SR as f64).map_or(0, |p| p + 1);
    // Goes through each place's own version of a block, and takes from every version what is in its place.
    let through = |x: &Audio, at: &dyn Fn(&Chain) -> Block| -> Audio {
        let versions = there.iter().map(at).map(|b| match b.does.clone() {
            _ if !b.works() => x.clone(),
            Does::Eq { bands } => eq(x, &bands),
            Does::Comp(c) => compress(x, c.threshold, c.ratio),
            Does::Fader(Fader { level, moves }) => scale(&ride(x, &moves), level),
            does => panic!("{does:?} in the line"),
        });
        let versions: Vec<Audio> = versions.collect();
        Audio(std::array::from_fn(|c| (0..x.len()).map(|s| versions[place(s)].0[c][s]).collect()))
    };
    let line = (0..chain.steps.len()).fold(x.clone(), |x, i| through(&x, &|chain: &Chain| chain.steps[i].clone()));
    let dry = through(&line, &|chain: &Chain| chain.fader.clone());
    let mut out = dry.clone();
    for (at, chain) in there.iter().enumerate() {
        let sent = |ch: &Vec<f32>| ch.iter().enumerate().map(|(s, v)| if place(s) == at { *v } else { 0.0 }).collect();
        let sent = Audio(std::array::from_fn(|c| sent(&dry.0[c])));
        for block in chain.sends.iter().filter(|b| b.works()) {
            match &block.does {
                Does::Echo(d) => out = mix(&out, &feed(&sent, d)),
                Does::Verb(room) => {
                    let mono: Vec<f64> = sent.0[0].iter().zip(&sent.0[1]).map(|(l, r)| f64::from(l + r) / 2.0).collect();
                    let g = 10f64.powf(room.send / 20.0);
                    let seed = if block.id == 3 { 0 } else { block.id };
                    for (ch, ir) in out.0.iter_mut().zip(impulse(room, seed)) {
                        ch.iter_mut().zip(convolve(&mono, &ir)).for_each(|(o, w)| *o += (g * w) as f32);
                    }
                }
                does => panic!("{does:?} beside the voice"),
            }
        }
    }
    out
}

struct Case {
    it: Track,
    reference: Profile,
    vocal: Audio,
    rig: Rig,
}

/// A song whose released vocal is `original` of a take, and your vocal, which is `yours` of the same take.
fn case(seed: u64, original: impl Fn(&Audio) -> Audio, yours: impl Fn(&Audio) -> Audio) -> Case {
    let (inst, tone, _) = synth_song(60.0, seed);
    let it = track(&inst, false);
    let dry = mix(&tone, &breath(&tone));
    let s = separate(&mix(&inst, &original(&dry)), &inst, &it).expect("separate");
    let reference = profile(&s.track, &it, s.bleed_db, Some(s.bleed_bands), None).expect("reference");
    against(it, reference, s.track.k, yours(&dry))
}

/// The same, with the original's voice alone to measure, so no backing hides what comes after its words.
fn case_with_stem(seed: u64, original: impl Fn(&Audio) -> Audio) -> Case {
    let (inst, tone, _) = synth_song(60.0, seed);
    let dry = mix(&tone, &breath(&tone));
    stem_case(&inst, &original(&dry), dry)
}

fn stem_case(inst: &Audio, original: &Audio, dry: Audio) -> Case {
    let it = track(inst, false);
    let stem = track(original, true);
    let reference = profile(&stem, &it, -120.0, None, None).expect("reference");
    against(it, reference, stem.k, dry)
}

fn against(it: Track, reference: Profile, original: Vec<f32>, vocal: Audio) -> Case {
    let checked = Checked {
        bleed: -120.0,
        bleed_bands: vec![-120.0; 24],
        lag_ms: 0.0,
        corr: 1.0,
    };
    let voice = track(&vocal, true);
    let gaps = profile(&voice, &it, -120.0, None, Some(&reference)).expect("yours").space.whole;
    let rig = Rig::new(&vocal, voice, it.clone(), original, reference.clone(), checked).with_gaps(gaps);
    Case { it, reference, vocal, rig }
}

impl Case {
    fn read(&self, vocal: &Audio) -> Profile {
        profile(&track(vocal, true), &self.it, -120.0, None, Some(&self.reference)).expect("yours")
    }

    /// What meek says about the vocal once it has really been through the settings, after a check of the vocal as it was.
    fn check<'a>(&self, chain: impl Into<Cow<'a, Chain>>) -> Report {
        let (dry, yours) = (self.read(&self.vocal), self.read(&render(&self.vocal, chain)));
        let has = known(&self.reference, &yours, [(&dry, &self.rig.mixed().expect("mixed"))]);
        analyse_with(&self.reference, &yours, has.as_deref(), None, 0, 0.0, 1.0)
    }
}

fn loud(x: &Audio) -> f64 {
    db(percentile(
        &x.0[0].iter().map(|&v| f64::from(v) * f64::from(v)).collect::<Vec<_>>(),
        99.5,
    ))
}

fn band(kind: Kind, freq: f64, gain: f64) -> Band {
    Band { kind, freq, gain, bw: 1.0 }
}

fn squash(x: &Audio, by: f64, ratio: f64) -> Audio {
    compress(x, loud(x) - by, ratio)
}

fn release(x: &Audio) -> Audio {
    let toned = eq(x, &[band(Kind::Bell, 400.0, -3.0), band(Kind::HighShelf, 8000.0, 3.0)]);
    reverb(&squash(&toned, 12.0, 4.0), 1.4, -12.0, 1, -4.0)
}

/// An EQ and a compressor.
fn toned(x: &Audio) -> Audio {
    squash(&eq(x, &[band(Kind::HighShelf, 5000.0, 5.0)]), 12.0, 4.0)
}

fn bright(x: &Audio) -> Audio {
    let toned = eq(x, &[band(Kind::HighShelf, 5000.0, 5.0), band(Kind::Bell, 2500.0, -4.0)]);
    reverb(&squash(&toned, 15.0, 6.0), 2.4, -9.0, 4, -2.0)
}

/// An echo and a reverb on sends of their own, so the reverb doesn't hear the echo.
fn both_sends(x: &Audio, decay: f64) -> Audio {
    echo_and_reverb(x, [250.0, -8.0, -9.0], decay)
}

fn echo_and_reverb(x: &Audio, echo: [f64; 3], decay: f64) -> Audio {
    let sung = squash(x, 10.0, 3.0);
    mix(&reverb(&sung, decay, -11.0, 1, -4.0), &echoes(&sung, echo))
}

/// A delay without the voice that goes into it.
fn echoes(x: &Audio, [ms, level, feedback]: [f64; 3]) -> Audio {
    let echoed = delay(x, ms / 1000.0, level, feedback);
    Audio(std::array::from_fn(|c| {
        echoed.0[c].iter().zip(&x.0[c]).map(|(a, b)| a - b).collect()
    }))
}

fn echoing(x: &Audio) -> Audio {
    delay(&reverb(&squash(x, 10.0, 3.0), 1.8, -14.0, 3, -3.0), 0.25, -8.0, -9.0)
}

/// Everything a report still asks for.
fn left(r: &Report) -> Vec<String> {
    let rows = r.dynamics.iter().chain(&r.space).filter(|x| x.status == Status::Fix);
    let mut out: Vec<String> = rows.map(|x| format!("{} {:+.1}", x.key, x.diff)).collect();
    if r.delay.status == Status::Fix {
        out.push(format!("delay: {}", r.delay.advice));
    }
    out.extend(
        r.sections
            .iter()
            .filter(|x| x.status == Status::Fix)
            .map(|x| format!("section {} {:+.1}", x.name, x.diff)),
    );
    out.extend(r.rides.iter().map(|x| format!("ride at {:.0} s {:+.1}", x.start, x.db)));
    let bands = r.tone.fit.iter().flat_map(|f| &f.bands);
    out.extend(bands.map(|b| format!("{} {:.0} Hz {:+.1}", b.kind.name(), b.freq, b.gain)));
    out
}

fn widest_gap(a: &Report, b: &Report) -> (&'static str, f64) {
    let rows = |r: &Report| r.dynamics.iter().chain(&r.space).cloned().collect::<Vec<_>>();
    rows(a)
        .iter()
        .zip(&rows(b))
        .filter(|(x, y)| x.status != Status::Unknown && y.status != Status::Unknown)
        .map(|(x, y)| (x.key, (x.yours - y.yours).abs()))
        .fold(("", 0.0), |m, g| if g.1 > m.1 { g } else { m })
}

fn at_once(cases: &[(&str, &(dyn Fn() -> Case + Sync))], look: impl Fn(&str, &Case) + Sync) {
    std::thread::scope(|scope| {
        for (name, make) in cases {
            scope.spawn(|| look(name, &make()));
        }
    });
}

/// A voice with the noise of a room and a microphone, 45 dB under it.
fn hissing(x: &Audio) -> Audio {
    let seconds = x.len() as f64 / SR as f64;
    mix(x, &scale(&shaped_noise(&mut Rng::new(5), seconds, 0.5, 0.1), -50.0))
}

/// A voice with every other syllable this much quieter.
fn jumpy(x: &Audio, by: f64) -> Audio {
    let quiet = 10f64.powf(-by / 20.0) as f32;
    let gain = |i: usize| if (i / (SR / 3)).is_multiple_of(2) { 1.0 } else { quiet };
    Audio(x.0.clone().map(|ch| ch.iter().enumerate().map(|(i, v)| v * gain(i)).collect()))
}

/// A voice whose lines end without an ess, so what a reverb holds on to is darker than the line was.
fn darkening(x: &Audio, phrases: &[(f64, f64)]) -> Audio {
    let dark = eq(x, &[band(Kind::HighShelf, 4000.0, -12.0)]);
    let mut out = x.clone();
    for &(_, end) in phrases {
        let [from, to] = [end - 1.0, end + 1.0].map(|t| ((t * SR as f64) as usize).min(x.len()));
        for (o, d) in out.0.iter_mut().zip(&dark.0) {
            o[from..to].copy_from_slice(&d[from..to]);
        }
    }
    out
}

/// A voice in one ear only: a reverb, which hears both together, gets half of it.
fn one_ear(x: &Audio) -> Audio {
    Audio([x.0[0].clone(), vec![0.0; x.len()]])
}

#[test]
fn a_prediction_is_what_a_real_render_measures() {
    let c = case(7, release, |x| scale(x, 2.5));
    let peak = loud(&c.vocal);
    let tries = [
        Settings {
            eq: vec![band(Kind::HighShelf, 5000.0, 6.0), band(Kind::Bell, 700.0, -5.0)],
            level: -4.0,
            moves: vec![[10.0, 25.0, 3.0]],
            ..Settings::default()
        },
        Settings {
            comp: Some(Comp {
                threshold: peak - 10.0,
                ratio: 4.0,
            }),
            ..Settings::default()
        },
        Settings {
            room: Some(Room {
                decay: 1.4,
                send: -12.0,
                high_cut: 6500.0,
                low_cut: 200.0,
                width: 0.6,
            }),
            ..Settings::default()
        },
        Settings {
            delay: Some(Repeats {
                ms: 380.0,
                level: -10.0,
                feedback: -6.0,
            }),
            ..Settings::default()
        },
    ];
    let compare = |c: &Case, s: &Settings| {
        let (predicted, real) = (c.rig.report(s).expect("report"), c.check(s));
        let gap = widest_gap(&predicted, &real);
        assert!(gap.1 < 0.6, "{gap:?} with {s:?}");
        assert!((predicted.level - real.level).abs() < 0.1, "{} {}", predicted.level, real.level);
    };
    std::thread::scope(|scope| {
        for s in &tries {
            scope.spawn(|| compare(&c, s));
        }
        scope.spawn(|| compare(&case(7, release, one_ear), &tries[2]));
    });
}

/// How the recipe reads, in the steps its numbers have on the screen.
fn recipe_of(s: &Settings) -> String {
    let bands = s.eq.iter().map(|b| format!("{} {:.0} Hz {:+.1}, ", b.kind.name(), b.freq, b.gain));
    let comp = s.comp.iter().map(|c| format!("comp {:.1} dB {:.0}:1, ", c.threshold, c.ratio));
    let room = s.room.iter().map(|r| {
        let (send, high, low, width) = (r.send, r.high_cut, r.low_cut, 100.0 * r.width);
        format!("verb {:.2} s {send:.1} dB {high:.0} to {low:.0} Hz {width:.0} %, ", r.decay)
    });
    let delay = s
        .delay
        .iter()
        .map(|d| format!("echo {:.0} ms {:.1} dB {:.1} dB, ", d.ms, d.level, d.feedback));
    let moves = s.moves.iter().map(|m| format!(", {:.0} to {:.0} s {:+.1}", m[0], m[1], m[2]));
    let before: String = bands.chain(comp).chain(room).chain(delay).collect();
    before + &format!("fader {:+.1}", s.level) + &moves.collect::<String>()
}

/// Every reading of a vocal through some settings, then how far its gain goes down at most and on average, all in dB, s or ms.
fn readings_of(rig: &Rig, s: &Settings) -> Vec<f64> {
    let r = rig.report(s).expect("report");
    let mut out: Vec<f64> = r.dynamics.iter().chain(&r.space).map(|x| x.yours).collect();
    out.extend(r.delay.yours.iter().flat_map(|e| [e.ms, e.level, e.feedback]));
    let gain: Vec<f64> = rig.play(s).gain.iter().map(|&g| 2.0 * db(f64::from(g))).collect();
    out.extend([
        gain.iter().copied().fold(0.0, f64::min),
        gain.iter().sum::<f64>() / gain.len() as f64,
    ]);
    out
}

/// The page, the program and every saved song count on these five as they are. The numbers are from before a chain could have
/// more than them, on 25 December 2026. Computers only differ in digits that nobody sees. Two recipes are newer. The second song's
/// original went through a compressor and has an echo every 250 ms. meek read 500 and set no compressor, and then your quiet words
/// sank into the music. Its reverb is now 1.4 s long, as it was made, and was 1.3. And since 26 December the first song's EQ goes
/// 0.4 of the way, so it asks for +1.3 where it asked for +4.0. The compressor hears that, and the fader makes up for it.
#[test]
fn the_five_blocks_read_as_they_did() {
    let uneven = |x: &Audio| ride(&scale(x, -4.0), &[[0.0, 20.0, -3.0], [30.0, 34.0, 4.0]]);
    let wet = |x: &Audio| both_sends(&squash(x, 12.0, 4.0), 1.4);
    let all = |c: &Case| Settings {
        eq: vec![band(Kind::HighShelf, 5000.0, 5.0), band(Kind::Bell, 700.0, -3.0)],
        comp: Some(Comp {
            threshold: loud(&c.vocal) - 14.0,
            ratio: 4.0,
        }),
        room: Some(Room {
            decay: 1.4,
            send: -12.0,
            high_cut: 6500.0,
            low_cut: 200.0,
            width: 0.7,
        }),
        delay: Some(Repeats {
            ms: 380.0,
            level: -12.0,
            feedback: -7.0,
        }),
        level: 2.0,
        moves: vec![[10.0, 25.0, 3.0]],
    };
    // Untouched, with the recipe, then with all five on.
    let none = f64::NAN;
    let first = (
        "bell 16000 Hz +1.3, comp -36.0 dB 2:1, verb 1.25 s -11.0 dB 5900 to 20 Hz 100 %, fader +6.7, 0 to 18 s +1.5, 29 to 33 s -1.5",
        [
            vec![
                -5.5576, 3.3742, 2.8769, -6.2685, -7.1519, -60.0, none, none, none, -60.0, -60.0, 0.0, 0.0,
            ],
            vec![
                -5.0957, 1.1120, 1.5597, -4.1557, -10.3049, -21.9330, 1.2496, -3.0850, 0.4638, 0.0, -14.5462, -11.5429, -3.8167,
            ],
            vec![
                -7.2711, 2.8216, 1.3030, -6.3233, -8.3651, -10.9861, 3.2500, 0.0381, 0.0651, -17.6446, -18.6862, 380.0, -11.9969, -7.3818,
                -8.7072, -1.7855,
            ],
        ],
    );
    let second = (
        "comp -26.5 dB 10:1, verb 1.40 s -10.5 dB 7000 to 200 Hz 100 %, echo 250 ms -10.0 dB -9.0 dB, fader +1.6",
        [
            vec![
                -1.4088, 1.2988, 2.8862, -0.3181, -6.6832, -60.0, none, none, none, -60.0, -60.0, 0.0, 0.0,
            ],
            vec![
                -6.9057, 0.9801, 2.8834, -13.2603, -13.4238, -19.7656, 1.6585, 0.0835, -0.0191, -13.3379, -15.2420, 250.0, -10.5217,
                -9.1844, -9.4055, -4.7403,
            ],
            vec![
                -3.6749, 4.0434, 3.7829, -9.8352, -3.5924, -16.7402, 3.8010, 0.1867, 0.0937, -21.8891, -18.5208, 380.0, -11.9450, -7.1091,
                -6.1164, -2.1918,
            ],
        ],
    );
    let look = |c: Case, (words, numbers): (&str, [Vec<f64>; 3])| {
        let recipe = c.rig.targets().expect("targets");
        assert_eq!(recipe_of(&recipe), words);
        for (s, before) in [Settings::default(), recipe, all(&c)].iter().zip(numbers) {
            let now = readings_of(&c.rig, s);
            let same = |(a, b): (&f64, &f64)| (a - b).abs() < 0.001 || (a.is_nan() && b.is_nan());
            assert!(
                now.len() == before.len() && now.iter().zip(&before).all(same),
                "{s:?}\n{now:.4?} and it was\n{before:.4?}"
            );
        }
    };
    std::thread::scope(|scope| {
        scope.spawn(|| look(case(9, release, uneven), first));
        look(case_with_stem(21, wet), second);
    });
}

fn block(id: u32, does: Does) -> Block {
    Block {
        id,
        on: true,
        lock: false,
        does,
        own: Vec::new(),
    }
}

fn echo_of(ms: f64, level: f64, feedback: f64) -> Does {
    Does::Echo(Repeats { ms, level, feedback })
}

/// `eq | comp | eq | comp` with two reverbs and two echoes beside it, then what a match makes of such chains. Each compressor
/// hears what is before it and nothing else, and two echoes that come at the same time are one sound.
#[test]
fn a_longer_chain_sounds_as_it_reads_and_a_match_keeps_to_what_is_open() {
    let c = case(7, release, |x| jumpy(x, 4.0));
    let peak = loud(&c.vocal);
    let comp = |by: f64, ratio: f64| {
        let threshold = peak - by;
        Does::Comp(Comp { threshold, ratio })
    };
    let bell = |gain: f64| Does::Eq {
        bands: vec![band(Kind::Bell, 500.0, gain)],
    };
    let verb = |decay: f64, send: f64| {
        let usual = Room::default();
        Does::Verb(Room { decay, send, ..usual })
    };
    let mut chain = Chain::usual();
    chain.steps = vec![
        block(1, bell(-8.0)),
        block(2, comp(10.0, 1.5)),
        block(6, bell(6.0)),
        block(7, comp(10.0, 4.0)),
    ];
    let agree = |chain: &Chain| {
        let (said, real) = (c.rig.report(chain).expect("report"), c.check(chain));
        let gap = widest_gap(&said, &real);
        assert!(gap.1 < 0.6, "{gap:?} with {chain:?}");
        assert!((said.level - real.level).abs() < 0.1, "{} {}", said.level, real.level);
        left(&said)
    };
    let set = |chain: &Chain, id: u32| chain.block(id).expect("a block").clone();
    let mut wet = chain.clone();
    wet.sends = vec![
        block(3, verb(0.6, -20.0)),
        block(4, echo_of(380.0, -12.0, -6.0)),
        block(8, verb(2.4, -20.0)),
        block(9, echo_of(380.0, -12.0, -20.0)),
    ];
    agree(&wet);

    // Two open compressors share the work, and of two EQs the last one is set.
    let matched = c.rig.matched(&chain, None).expect("matched");
    assert_eq!(agree(&matched), Vec::<String>::new(), "{matched:?}");
    assert_eq!(set(&matched, 1), set(&chain, 1));
    assert_eq!(set(&matched, 2).does, set(&matched, 7).does);
    assert!(set(&matched, 2).works());
    // A locked one keeps what it does, and the open one does the rest.
    chain.steps[1].lock = true;
    let matched = c.rig.matched(&chain, None).expect("matched");
    assert_eq!(agree(&matched), Vec::<String>::new(), "{matched:?}");
    assert_eq!(set(&matched, 2), set(&chain, 2));
    assert_ne!(set(&matched, 7), set(&chain, 7));
    // One that someone switched off stays off as it is, and nothing is set in its place.
    chain.steps[3].on = false;
    let matched = c.rig.matched(&chain, None).expect("matched");
    assert_eq!([set(&matched, 2), set(&matched, 7)], [set(&chain, 2), set(&chain, 7)]);
    let report = c.rig.report(&matched).expect("report");
    assert!(left(&report).iter().any(|x| x.starts_with("micro")), "{matched:?}");

    // Wherever the knobs that it sets stood before, a match ends at the same place.
    let c = case_with_stem(21, echoing);
    let matched = |chain: &Chain| c.rig.matched(chain, None).expect("matched");
    let turned = [
        block(2, comp(25.0, 8.0)),
        block(3, verb(3.0, -4.0)),
        block(4, echo_of(200.0, -6.0, -3.0)),
    ];
    let turned = turned.into_iter().fold(Chain::usual(), Chain::with);
    let working = |chain: &Chain| chain.blocks().filter(|b| b.works()).cloned().collect::<Vec<_>>();
    assert_eq!(working(&matched(&turned)), working(&matched(&Chain::usual())));
    // This original echoes after 250 ms, at -9 dB. An open echo adds what a locked one leaves of that, at the very time of that one,
    // and rests if it leaves nothing. A locked one that comes at another time changes nothing.
    for (ms, level, adds) in [
        (252.0, -14.0, Some((252.0, -17.0))),
        (250.0, -8.0, None),
        (261.0, -8.0, None),
        (400.0, -8.0, Some((250.0, -9.0))),
    ] {
        let mut chain = Chain::usual();
        let locked = block(6, echo_of(ms, level, -9.0));
        chain.sends.insert(0, Block { lock: true, ..locked });
        let matched = matched(&chain);
        assert_eq!(set(&matched, 6), set(&chain, 6));
        let open = set(&matched, 4);
        let right = match (&open.does, adds) {
            (Does::Echo(d), Some((ms, level))) => (d.ms - ms).abs() < 1.0 && (d.level - level).abs() < 1.6,
            _ => !open.works(),
        };
        assert!(right, "beside {ms} ms at {level} dB: {open:?}");
    }
}

fn own(part: &str, on: Option<bool>, set: Value) -> Own {
    Own {
        part: part.into(),
        on,
        set: set.as_object().expect("knobs").clone(),
        auto: Vec::new(),
    }
}

/// A chorus that was sung into a dull microphone. Its EQ goes by its own lines, and what an EQ does in only some parts counts for
/// the lines that are there.
#[test]
fn an_eq_in_a_part_goes_by_that_part() {
    let shelf = |gain: f64| band(Kind::HighShelf, 3000.0, gain);
    let song = turns("Chorus", &[3, 7, 10], false, &|x, _| x.clone(), &|x, within| {
        mix(&within(x, false), &eq(&within(x, true), &[shelf(-12.0)]))
    });
    let (rig, usual) = (&song.case.rig, Chain::usual());
    let id = usual.steps.iter().find(|b| matches!(b.does, Does::Eq { .. })).expect("an EQ").id;
    let asked = |part: &str, chain: &Chain| {
        let report = rig.within(part).expect("a part").report(chain).expect("a report");
        report.tone.fit.expect("a tone").bands
    };
    assert_eq!(asked("Verse", &usual), []);
    assert!(
        asked("Chorus", &usual).iter().any(|b| b.gain > 3.0),
        "{:?}",
        asked("Chorus", &usual)
    );
    let set = rig.solve(&usual, id, Some("Chorus")).expect("an EQ of its own");
    let mended = usual.clone().with(set);
    assert_eq!([asked("Verse", &mended), asked("Chorus", &mended)], [vec![], vec![]]);

    // The same EQ in every part is the song's, also where it goes far too far.
    let bands = vec![shelf(10.0)];
    let everywhere = usual.clone().with(Block {
        does: Does::Eq { bands: bands.clone() },
        ..usual.block(id).expect("an EQ").clone()
    });
    let by_part = usual.clone().with(Block {
        own: ["Verse", "Chorus"].map(|part| own(part, None, json!({ "bands": bands }))).to_vec(),
        ..usual.block(id).expect("an EQ").clone()
    });
    let fit = |chain: &Chain| rig.report(chain).expect("a report").tone.fit.expect("a tone").bands;
    assert_eq!(fit(&by_part), fit(&everywhere));
    assert_ne!(fit(&by_part), fit(&usual));
}

/// An EQ, a compressor, a reverb and a fader with values of their own in one part, and an echo that is on in the other alone. Both
/// borders are inside a line, which stays whole with the part that has most of it.
#[test]
fn a_part_sounds_as_it_reads() {
    let mut c = case(7, release, Audio::clone);
    let (.., lines) = synth_song(60.0, 7);
    let (early, late) = (lines[4], lines[9]);
    let borders = [early.0 + 0.75 * (early.1 - early.0), late.0 + 0.25 * (late.1 - late.0)];
    let part = |start: f64, end: f64, name: &str| Section(start, end, name.into(), 0.0);
    let sections = vec![
        part(0.0, borders[0], "Verse"),
        part(borders[0], borders[1], "Chorus"),
        part(borders[1], 60.0, "Verse"),
    ];
    (c.reference.sections, c.rig.reference.sections) = (sections.clone(), sections);
    let parts = [(0.0, "Verse"), (early.1 + 0.2, "Chorus"), (late.0 - 0.2, "Verse")];

    let peak = loud(&c.vocal);
    let shelf = json!({ "bands": [band(Kind::HighShelf, 5000.0, 6.0)] });
    let bell = Does::Eq {
        bands: vec![band(Kind::Bell, 500.0, -6.0)],
    };
    let comp = Does::Comp(Comp {
        threshold: peak - 8.0,
        ratio: 4.0,
    });
    let small = Room {
        decay: 0.8,
        send: -20.0,
        ..Room::default()
    };
    let fader = Does::Fader(Fader {
        level: 1.0,
        moves: vec![[4.0, 9.0, 3.0]],
    });
    let with = |block: Block, own: Own| Block { own: vec![own], ..block };
    let chain = Chain {
        steps: vec![
            with(block(1, bell), own("Chorus", None, shelf)),
            with(block(2, comp), own("Verse", None, json!({ "threshold": peak - 18.0 }))),
        ],
        sends: vec![
            with(
                block(3, Does::Verb(small)),
                own("Chorus", None, json!({ "decay": 2.4, "send": -8.0 })),
            ),
            Block {
                on: false,
                ..with(block(4, echo_of(380.0, -10.0, -6.0)), own("Verse", Some(true), json!({})))
            },
        ],
        fader: with(block(5, fader), own("Chorus", None, json!({ "level": 5.0 }))),
    };
    chain.check().expect("a chain that fits");
    let heard = render_in(&c.vocal, &chain, &parts);
    let real = against(c.it.clone(), c.reference.clone(), c.rig.original.clone(), heard).rig;
    let agree = |name: &str, said: &Report, real: &Report| {
        let gap = widest_gap(said, real);
        assert!(gap.1 < 0.8, "{name}: {gap:?}");
        assert_eq!((said.phrases.len(), said.missing.len()), (real.total, 0), "{name}");
        // An echo that sounds into a line adds to it or takes away, and meek reckons with neither. That is up to 0.6 dB here, with
        // the same values all through the song too. A line that changes its sound halfway is much further off.
        for (a, b) in said.phrases.iter().zip(&real.phrases) {
            let off = (a.yours + said.level) - (b.yours + real.level);
            assert!(off.abs() < 0.7, "{name}: {off} at {} s", a.start);
        }
    };
    let bare = Settings::default();
    agree("the song", &c.rig.report(&chain).expect("said"), &real.report(&bare).expect("real"));
    let tails = ["Verse", "Chorus"].map(|part| {
        let of = |rig: &Rig, chain: &Chain| rig.within(part).expect("a part").report(chain).expect("report");
        let (said, real) = (of(&c.rig, &chain), of(&real, &Chain::from(&bare)));
        agree(part, &said, &real);
        said.space.iter().find(|row| row.key == "tail_rt60").expect("a row").yours
    });
    assert!(tails[1] > 1.8, "{tails:?}");

    // With the song's own values in a part, nothing changes at all.
    let mut alike = chain.clone();
    for block in alike.steps.iter_mut().chain(&mut alike.sends).chain([&mut alike.fader]) {
        block.own = vec![own("Verse", None, json!({}))];
    }
    let [with, without] = [alike.clone(), alike.within(None)].map(|chain| c.rig.play(&chain));
    assert!(with.track.k == without.track.k && with.track.side == without.track.side && with.gain == without.gain);
}

/// A song that goes from a verse to another part and back, each time in the rest before one of the lines `from`.
struct Turns {
    case: Case,
    parts: Vec<(f64, &'static str)>,
}

/// What a sound is in the verse, with `false`, or in the other part.
type Within<'a> = &'a dyn Fn(&Audio, bool) -> Audio;
type Mixing<'a> = dyn Fn(&Audio, Within) -> Audio + Sync + 'a;

/// `original` and `yours` are two mixes of one take. The original comes as a whole mix, or as its voice alone.
fn turns(other: &'static str, from: &[usize], is_mixed: bool, original: &Mixing<'_>, yours: &Mixing<'_>) -> Turns {
    let (inst, tone, lines) = synth_song(60.0, 7);
    let it = track(&inst, false);
    let dry = mix(&tone, &breath(&tone));
    let starts = std::iter::once(0.0).chain(from.iter().map(|&line| lines[line].0 - 0.4));
    let parts: Vec<(f64, &str)> = starts.zip(["Verse", other].into_iter().cycle()).collect();
    let within = |x: &Audio, is_other: bool| {
        let name = if is_other { other } else { "Verse" };
        let here = |s: &usize| {
            parts
                .iter()
                .rfind(|part| part.0 <= *s as f64 / SR as f64)
                .is_some_and(|part| part.1 == name)
        };
        let gate = |ch: &Vec<f32>| (0..ch.len()).map(|s| if here(&s) { ch[s] } else { 0.0 }).collect();
        Audio(std::array::from_fn(|c| gate(&x.0[c])))
    };
    let released = original(&dry, &within);
    let (stem, mut reference) = if is_mixed {
        let s = separate(&mix(&inst, &released), &inst, &it).expect("separate");
        let reference = profile(&s.track, &it, s.bleed_db, Some(s.bleed_bands), None);
        (s.track, reference.expect("reference"))
    } else {
        let stem = track(&released, true);
        let reference = profile(&stem, &it, -120.0, None, None).expect("reference");
        (stem, reference)
    };
    let ends = parts.iter().skip(1).map(|part| part.0).chain([60.0]);
    reference.sections = parts
        .iter()
        .zip(ends)
        .map(|(part, end)| Section(part.0, end, part.1.into(), 0.0))
        .collect();
    let case = against(it, reference, stem.k, scale(&yours(&dry, &within), -2.0));
    Turns { case, parts }
}

impl Turns {
    fn matched(&self, chain: &Chain) -> Chain {
        self.case.rig.matched_by_part(chain).expect("a match")
    }

    /// A finished song is judged the same way: an echo at another time in one part is named, and the right one isn't.
    fn says_what_is_off_in_a_part(&self, chain: &Chain) {
        let (inst, ..) = synth_song(60.0, 7);
        let mut chain = chain.clone();
        let off = |chain: &Chain| {
            let done = finish(Wanted {
                rig: &self.case.rig,
                vocal: &self.case.vocal,
                inst: &inst,
                music: &Music::at(0.0),
                goal: -20.0,
                chain: chain.clone(),
                yours: Yours::default(),
                file: &Found::default(),
            });
            done.expect("a song").off
        };
        chain.steps.iter_mut().chain(&mut chain.sends).for_each(|block| block.lock = true);
        let right = off(&chain);
        let echo = chain.sends.iter_mut().find(|block| block.id == 4).expect("an echo");
        echo.own.iter_mut().for_each(|own| drop(own.set.insert("ms".into(), json!(400.0))));
        let wrong = off(&chain);
        let named = [&right, &wrong].map(|off| off.iter().any(|line| line == "delay"));
        assert_eq!(named, [false, true], "{right:?}, and {wrong:?}");
    }

    /// What is left to do in a part once your vocal has really been through the chain.
    fn left_in(&self, chain: &Chain, part: &str) -> Vec<String> {
        let c = &self.case;
        let heard = render_in(&c.vocal, chain, &self.parts);
        let real = against(c.it.clone(), c.reference.clone(), c.rig.original.clone(), heard).rig;
        let report = real.within(part).expect("a part").report(&Settings::default()).expect("a report");
        let rows = report.space.iter().filter(|x| x.status == Status::Fix && x.key.starts_with("tail"));
        rows.map(|x| format!("{} {:+.1}", x.key, x.diff)).collect()
    }
}

/// A reverb, or an echo, that is another one in part of the original comes out in that part alone, with the song's own beside it.
#[test]
fn a_wet_chorus_gets_a_reverb_of_its_own() {
    // Decay and amount of the reverb, in the verse and in the other part.
    fn rooms(verse: Option<[f64; 2]>, other: [f64; 2]) -> impl Fn(&Audio, Within) -> Audio + Sync {
        move |x, within| {
            let y = toned(x);
            let wet = |x: Audio, [decay, send]: [f64; 2]| reverb(&x, decay, send, 1, -4.0);
            let verse = verse.map_or(within(&y, false), |room| wet(within(&y, false), room));
            mix(&verse, &wet(within(&y, true), other))
        }
    }
    let wet = rooms(Some([1.4, -24.0]), [2.2, -7.0]);
    // Some of the music stays in the voice, because it isn't quite the off-vocal's. It is as loud as the verse's reverb.
    let hidden: &Mixing<'_> = &|x, within| {
        let (music, ..) = synth_song(60.0, 7);
        let late = |ch: &Vec<f32>| [vec![0.0; 7 * SR / 1000], ch[..ch.len() - 7 * SR / 1000].to_vec()].concat();
        mix(&wet(x, within), &scale(&Audio(music.0.each_ref().map(late)), -32.0))
    };
    let echo: &Mixing<'_> = &|x, within| {
        let y = toned(x);
        mix(&reverb(&y, 1.2, -14.0, 1, -4.0), &echoes(&within(&y, true), [250.0, -9.0, -6.0]))
    };
    let same: &Mixing<'_> = &|x, _| x.clone();
    let quarters = [3, 7, 10];
    let faint = rooms(Some([1.4, -28.0]), [1.6, -12.0]);
    let long = rooms(None, [4.0, -5.0]);
    let short = rooms(None, [2.0, -5.0]);
    // What each part should get from which block: how loud and how long, or how loud and after which time. And by how much either
    // may be off, in dB and as a share.
    type Want = (&'static str, u32, [f64; 2], [f64; 2]);
    type Song<'a> = (&'static str, &'a [usize], bool, &'a Mixing<'a>, Vec<Want>);
    let off = |part: &'static str, id: u32| (part, id, [-40.0, 1.0], [1.0, f64::INFINITY]);
    let wet_chorus: Vec<Want> = vec![("Chorus", 3, [-7.0, 2.2], [2.6, 0.25]), ("Verse", 3, [-24.0, 1.4], [3.1, 9.0])];
    let echo_in = |part: &'static str| vec![(part, 4, [-9.0, 250.0], [3.1, 0.05]), off("Verse", 4)];
    let songs: [Song; 7] = [
        ("Chorus", &quarters, false, &wet, wet_chorus.clone()),
        ("Chorus", &quarters, true, hidden, wet_chorus),
        // So little that a song would do without it. Beside such a chorus it is far from none.
        (
            "Chorus",
            &quarters,
            false,
            &faint,
            vec![("Chorus", 3, [-12.0, 1.6], [2.6, 0.25]), ("Verse", 3, [-28.0, 1.4], [3.1, 9.0])],
        ),
        ("Chorus", &quarters, false, echo, echo_in("Chorus")),
        // The song as a whole doesn't show this one.
        ("Bridge", &[5, 9], false, echo, echo_in("Bridge")),
        // This one goes on into the next line, so there is hardly a rest to hear it in.
        (
            "Bridge",
            &[5, 9],
            false,
            &long,
            vec![("Bridge", 3, [-5.0, 4.0], [3.0, 0.4]), off("Verse", 3)],
        ),
        // One line says too little.
        ("Bridge", &[5, 6], false, &short, vec![off("Verse", 3), off("Bridge", 3)]),
    ];
    std::thread::scope(|scope| {
        for (n, (other, from, is_mixed, original, wanted)) in songs.into_iter().enumerate() {
            scope.spawn(move || {
                let song = turns(other, from, is_mixed, original, same);
                let chain = song.matched(&Chain::usual());
                let has_echo = wanted.iter().any(|want| want.1 == 4);
                for (part, id, want, by) in wanted {
                    let got = match chain.within(Some(part)).block(id).map(|b| b.does.clone()) {
                        Some(Does::Verb(room)) => [room.send, room.decay],
                        Some(Does::Echo(echo)) => [echo.level, echo.ms],
                        other => panic!("{other:?}"),
                    };
                    assert!(
                        (got[0] - want[0]).abs() < by[0] && (got[1] / want[1] - 1.0).abs() < by[1],
                        "{n}, {part}: {got:?}"
                    );
                }
                for part in ["Verse", other].into_iter().filter(|_| chain.has_own()) {
                    assert_eq!(song.left_in(&chain, part), Vec::<String>::new(), "{n}, {part}: {chain:?}");
                }
                // The song's word on the echo is about the part that has one. Over all the lines there would hardly be any.
                let delay = song.case.rig.report(&chain).expect("a report").delay;
                let heard = [delay.orig, delay.yours].map(|echo| echo.is_some());
                assert_eq!((delay.status, heard), (Status::Ok, [has_echo; 2]), "{n}: {}", delay.advice);
                assert_eq!(song.matched(&chain), chain, "a second match changes nothing");
                if n == 4 {
                    song.says_what_is_off_in_a_part(&chain);
                }
                assert!(!song.case.rig.matched(&Chain::usual(), None).expect("a match").has_own());
            });
        }
    });
}

/// By the numbers, a singer who changes and a mix that does are much the same. So nothing but a reverb or an echo that is another
/// one gives a part values of its own.
#[test]
fn a_singer_who_changes_gets_no_other_reverb() {
    let mixed = |x: &Audio| reverb(&toned(x), 1.4, -11.0, 1, -4.0);
    let doubled = |x: &Audio| {
        let late = |ms: usize| [vec![0.0; ms * SR / 1000], x.0[0][..x.len() - ms * SR / 1000].to_vec()].concat();
        mix(x, &scale(&Audio([late(18), late(29)]), -5.0))
    };
    let breathing = |x: &Audio| {
        let seconds = x.len() as f64 / SR as f64;
        mix(x, &scale(&shaped_noise(&mut Rng::new(31), seconds, 0.5, 0.1), -22.0))
    };
    let brighter = |x: &Audio| eq(x, &[band(Kind::HighShelf, 3000.0, 7.0)]);
    type Sung<'a> = &'a (dyn Fn(&Audio) -> Audio + Sync);
    let sings: [(&str, Sung); 4] = [
        ("louder", &|x| scale(x, 7.0)),
        ("brighter", &brighter),
        ("doubled", &doubled),
        ("breathing", &breathing),
    ];
    std::thread::scope(|scope| {
        // Where your breath fills the rests, a drier verse seems to want no reverb at all. That would leave it far too narrow, so it
        // gets nothing.
        scope.spawn(|| {
            let wet_chorus: &Mixing<'_> = &|x, within| {
                let y = toned(x);
                mix(
                    &reverb(&within(&y, false), 1.2, -24.0, 1, -4.0),
                    &reverb(&within(&y, true), 2.2, -7.0, 1, -4.0),
                )
            };
            let yours: &Mixing<'_> = &|x, within| mix(&within(&breathing(x), false), &within(x, true));
            let chain = turns("Chorus", &[3, 7, 10], false, wet_chorus, yours).matched(&Chain::usual());
            assert!(!chain.has_own(), "{chain:?}");
        });
        for (name, change) in sings {
            scope.spawn(move || {
                let changing: &Mixing<'_> = &|x, within| mix(&within(x, false), &within(&change(x), true));
                let released: &Mixing<'_> = &|x, _| mixed(x);
                let steady: &Mixing<'_> = &|x, _| x.clone();
                let theirs: &Mixing<'_> = &|x, within| mixed(&changing(x, within));
                for (whose, original, yours) in [("yours", released, changing), ("the original", theirs, steady)] {
                    let song = turns("Chorus", &[3, 7, 10], false, original, yours);
                    let as_ever = song.case.rig.matched(&Chain::usual(), None).expect("a match");
                    assert_eq!(song.matched(&Chain::usual()), as_ever, "{whose} is {name} in the chorus");
                }
                // The compressor of one part doesn't hear the others.
                if name == "louder" {
                    let verse = |yours| {
                        let rig = turns("Chorus", &[3, 7, 10], false, released, yours).case.rig;
                        let set = rig.matched(&Chain::usual(), Some("Verse")).expect("a match").within(Some("Verse"));
                        set.block(2).expect("a compressor").clone()
                    };
                    let as_ever = verse(steady);
                    assert!(as_ever.works());
                    assert_eq!(verse(changing), as_ever);
                }
            });
        }
    });
}

/// Whatever someone set in a part is theirs, and a match works around it. Asking for a part sets everything that is open there, and
/// nothing else.
#[test]
fn what_you_set_in_a_part_stays() {
    let song = turns(
        "Chorus",
        &[3, 7, 10],
        false,
        &|x, within| {
            let y = toned(x);
            mix(
                &scale(&reverb(&within(&y, false), 1.4, -24.0, 1, -4.0), -4.0),
                &reverb(&within(&y, true), 2.2, -7.0, 1, -4.0),
            )
        },
        &|x, _| x.clone(),
    );
    let rig = &song.case.rig;
    let set = |chain: &Chain, id: u32| chain.block(id).expect("a block").clone();
    let with = |chain: &Chain, id: u32, change: &dyn Fn(&mut Block)| {
        let mut block = set(chain, id);
        change(&mut block);
        chain.clone().with(block)
    };
    let usual = Chain::usual();
    let first = song.matched(&usual);
    let given = set(&first, 3).own.pop().expect("values of its own");
    let part = given.part.as_str();
    let other = if part == "Verse" { "Chorus" } else { "Verse" };
    assert_eq!(set(&first, 3).own.len(), 1);
    assert_eq!(given.auto, given.set.keys().cloned().collect::<Vec<_>>());
    // What it got by itself goes with the song's, so a match sets it anew even if nobody asks for values in parts.
    assert_eq!(rig.matched(&first, None).expect("a match"), first);
    // Also where it no longer fits, as after a match of another take.
    let old = with(&first, 3, &|b| {
        b.own[0].set.insert("send".into(), json!(-30.0));
    });
    assert_eq!(rig.matched(&old, None).expect("a match"), first);

    // How much of it there is: then meek gives that block nothing there, and the song goes by the rest.
    let yours = |knobs: Value| own(part, None, knobs);
    let by_hand = with(&usual, 3, &|b| b.own = vec![yours(json!({ "send": -15.0 }))]);
    let matched = song.matched(&by_hand);
    assert_eq!(set(&matched, 3).own, set(&by_hand, 3).own);
    assert_eq!(set(&matched, 3).does, set(&first, 3).does);
    // Another knob of it: the part gets the rest around that.
    let wide = with(&usual, 3, &|b| b.own = vec![yours(json!({ "width": 0.4, "decay": 1.0 }))]);
    let matched = song.matched(&wide);
    let there = set(&matched, 3).own.pop().expect("values of its own");
    assert_eq!((&there.set["width"], &there.set["decay"]), (&json!(0.4), &json!(1.0)));
    assert!(
        there.auto.contains(&"send".into()) && !there.auto.contains(&"width".into()),
        "{there:?}"
    );
    assert_eq!(song.matched(&matched), matched);
    // A knob that you turn after a match is yours from then on, and the others still go with the next one.
    let turned = with(&first, 3, &|b| {
        b.own[0].set.insert("send".into(), json!(-15.0));
        b.own[0].auto.retain(|knob| knob != "send");
    });
    assert_eq!(song.matched(&turned), song.matched(&by_hand));
    // Nothing is set where a block is locked, or off.
    let locked = with(&first, 3, &|b| b.lock = true);
    assert_eq!(set(&song.matched(&locked), 3), set(&locked, 3));
    let off = with(&usual, 3, &|b| b.own = vec![own(part, Some(false), json!({}))]);
    assert_eq!(set(&song.matched(&off), 3).own, set(&off, 3).own);
    // One that is on in a part alone is set for that part, as the block's own values.
    let alone = with(&usual, 3, &|b| {
        b.on = false;
        b.own = vec![own(part, Some(true), json!({}))];
    });
    let matched = song.matched(&alone);
    assert_eq!((set(&matched, 3).on, set(&matched, 3).own), (false, set(&alone, 3).own));
    let send = |chain: &Chain, part: &str| match &set(&chain.within(Some(part)), 3).does {
        Does::Verb(room) => room.send,
        other => panic!("{other:?}"),
    };
    assert!((send(&matched, part) - send(&first, part)).abs() < 2.0, "{matched:?}");
    // So is a second EQ or compressor, on top of the first, which goes by the other lines.
    let mut two = usual.clone();
    for (id, does) in [(6, Does::Eq { bands: Vec::new() }), (7, Does::Comp(Comp::default()))] {
        let on = vec![own(part, Some(true), json!({}))];
        two.steps.push(Block {
            on: false,
            own: on,
            ..block(id, does)
        });
    }
    let matched = song.matched(&two);
    for unit in [1, 2] {
        let bare = |b: &Block| matches!(&b.does, Does::Eq { bands } if bands.is_empty()) || b.does.rests();
        assert!(!bare(&set(&matched, unit)), "{matched:?}");
    }
    for part in [part, other] {
        let report = rig.within(part).expect("a part").report(&matched).expect("report");
        assert!(
            !left(&report).iter().any(|x| x.starts_with("micro") || x.contains("Hz")),
            "{part}: {:?}",
            left(&report)
        );
    }

    // Asked for one part, meek sets all that is open there and nothing else, and it is not meek's to take back.
    let asked = rig.matched(&usual, Some(part)).expect("a match");
    assert_eq!(rig.matched(&asked, Some(part)).expect("a match"), asked);
    assert_eq!((asked.within(Some(other)), asked.within(None)), (usual.clone(), usual.clone()));
    assert!(
        asked
            .blocks()
            .flat_map(|b| &b.own)
            .all(|own| own.part == part && own.auto.is_empty())
    );
    let report = rig.within(part).expect("a part").report(&asked).expect("report");
    assert_eq!(left(&report), Vec::<String>::new(), "{asked:?}");
    // The song is then set by the others, and no volume move does again what the part's own level does.
    let after = song.matched(&asked);
    let owns = |chain: &Chain| chain.blocks().map(|b| b.own.clone()).collect::<Vec<_>>();
    assert_eq!(owns(&after), owns(&asked));
    assert!(!set(&after, 5).own.is_empty() && !set(&after, 2).does.rests(), "{after:?}");
    let Does::Fader(Fader { moves, .. }) = set(&after, 5).does else {
        panic!("no fader")
    };
    assert!(moves.is_empty(), "{moves:?}");
}

/// The page counts the same blocks as off, in `ui/src/kinds`.
#[test]
fn a_block_rests_where_the_page_counts_it_as_off() {
    let eq = |gain: f64| Does::Eq {
        bands: vec![band(Kind::Bell, 500.0, 0.0), band(Kind::HighShelf, 5000.0, gain)],
    };
    let comp = |threshold: f64, ratio: f64| Does::Comp(Comp { threshold, ratio });
    let verb = |send: f64| {
        let usual = Room::default();
        Does::Verb(Room { send, ..usual })
    };
    let fader = |level: f64, moves: &[[f64; 3]]| {
        let moves = moves.to_vec();
        Does::Fader(Fader { level, moves })
    };
    let rest = [
        eq(-0.04),
        comp(-0.1, 4.0),
        comp(-30.0, 1.02),
        verb(-39.81),
        echo_of(350.0, -39.81, -8.0),
        fader(0.0, &[]),
    ];
    let work = [
        eq(-0.06),
        // It has no gain, and takes away all the same.
        Does::Eq {
            bands: vec![band(Kind::HighCut, 5000.0, 0.0)],
        },
        comp(-0.11, 1.03),
        verb(-39.79),
        echo_of(350.0, -39.79, -8.0),
        fader(0.1, &[]),
        fader(0.0, &[[1.0, 2.0, 3.0]]),
    ];
    assert_eq!(
        rest.iter().chain(&work).map(Does::rests).collect::<Vec<_>>(),
        [vec![true; 6], vec![false; 7]].concat()
    );
}

#[test]
fn a_really_applied_recipe_leaves_nothing_to_fix() {
    let dull = |x: &Audio| eq(x, &[band(Kind::HighShelf, 3000.0, -8.0), band(Kind::Bell, 1200.0, 5.0)]);
    let uneven = |x: &Audio| ride(x, &[[0.0, 20.0, -3.0], [30.0, 34.0, 4.0]]);
    let quiet_and_unfinished = |x: &Audio| scale(&ride(x, &[[10.0, 20.0, -100.0]]), -34.0);
    let (_, _, phrases) = synth_song(60.0, 7);
    let ends_dark = |x: &Audio| darkening(x, &phrases);
    let cases: [(&str, &(dyn Fn() -> Case + Sync)); 6] = [
        ("dull", &|| case(13, release, dull)),
        ("ending on darker words", &|| case(7, |x| release(&ends_dark(x)), ends_dark)),
        ("uneven", &|| case(9, release, uneven)),
        ("quiet and unfinished", &|| case(7, release, quiet_and_unfinished)),
        ("against a reverb whose fall the backing hides", &|| case(22, bright, Audio::clone)),
        ("against a delay", &|| case(21, echoing, Audio::clone)),
    ];
    at_once(&cases, |name, c| {
        assert!(
            !left(&c.check(&Settings::default())).is_empty(),
            "{name}: nothing to fix in the first place"
        );
        let recipe = c.rig.targets().expect("targets");
        let (predicted, real) = (c.rig.report(&recipe).expect("report"), c.check(&recipe));
        assert_eq!(left(&predicted), Vec::<String>::new(), "{name}: {recipe:?}");
        assert_eq!(left(&real), Vec::<String>::new(), "{name}: {recipe:?}");
        let gap = widest_gap(&predicted, &real);
        assert!(gap.1 < 0.8, "{name}: {gap:?}");
    });
}

/// A telephone takes a high cut and a low one. With one of them on, the other is still missing, however close the rest of the tone is.
#[test]
fn a_cut_that_is_missing_beside_another_is_asked_for() {
    let cuts = [band(Kind::LowCut, 450.0, 0.0), band(Kind::HighCut, 2800.0, 0.0)];
    let c = case_with_stem(7, |x| eq(&eq(x, &cuts), &cuts));
    let all = c.rig.targets().expect("targets").eq;
    let kinds = |bands: &[Band]| bands.iter().map(|b| b.kind).filter(|kind| kind.cuts()).collect::<Vec<_>>();
    assert_eq!(kinds(&all), [Kind::HighCut, Kind::LowCut], "{all:?}");
    for gone in kinds(&all) {
        let eq = all.iter().filter(|b| b.kind != gone).cloned().collect();
        let report = c.rig.report(&Settings { eq, ..Settings::default() }).expect("report");
        assert_eq!(kinds(&report.tone.fit.expect("a tone").bands), [gone]);
    }
}

/// Another singer than the original's. meek takes the tone a part of the way there and says what it leaves. Nothing asks for the
/// rest: not a second match, not presence or esses, and not a check of the render, which has that EQ in it.
#[test]
fn another_singer_keeps_a_voice_of_their_own() {
    let singer = |by: f64| {
        let shape = [
            band(Kind::HighShelf, 3000.0, -by),
            band(Kind::Bell, 1200.0, 5.0),
            band(Kind::LowShelf, 400.0, 4.0),
        ];
        move |x: &Audio| eq(x, &shape)
    };
    let tone = |r: &Report| r.tone.fit.clone().expect("a tone");
    let says = |fit: &Fit| fit.says.clone().unwrap_or_default();
    at_once(
        &[
            ("a voice", &|| case(13, release, singer(5.0))),
            ("a dull microphone", &|| case(13, release, singer(12.0))),
        ],
        |name, c| {
            let start = tone(&c.rig.report(&Settings::default()).expect("report"));
            let recipe = c.rig.targets().expect("targets");
            assert!(
                !recipe.eq.is_empty() && recipe.eq == start.bands,
                "{name}: {:?}, and shown was {start:?}",
                recipe.eq
            );
            let report = c.rig.report(&recipe).expect("report");
            assert_eq!(left(&report), Vec::<String>::new(), "{name}: {recipe:?}");
            let after = tone(&report);
            let kept = after.before / start.before;
            assert!((0.5..0.8).contains(&kept), "{name}: {kept} of the gap is left, {after:?}");
            // What to think of the rest goes by the take, so a match doesn't turn a dull microphone into a voice.
            for fit in [&start, &after] {
                let words = if name == "a voice" {
                    "may be your voice"
                } else {
                    "may be the microphone"
                };
                assert!(says(fit).contains(words) && fit.left.is_some(), "{name}: {fit:?}");
            }

            // Whoever wants all of it sets that by hand, and nobody takes it back. Too much is still too much.
            let target: Vec<f64> = T
                .centers
                .iter()
                .map(|hz| start.by_band.iter().find(|x| x[0] == *hz).map_or(0.0, |x| -x[1]))
                .collect();
            let mask: Vec<bool> = T.centers.iter().map(|hz| start.by_band.iter().any(|x| x[0] == *hz)).collect();
            let all = fit_eq(&target, &mask, 0.0, WORTH).0;
            let with = |times: f64| {
                let eq = all
                    .iter()
                    .map(|b| Band {
                        gain: times * b.gain,
                        ..b.clone()
                    })
                    .collect();
                tone(&c.rig.report(&Settings { eq, ..recipe.clone() }).expect("report"))
            };
            // And with nothing left, nothing is said of how the take was.
            let (all, too_much) = (with(1.0), with(2.5));
            assert!(all.bands.is_empty() && !too_much.bands.is_empty(), "{name}: {all:?}, {too_much:?}");
            assert!(all.left.is_some() || all.says.is_none(), "{name}: {all:?}");

            // Rendered with the EQ alone, with everything, or that rendered once more: all have the EQ. The take itself hasn't, and
            // nor has another one through the compressor.
            let (dry, mixed) = (c.read(&c.vocal), c.rig.mixed().expect("mixed"));
            let has = |x: &Audio| known(&c.reference, &c.read(x), [(&dry, &mixed)]);
            let only = Settings {
                eq: recipe.eq.clone(),
                ..Settings::default()
            };
            let bare = Settings {
                eq: Vec::new(),
                ..recipe.clone()
            };
            let done = render(&c.vocal, &recipe);
            assert_eq!(
                [has(&render(&c.vocal, &only)), has(&done)],
                [Some(recipe.eq.clone()), Some(recipe.eq.clone())],
                "{name}"
            );
            assert_eq!([has(&c.vocal), has(&render(&c.vocal, &bare))], [None, None], "{name}");
            let second = Mixed {
                has: Some(recipe.eq.clone()),
                asks: Vec::new(),
                tone: c.read(&done).tone,
                plain: c.read(&done).tone,
                song: c.read(&done).tone,
            };
            assert_eq!(
                known(&c.reference, &c.read(&scale(&done, 2.0)), [(&c.read(&done), &second)]),
                Some(recipe.eq.clone()),
                "{name}"
            );
            assert!(tone(&c.check(&recipe)).bands.is_empty(), "{name}: asked for twice");
            // The original itself has no EQ of meek's, however near to it that would bring a take.
            let near = c
                .reference
                .tone
                .iter()
                .enumerate()
                .map(|(b, x)| x + f64::from(b as u32 % 2))
                .collect();
            let near = Mixed { tone: near, ..second };
            assert_eq!(known(&c.reference, &c.reference, [(&dry, &near)]), None, "{name}");
        },
    );
}

/// Where a take has next to nothing, an EQ that turns that up doesn't make a voice of it. Else more would be missing after a match than
/// before.
#[test]
fn a_band_that_only_an_eq_brings_up_is_not_compared() {
    let c = case(13, release, |x| eq(x, &[band(Kind::HighShelf, 7000.0, -60.0)]));
    let bands = |eq: Vec<Band>| {
        let report = c.rig.report(&Settings { eq, ..Settings::default() }).expect("report");
        let by_band = report.tone.fit.expect("a tone").by_band;
        by_band.iter().map(|band| band[0]).collect::<Vec<_>>()
    };
    let there = bands(Vec::new());
    assert!(there.last().is_some_and(|top| *top < 12_000.0), "{there:?}");
    assert_eq!(bands(vec![band(Kind::HighShelf, 7000.0, 50.0)]), there);
}

/// A dark reverb as loud as the voice moves the tone. That is not the singer's doing, and nobody is told that it may be.
#[test]
fn what_other_blocks_do_to_the_tone_is_not_called_the_voice() {
    let c = case(13, release, Audio::clone);
    let says = |s: &Settings| c.rig.report(s).expect("report").tone.fit.expect("a tone").says.unwrap_or_default();
    let eq = c.rig.targets().expect("targets").eq;
    let room = Some(Room {
        decay: 1.4,
        send: 3.0,
        high_cut: 1500.0,
        low_cut: 20.0,
        width: 1.0,
    });
    let dark = says(&Settings {
        eq,
        room,
        ..Settings::default()
    });
    assert!(dark.contains("comes from your other blocks"), "{dark}");
}

#[test]
fn an_echo_goes_on_until_it_has_faded() {
    let c = case(7, release, Audio::clone);
    let s = Settings {
        delay: Some(Repeats {
            ms: 380.0,
            level: -10.0,
            feedback: -2.0,
        }),
        ..Settings::default()
    };
    let last = c.reference.spans.last().expect("phrases")[1];
    let late = |k: &[f32]| db(k[last + 400..last + 500].iter().map(|&x| f64::from(x)).sum::<f64>() / 100.0);
    let (said, real) = (late(&c.rig.play(&s).track.k), late(&track(&render(&c.vocal, &s), false).k));
    assert!((said - real).abs() < 1.5, "{said} {real}");
}

#[test]
fn the_noise_of_a_recording_is_not_a_reverb() {
    let (clean, noisy) = std::thread::scope(|scope| {
        let noisy = scope.spawn(|| case(7, release, hissing));
        (case(7, release, Audio::clone), noisy.join().expect("noisy"))
    });
    let bare = noisy.rig.report(&Settings::default()).expect("report");
    let said = |key: &str| bare.space.iter().find(|r| r.key == key).expect("row").advice.clone();
    assert!(said("tail_early").starts_with("yours is dry"), "{}", said("tail_early"));
    assert_eq!(said("tail_lows"), "n/a until there's a tail");
    let room = |c: &Case| c.rig.targets().expect("targets").room.expect("a reverb");
    let (want, got) = (room(&clean), room(&noisy));
    let near = |a: f64, b: f64| (a / b - 1.0).abs() < 0.1;
    assert!((got.send - want.send).abs() < 1.1, "{got:?} {want:?}");
    assert!(near(got.decay, want.decay) && near(got.high_cut, want.high_cut), "{got:?} {want:?}");
    assert!(near(got.low_cut, want.low_cut), "{got:?} {want:?}");
}

#[test]
fn a_short_reverb_that_dies_before_the_next_line_is_not_noise() {
    let heard = |x: &Audio| measure(x, &SONG.it).space.tail_early;
    let short = heard(&reverb(&SONG.vocal, 0.4, -12.0, 1, 0.0));
    assert!((-45.0..-30.0).contains(&short), "{short}");
}

#[test]
fn a_reverb_is_as_long_over_the_noise_of_a_recording() {
    let long = |x: &Audio| measure(x, &SONG.it).space.tail_rt60;
    for decay in [0.8, 1.4, 2.0] {
        let sung = reverb(&SONG.vocal, decay, -12.0, 1, 0.0);
        let (clean, noisy) = (long(&sung), long(&hissing(&sung)));
        assert!((noisy / clean - 1.0).abs() < 0.1, "{decay} s: {clean} alone, {noisy} over noise");
    }
}

#[test]
fn a_reverb_that_leftover_music_may_hide_is_not_called_dry() {
    let heard = |send: f64, left: f64| {
        let sung = reverb(&SONG.vocal, 1.4, send, 1, 0.0);
        measure(&mix(&sung, &scale(&SONG.inst, left)), &SONG.it).space.tail_early
    };
    for send in [-60.0, -20.0, -12.0] {
        assert!(heard(send, -20.0).is_nan(), "{send}: {}", heard(send, -20.0));
    }
    let (clean, faint) = (heard(-12.0, -120.0), heard(-12.0, -34.0));
    assert!((clean - faint).abs() < 2.0, "{clean} {faint}");
}

/// A loud echo on every last word joins the lines, and leaves two rests to find it in. It is no long reverb. Where even
/// those don't give its time away, meek can't tell, and doesn't blame a compressor for the echoes in the lines either.
#[test]
fn a_loud_echo_on_last_words_is_not_taken_for_a_reverb() {
    let throws = |seconds: f64, seed: u64| {
        let (inst, tone, lines) = synth_song(seconds, seed);
        let dry = mix(&tone, &breath(&tone));
        let sung = squash(&dry, 12.0, 4.0);
        let last = |i: usize| lines.iter().any(|&(_, end)| (end - 0.5..end).contains(&(i as f64 / SR as f64)));
        let words = |sign: f32| {
            let only = |ch: Vec<f32>| ch.iter().enumerate().map(|(i, v)| if last(i) { sign * v } else { 0.0 }).collect();
            Audio(sung.0.clone().map(only))
        };
        let echoes = mix(&delay(&words(1.0), 0.375, -5.0, -5.0), &words(-1.0));
        let stem = track(&mix(&reverb(&sung, 1.4, -11.0, 1, -4.0), &echoes), true);
        let it = track(&inst, false);
        let reference = profile(&stem, &it, -120.0, None, None).expect("reference");
        against(it, reference, stem.k, dry)
    };
    let room = |s: &Settings| s.room.as_ref().is_none_or(|r| r.send <= -8.0 && r.decay < 3.0);
    let two = throws(30.0, 21).rig.targets().expect("targets");
    let echo = two.delay.as_ref().expect("a delay");
    assert!(
        (echo.ms - 375.0).abs() < 6.0 && (-9.0..-4.0).contains(&echo.level) && room(&two),
        "{two:?}"
    );
    let said = |rig: &Rig| {
        let r = rig.report(&Settings::default()).expect("report");
        let row = |key: &str| r.dynamics.iter().chain(&r.space).find(|x| x.key == key).expect("a row").status;
        [row("tail_early"), row("micro"), r.delay.status]
    };
    let one = throws(24.0, 7).rig;
    assert_eq!(said(&one), [Status::Unknown; 3]);
    let one = one.targets().expect("targets");
    assert!(one.delay.is_none() && one.comp.is_none() && room(&one), "{one:?}");
    // A mono reverb is narrower than a voice a little to one side too. But with many rests an echo would have been found.
    let narrow = case_with_stem(7, |x| {
        let sung = squash(x, 12.0, 4.0);
        let wet = reverb(&sung, 1.4, -11.0, 1, -4.0);
        let middle: Vec<f32> = wet.0[0].iter().zip(&wet.0[1]).map(|(l, r)| (l + r) / 2.0).collect();
        let to = |side: f32| middle.iter().zip(&sung.0[0]).map(|(m, v)| m + side * v).collect();
        Audio([to(0.1), to(-0.1)])
    });
    let p = &narrow.reference;
    assert!(
        p.rests >= 3 && p.space.tail_width < p.width - 6.0,
        "{} rests, {:?}",
        p.rests,
        p.space
    );
    assert_eq!(said(&narrow.rig), [Status::Fix, Status::Fix, Status::Ok]);
}

#[test]
fn an_unfinished_take_gets_the_advice_of_what_is_sung() {
    let until = |end: f64| case(7, release, |x| hissing(&ride(&jumpy(x, 10.5), &[[end, 60.0, -200.0]])));
    let (finished, unfinished, one_line) = std::thread::scope(|scope| {
        let [a, b, c] = [60.0, 22.6, 5.8].map(|end| scope.spawn(move || until(end)));
        (a.join().expect("a"), b.join().expect("b"), c.join().expect("c"))
    });
    let all = finished.rig.targets().expect("targets");
    let bare = |c: &Case| c.rig.report(&Settings::default()).expect("report");
    let send = |s: &Settings| s.room.as_ref().expect("a reverb").send;
    for (name, c, sung) in [("two fifths", &unfinished, 5), ("one line", &one_line, 1)] {
        let (report, some) = (bare(c), c.rig.targets().expect("targets"));
        assert_eq!(report.total - report.missing.len(), sung, "{name}: {:?}", report.missing);
        assert!((report.level - bare(&finished).level).abs() < 1.0, "{name}: {}", report.level);
        assert!(all.comp.is_some() && some.comp.is_some(), "{name}: {some:?} {all:?}");
        assert!((send(&some) - send(&all)).abs() < 1.6, "{name}: {some:?} {all:?}");
        assert_eq!(some.moves, all.moves, "{name}");
    }
    // Two lines are too few to find a delay in, but the rest of the original says there is one. And then they are too few to
    // say that yours isn't there.
    let begun = case(21, echoing, |x| ride(x, &[[9.5, 60.0, -200.0]]));
    let recipe = begun.rig.targets().expect("targets");
    let echo = recipe.delay.as_ref().expect("a delay");
    assert!((echo.ms - 250.0).abs() < 6.0, "{echo:?}");
    let report = begun.rig.report(&recipe).expect("report");
    assert_ne!(report.delay.status, Status::Fix, "{}", report.delay.advice);
}

#[test]
fn music_left_where_you_have_not_sung_is_not_a_quiet_line() {
    let c = case(7, release, release);
    let (inst, _, _) = synth_song(60.0, 7);
    let left = ride(&scale(&inst, -14.0), &[[0.0, 22.5, -200.0]]);
    let vocal = mix(&ride(&c.vocal, &[[22.5, 60.0, -200.0]]), &left);
    let checked = Checked {
        bleed: -12.0,
        bleed_bands: vec![-12.0; 24],
        lag_ms: 0.0,
        corr: 1.0,
    };
    let original = c.rig.original.clone();
    let rig = Rig::new(&vocal, track(&vocal, true), c.it.clone(), original, c.reference.clone(), checked);
    let report = rig.report(&Settings::default()).expect("report");
    assert_eq!(report.phrases.len(), 5, "{:?}", report.missing);
    assert!(report.level.abs() < 1.0, "{}", report.level);
    assert!(report.rides.is_empty(), "{:?}", report.rides);
}

#[test]
fn a_recipe_tells_an_echo_from_the_reverb_beside_it() {
    let near = |room: &Room, decay: f64| assert!((room.decay / decay - 1.0).abs() < 0.15, "{decay} s: {room:?}");
    let nothing_off = |c: &Case, recipe: &Settings| {
        let report = c.rig.report(recipe).expect("report");
        assert_eq!(report.delay.status, Status::Ok, "{:?}", report.delay);
        let all = report.dynamics.iter().chain(&report.space);
        let off: Vec<_> = all.filter(|r| r.status == Status::Fix).collect();
        assert!(off.is_empty(), "{off:?}");
        let fade = report.space.iter().find(|r| r.key == "tail_rt60").expect("decay row");
        assert_eq!(fade.status, Status::Unknown, "{fade:?}");
    };
    // The page and a check of the real mix both listen at the original's time first, so the echo that a match sets is right, and so
    // is one 4 % longer. One of half or twice that time still isn't, and neither is a reverb by itself.
    let only_at_its_time = |c: &Case, recipe: &Settings| {
        let echo = recipe.delay.as_ref().expect("a delay");
        for (time, status) in [
            (Some(echo.ms), Status::Ok),
            (Some(1.04 * echo.ms), Status::Ok),
            (Some(echo.ms / 2.0), Status::Fix),
            (Some(2.0 * echo.ms), Status::Fix),
            (None, Status::Fix),
        ] {
            let delay = time.map(|ms| Repeats { ms, ..echo.clone() });
            let set = Settings { delay, ..recipe.clone() };
            for said in [c.rig.report(&set).expect("report").delay, c.check(&set).delay] {
                assert_eq!(said.status, status, "{time:?} ms where {} is right: {said:?}", echo.ms);
            }
        }
    };
    // With the reverb in place, this echo sounds about as strong at twice its time as at its own. Fitted at whichever is the
    // stronger, it ended at -5 dB and hardly fell, beside a reverb of 8 s.
    let twice = || {
        let c = case_with_stem(21, |x| echo_and_reverb(x, [300.0, -12.0, -5.0], 2.4));
        let recipe = c.rig.targets().expect("targets");
        let (room, echo) = (recipe.room.clone().expect("a reverb"), recipe.delay.clone().expect("a delay"));
        near(&room, 2.4);
        assert!((room.send + 11.0).abs() < 1.6, "{room:?}");
        assert!(
            (echo.ms - 300.0).abs() < 1.0 && (echo.level + 12.0).abs() < 1.6 && (echo.feedback + 5.0).abs() < 1.6,
            "{echo:?}"
        );
        nothing_off(&c, &recipe);
        only_at_its_time(&c, &recipe);
        // An echo that is far too loud, and that a match may not touch, makes the rests narrower. No reverb makes up for that, and
        // one that tried ended at 8 s.
        let mut chain = Chain::usual();
        chain.sends.push(Block {
            lock: true,
            ..block(6, echo_of(300.0, 0.0, -5.0))
        });
        let beside = Settings::from(c.rig.matched(&chain, None).expect("a match"));
        near(&beside.room.expect("a reverb"), 2.4);
    };
    // So short an echo under so long a reverb reads 3 dB too loud and hardly follows its knob. The reverb was 4.7 s beside it, and
    // 7.5 s when the echo was fitted at the wrong time too.
    let short = || {
        let c = case_with_stem(21, |x| echo_and_reverb(x, [200.0, -10.0, -6.0], 3.0));
        let recipe = c.rig.targets().expect("targets");
        near(recipe.room.as_ref().expect("a reverb"), 3.0);
        nothing_off(&c, &recipe);
        only_at_its_time(&c, &recipe);
    };
    // Backing left in the original's voice drowns the tails, so their width says nothing.
    let drowned = || {
        let c = case(21, |x| both_sends(x, 0.8), Audio::clone);
        let room = c.rig.targets().expect("targets").room.expect("a reverb");
        assert!((room.decay - 1.5).abs() < 1e-9, "{room:?}");
    };
    // A quick voice leaves short rests, where the echo reads the same however far down it is turned. It ended 5 dB too soft. Its echo
    // is so short that one step of 10 ms is more than the time may be off by.
    let quick = || {
        let (inst, _, _) = synth_song(40.0, 33);
        let dry = rhythm(6, 0.25, 0.8);
        let dry = mix(&dry, &breath(&dry));
        let c = stem_case(&inst, &echo_and_reverb(&dry, [167.0, -11.0, -5.0], 1.2), dry);
        let recipe = c.rig.targets().expect("targets");
        nothing_off(&c, &recipe);
        let delay = recipe.delay.clone().map(|d| Repeats { ms: 1.1 * d.ms, ..d });
        let longer = c.rig.report(&Settings { delay, ..recipe }).expect("report").delay;
        assert_eq!(longer.status, Status::Fix, "{longer:?}");
    };
    // The echo and the reverb fill the gaps between these words, and leave nothing for a compressor to do. Solved before them, it was
    // set to 2:1 all the same, and the level went up by 8 dB behind it.
    let filled = || {
        let c = case_with_stem(129, |x| echo_and_reverb(x, [400.0, -12.0, -5.0], 1.8));
        let recipe = c.rig.targets().expect("targets");
        assert!(
            recipe.room.is_some() && recipe.delay.is_some() && recipe.comp.is_none(),
            "{recipe:?}"
        );
    };
    std::thread::scope(|scope| {
        scope.spawn(twice);
        scope.spawn(short);
        scope.spawn(drowned);
        scope.spawn(filled);
        quick();
    });
}

/// Without a rest to listen in, the gaps between the words say what reverb the original has. Another singer's render with that reverb is a
/// match, one twice as long isn't, and a match sets it, by its settings and in the song that comes out.
#[test]
fn a_reverb_is_matched_by_what_is_between_the_words() {
    let (inst, _, _) = synth_song(40.0, 33);
    let voice = |singer: u64| close_words(singer, 0.05);
    let c = stem_case(&inst, &reverb(&voice(1), 1.2, -10.0, 1, 0.0), voice(2));
    let said = |r: &Report| {
        let row = |key: &str| r.space.iter().find(|x| x.key == key).expect("a row").status;
        [row("tail_early"), row("tail_rt60"), r.delay.status]
    };
    let render = |decay: f64| analyse(&c.reference, &c.read(&reverb(&c.vocal, decay, -10.0, 5, 0.0)), None, 0, 0.0, 1.0);
    let (right, long) = (render(1.2), render(2.4));
    assert_eq!(said(&right), [Status::Ok; 3], "{:?} {:?}", right.space, right.delay);
    assert_eq!(said(&long)[1..], [Status::Fix, Status::Ok], "{:?} {:?}", long.space, long.delay);

    let recipe = c.rig.targets().expect("targets");
    let room = recipe.room.clone().expect("a reverb");
    let near = (room.decay / 1.2 - 1.0).abs() < 0.25 && (room.send + 10.0).abs() < 3.0;
    assert!(near && recipe.delay.is_none(), "{recipe:?}");
    for (what, report) in [("settings", c.rig.report(&recipe).expect("report")), ("song", c.check(&recipe))] {
        assert_eq!(
            said(&report),
            [Status::Ok; 3],
            "by its {what}: {:?} {:?}",
            report.space,
            report.delay
        );
    }

    // An older meek didn't listen there. Its songs stay as they are, and so does what is said about yours.
    let mut kept = serde_json::to_value(&c.reference).expect("saved");
    assert!(kept.as_object_mut().and_then(|p| p.remove("whole")).is_some());
    let older: Profile = serde_json::from_value(kept).expect("opened");
    let older = against(c.it.clone(), older, c.rig.original.clone(), c.vocal.clone());
    assert!(
        older.read(&older.vocal).space.whole.is_none() && older.rig.report(&recipe).expect("report").space[0].status == Status::Unknown
    );
    let bytes = older.rig.to_bytes().expect("bytes");
    assert!(
        !bytes.windows(8).any(|x| x == b"\"whole\":" || x == b"\"gaps\":{"),
        "the pack has what nobody heard then"
    );
    let targets = older.rig.targets().expect("targets");
    assert_eq!(targets.room.map(|room| room.decay), Some(1.5), "nothing says how long it is");
}

/// The fall of this original's reverb can't be read, so the voice's width says how long it is. But a doubled voice is wide
/// by itself. The original's must not make the reverb short, and yours must not make it endless.
#[test]
fn a_doubled_voice_makes_the_reverb_neither_short_nor_endless() {
    let doubled = |x: &Audio| Audio([x.0[0].clone(), [vec![0.0; SR / 80], x.0[1][..x.len() - SR / 80].to_vec()].concat()]);
    let theirs = case(22, |x| doubled(&bright(x)), Audio::clone);
    let yours = case(22, bright, doubled);
    for (mut c, decay) in [(theirs, 1.5), (yours, 3.0)] {
        // The gaps between the words are nearer to the 2.4 s that it has. Without them the width is all there is to go by.
        let heard = c.rig.targets().expect("targets").room.expect("a reverb");
        assert!((heard.decay / 2.4 - 1.0).abs() < 0.25, "{heard:?}");
        c.rig.reference.space.whole = None;
        let space = &c.reference.space;
        assert!(space.tail_rt60.is_nan() && space.tail_early > space.tail_floor + 6.0, "{space:?}");
        let room = c.rig.targets().expect("targets").room.expect("a reverb");
        assert!((room.decay - decay).abs() < 1e-9, "{room:?}");
    }
}

#[test]
fn a_recipe_moves_a_section_once_instead_of_every_phrase_in_it() {
    let mut c = case(9, release, |x| ride(x, &[[20.0, 40.0, -5.0]]));
    c.rig.reference.sections = parse("0:00 Verse, 0:20 Chorus, 0:40 Outro", &c.it).expect("sections");
    let moves = c.rig.targets().expect("targets").moves;
    assert!(
        matches!(moves.as_slice(), [[start, end, db]] if (*start, *end) == (20.0, 40.0) && *db > 1.5),
        "{moves:?}"
    );
}

#[test]
fn a_recipe_never_squashes_the_loud_words_to_reach_the_quiet_ones() {
    let c = case(7, |x| squash(x, 20.0, 8.0), |x| jumpy(x, 18.0));
    let s = Settings {
        comp: c.rig.targets().expect("targets").comp,
        ..Settings::default()
    };
    let mut turned = c.rig.play(&s).meters.remove(0).reduction;
    turned.sort_unstable_by(f32::total_cmp);
    let loud = turned[turned.len() / 50];
    assert!((-9.7..-8.0).contains(&loud), "{loud} dB with {:?}", s.comp);
}

#[test]
fn a_recipe_adds_nothing_you_already_have_too_much_of() {
    let too_wet = |x: &Audio| delay(&reverb(x, 2.5, -4.0, 9, 0.0), 0.3, -8.0, -6.0);
    let cases: [(&str, &(dyn Fn() -> Case + Sync)); 4] = [
        ("too wet", &|| case(7, release, too_wet)),
        ("squashed", &|| {
            case(7, |x| reverb(x, 1.4, -12.0, 1, -4.0), |x| squash(x, 20.0, 8.0))
        }),
        ("dry original", &|| case(15, |x| squash(x, 12.0, 4.0), Audio::clone)),
        ("another delay", &|| case(21, echoing, |x| delay(x, 0.4, -8.0, -9.0))),
    ];
    at_once(&cases, |name, c| {
        let recipe = c.rig.targets().expect("targets");
        assert_eq!(recipe.delay, None, "{name}");
        if name != "another delay" {
            assert_eq!(recipe.room.is_some(), name == "squashed", "{name}: {recipe:?}");
            assert_eq!(recipe.comp.is_some(), name == "dry original", "{name}: {recipe:?}");
        }
    });
}

#[test]
fn a_rig_survives_the_trip_to_the_page() {
    let c = case(3, release, |x| eq(x, &[band(Kind::Bell, 1000.0, 4.0)]));
    let sent = c.rig.to_bytes().expect("bytes");
    let there = Rig::from_bytes(&sent).expect("rig");
    let s = c.rig.targets().expect("targets");
    assert_eq!(there.targets().expect("targets"), s);
    let gap = widest_gap(&there.report(&s).expect("report"), &c.rig.report(&s).expect("report"));
    assert!(gap.1 < 1e-9, "{gap:?}");
    assert_eq!(there.original, c.rig.original);
    // An older meek's rig says nothing of the music that may be left, nor how many rests there are: not in its words, and it
    // ends before the two guesses, which are only two lengths here.
    let (about, sound) = sent[12..sent.len() - 8].split_at(u32::from_le_bytes(sent[8..12].try_into().expect("a size")) as usize);
    let words = ["\"left\":", "\"rests\":"]
        .iter()
        .fold(String::from_utf8(about.to_vec()).expect("words"), |words, new| {
            let (before, after) = words.split_once(new).expect("what is new");
            [before, after.split_once(',').expect("more after it").1].concat()
        });
    let older = [b"MEEKRIG1", &(words.len() as u32).to_le_bytes()[..], words.as_bytes(), sound].concat();
    assert_eq!(Rig::from_bytes(&older).expect("older rig").targets().expect("targets"), s);
    assert!(Rig::from_bytes(&sent[..sent.len() - 1]).is_err());
    assert!(Rig::from_bytes(b"MEEKRIG2").is_err());
    assert!(Rig::from_bytes(b"something else").is_err());

    // meek's own EQ goes along, where a meek that has no word for it passes over it.
    let render = c.rig.with_eq(Some(vec![band(Kind::Bell, 1000.0, 4.0)])).to_bytes().expect("bytes");
    let size = u32::from_le_bytes(render[8..12].try_into().expect("a size")) as usize;
    serde_json::from_slice::<(Profile, Checked)>(&render[12..12 + size]).expect("what an older meek reads");
    let there = Rig::from_bytes(&render).expect("rig").report(&Settings::default()).expect("report");
    assert!(there.tone.fit.is_some_and(|fit| fit.has_eq));
}

/// Your whole mix, 6 dB louder and with a level that jumps by 1 dB, as under a limiter that only rests in the last lines.
/// So more music is left in your voice than the quietest seconds have, and the page has to know as well as the check how
/// much of your reverb it hides.
#[test]
fn the_page_hears_the_reverb_in_a_whole_mix_as_the_check_does() {
    let c = case(7, release, Audio::clone);
    let (inst, ..) = synth_song(60.0, 7);
    let rests = |i: usize| i > 45 * SR || (i / (SR * 3 / 20)).is_multiple_of(2);
    let whole = mix(&inst, &bright(&c.vocal));
    let whole = Audio(whole.0.map(|ch| {
        ch.iter()
            .enumerate()
            .map(|(i, v)| if rests(i) { v * 2.0 } else { v * 1.78 })
            .collect()
    }));
    let yours = separate(&whole, &inst, &c.it).expect("separate");
    let (bleed, bands) = (yours.bleed_db, yours.bleed_bands);
    let original = Some(&c.reference);
    let read = profile(&yours.track, &c.it, bleed, Some(bands.clone()), original).expect("yours");
    let check = analyse(&c.reference, &read, None, 0, 0.0, 1.0);
    let checked = Checked {
        bleed,
        bleed_bands: bands,
        lag_ms: 0.0,
        corr: 1.0,
    };
    let rig = Rig::new(&yours.vocal, yours.track, c.it, c.rig.original.clone(), c.reference, checked);
    let there = Rig::from_bytes(&rig.to_bytes().expect("bytes")).expect("rig");
    let page = there.report(&Settings::default()).expect("report");
    let said = |r: &Report| r.space.iter().map(|x| (x.key, x.status)).collect::<Vec<_>>();
    assert_eq!(said(&page), said(&check));
    let gap = widest_gap(&page, &check);
    assert!(gap.1 < 0.05, "{gap:?}");
}

#[test]
fn the_gain_curve_is_the_compressor() {
    let (_, tone, _) = synth_song(20.0, 3);
    let dry = mix(&tone, &breath(&tone));
    let c = case(3, release, |_| dry.clone());
    let s = Settings {
        comp: Some(Comp {
            threshold: loud(&dry) - 12.0,
            ratio: 4.0,
        }),
        moves: vec![[5.0, 9.0, 3.0]],
        ..Settings::default()
    };
    let take = c.rig.play(&s);
    let gain = &take.gain;
    let real = ride(&compress(&dry, loud(&dry) - 12.0, 4.0), &s.moves);
    let (mut error, mut power) = (0.0, 0.0);
    for (i, (&x, &want)) in dry.0[0].iter().zip(&real.0[0]).enumerate() {
        let got = f64::from(x * gain[(i / (SR / 1000)).min(gain.len() - 1)]);
        error += (got - f64::from(want)).powi(2);
        power += f64::from(want).powi(2);
    }
    assert!(db(error) - db(power) < -28.0, "{}", db(error) - db(power));

    // The meters: how loud the compressor hears a frame, and how far it turns it down, where nothing else moves.
    let ms = SR / 1000;
    let both = |j: usize| {
        dry.0
            .iter()
            .flat_map(move |ch| &ch[j * ms..(j + 1) * ms])
            .map(|v| f64::from(v * v))
            .sum::<f64>()
    };
    let meter = &take.meters[0];
    let moved = |t: usize| (490..910).contains(&t);
    let mut worked = 0;
    for t in (100..1900).step_by(7).filter(|&t| !moved(t)) {
        let near = 10 * t - 5..10 * t + 5;
        let loudest = near.clone().map(both).fold(0.0, f64::max) / (2 * ms) as f64;
        let deepest = near.map(|j| gain[j]).fold(1.0, f32::min);
        assert!(
            (f64::from(meter.heard[t]) - db(loudest)).abs() < 0.01,
            "heard at {t}: {}",
            meter.heard[t]
        );
        let turned = 2.0 * db(f64::from(deepest));
        assert!(
            (f64::from(meter.reduction[t]) - turned).abs() < 0.01,
            "turned down at {t}: {}",
            meter.reduction[t]
        );
        worked += usize::from(turned < -3.0);
    }
    assert!(worked > 20, "the compressor hardly worked: {worked}");
}
