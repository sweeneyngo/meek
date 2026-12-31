mod balance;
mod eq_passages;
#[path = "common/prepare.rs"]
mod fixture;
mod tone;

#[test]
fn shared_passage_preserves_the_chorus() {
    use meek_core::dsp::HOP;
    let input = fixture::example();
    let mut v = Audio::zeros(input.vocal_48k.len());
    for ch in &mut v.0 {
        ch.copy_from_slice(&input.vocal_48k);
    }
    let mut b = Audio::zeros(input.instrumental.len());
    for (c, ch) in b.0.iter_mut().enumerate() {
        for (x, frame) in ch.iter_mut().zip(&input.instrumental) {
            *x = frame[c];
        }
    }
    let run = || {
        plan(
            &v,
            &b,
            Source {
                rate: fixture::VOCAL_RATE,
                frames: input.vocal.len(),
                channels: 1,
            },
            Source {
                rate: SR,
                frames: b.len(),
                channels: 2,
            },
            false,
        )
        .unwrap()
    };
    let p = run();
    assert_eq!(p, run());
    let truth = input.truth;
    assert_eq!(p.rides.len(), 1);
    let ride = &p.rides[0];
    assert!(ride.start.abs_diff(truth.jump.start) <= HOP && ride.end.abs_diff(truth.jump.end) <= HOP);
    assert_eq!(ride.gain_db, -3.);
    for region in truth
        .untouched
        .into_iter()
        .chain(truth.breaths)
        .chain([truth.chorus, truth.silence])
    {
        assert!(ride.end <= region.start || ride.start >= region.end);
    }
}

use meek_core::{
    dsp::{Audio, SR},
    prepare::{MixPlan, Source, analyze, plan},
};
fn signal(gain: f64) -> Audio {
    tone(gain, 300.)
}
fn tone(gain: f64, hz: f64) -> Audio {
    let mut x = Audio::zeros(SR * 3);
    for i in SR / 2..SR * 3 {
        let y = (gain * (std::f64::consts::TAU * hz * i as f64 / SR as f64).sin()) as f32;
        for ch in &mut x.0 {
            ch[i] = y
        }
    }
    x
}
#[test]
fn placement_evidence() {
    let voice = tone(0.08, 1000.);
    let inspect = |v: &Audio, b: &Audio, neutral| {
        let src = Source {
            rate: SR,
            frames: v.len(),
            channels: 2,
        };
        let bed = Source {
            frames: b.len(),
            ..src.clone()
        };
        analyze(v, b, src, bed, neutral).unwrap()
    };
    let similar = tone(0.08, 1020.);
    let (p, notes) = inspect(&voice, &similar, false);
    assert_eq!(notes[0].kind, "possible_masking");
    assert!(notes[0].shared_percent > 90. && notes[0].vocal_minus_bed_db.abs() < 1.);
    assert!(notes[0].start.abs_diff(SR / 2) < SR / 25);
    assert!(notes.iter().all(|n| n.end <= voice.len() && n.start < n.end));
    assert_eq!(p.vocal_db, -1.5);
    assert!(p.rides.is_empty());
    let quiet = tone(0.04, 1000.);
    let (_, notes) = inspect(&quiet, &similar, false);
    assert_eq!(notes[0].kind, "low_vocal");
    assert!((notes[0].vocal_minus_bed_db + 6.).abs() < 0.5);
    let separate = tone(0.08, 500.);
    let mut lift = voice.clone();
    for ch in &mut lift.0 {
        for sample in &mut ch[SR..2 * SR] {
            *sample *= 2.;
        }
    }
    assert!(inspect(&lift, &separate, false).1.is_empty());
    assert!(inspect(&voice, &separate, false).1.is_empty());
    assert!(inspect(&voice, &similar, true).1.is_empty());
    assert!(inspect(&voice, &Audio::zeros(SR), false).1.is_empty());
    assert!(inspect(&voice, &tone(0.8, 1000.), false).1.is_empty());
    let mut short = similar;
    for ch in &mut short.0 {
        ch.truncate(SR * 3 / 4);
    }
    assert!(inspect(&voice, &short, false).1.is_empty());
}
fn measure(v: &Audio, b: &Audio) -> MixPlan {
    let src = Source {
        rate: SR,
        frames: 3 * SR,
        channels: 2,
    };
    plan(v, b, src.clone(), src, false).unwrap()
}
#[test]
fn vocal_observations() {
    let review = |v: &Audio, neutral| {
        let src = Source {
            rate: SR,
            frames: v.len(),
            channels: 2,
        };
        meek_core::prepare::review_inputs(v, &tone(0.08, 500.), src.clone(), src, neutral).unwrap()
    };
    let insert = |hz, duration: usize, gain| {
        let mut voice = signal(0.08);
        let other = tone(gain, hz);
        for ch in 0..2 {
            voice.0[ch][SR..SR + duration].copy_from_slice(&other.0[ch][SR..SR + duration]);
        }
        voice
    };
    for (hz, duration, gain, kind) in [
        (300., SR / 5, 0.24, "short_peak"),
        (300., SR, 0.24, "sustained_lift"),
        (3200., SR, 0.08, "sustained_brightness"),
        (7400., SR / 8, 0.08, "possible_sibilance"),
    ] {
        let voice = insert(hz, duration, gain);
        let r = review(&voice, false);
        let n = r
            .observations
            .iter()
            .find(|n| n.kind == kind)
            .unwrap_or_else(|| panic!("missing {kind}: {:?}", r.observations));
        assert!(n.start.abs_diff(SR) < SR / 20 && n.end.abs_diff(SR + duration) < SR / 20);
        assert!(n.value.is_finite());
        if kind == "sustained_lift" {
            assert!(r.plan.rides.is_empty());
        }
        assert!(review(&voice, true).observations.is_empty());
    }
    for clean in [signal(0.08), signal(0.), insert(7400., SR / 50, 0.08), insert(300., SR / 5, 0.09)] {
        assert!(review(&clean, false).observations.is_empty());
    }
    let mut tail = signal(0.08);
    for c in 0..2 {
        for j in 0..SR {
            let t = j as f64 / SR as f64;
            tail.0[c][2 * SR + j] = (0.012 * (-6. * t).exp() * (std::f64::consts::TAU * (300. + 100. * c as f64) * t).sin()) as f32;
        }
    }
    let r = review(&tail, false);
    assert!(r.observations.iter().any(|n| n.kind == "possible_ambience"), "{:?}", r.observations);
    let decision = meek_core::prepare::ambience(&tail, &signal(0.08), &r.plan, &r.observations, 120.);
    assert_eq!(decision.reason, "check_existing_tail");
    assert!(decision.room_db.is_none() && decision.echo_db.is_none());
    assert_eq!(decision.tested_starts, 0);
    assert_eq!((decision.coincident_starts, decision.sustained_coincident_starts), (0, 0));
    tail.0[1] = tail.0[0].clone();
    assert!(review(&tail, false).observations.is_empty());
    // The same dry decay has substantial side energy when panned, even
    // though the quieter channel contains no independent tail.
    for (channel, gain) in [(0, 0.25), (1, 0.25), (0, 0.), (1, 0.)] {
        let mut panned = tail.clone();
        for sample in &mut panned.0[channel] {
            *sample *= gain;
        }
        let r = review(&panned, false);
        assert!(!r.plan.phrases.is_empty());
        assert!(
            !r.observations.iter().any(|n| n.kind == "possible_ambience"),
            "channel {channel}, gain {gain}: {:?}",
            r.observations
        );
        let decision = meek_core::prepare::ambience(&panned, &signal(0.08), &r.plan, &r.observations, 120.);
        assert_ne!(decision.reason, "check_existing_tail");
    }
}
#[test]
fn clean_and_scaled() {
    let voice = signal(0.08);
    let bed = signal(0.1);
    let base = measure(&voice, &bed);
    let loud = measure(&signal(0.08 * 10f64.powf(0.3)), &bed);
    assert!((loud.vocal_db - base.vocal_db + 6.).abs() < 0.02);
    assert!(base.vocal_db > 0. && loud.vocal_db < 0.);
    assert!(base.rides.is_empty());
    assert_eq!(base.phrases, measure(&voice, &signal(0.8)).phrases);
    assert_eq!(base.phrases.len(), 1);
    assert!(base.phrases[0][0].abs_diff(SR / 2) < SR / 25);
    let clean = measure(&voice, &voice);
    // A matched voice still steps back to where finished records keep it.
    assert_eq!((clean.vocal_db, clean.instrumental_db), (-1.5, 0.));
    let silent = measure(&signal(0.), &bed);
    assert!(silent.phrases.is_empty() && silent.rides.is_empty() && silent.vocal_db == 0.);
    let hot = measure(&signal(0.8), &signal(0.8));
    assert!(1.6 * 10f64.powf(hot.vocal_db / 20.) <= 10f64.powf(-1. / 20.));
    let mut copy: MixPlan = serde_json::from_str(&serde_json::to_string(&base).unwrap()).unwrap();
    assert_eq!(copy, base);
    copy.schema = 2;
    assert!(copy.validate().is_err());
}
#[test]
fn a_small_common_prefix_cannot_swap_two_doubtful_rides() {
    // Two equal accents half a hop out of phase. The 12 ms dip can
    // disappear between hops, joining two runs too short for a cut.
    // The shallower 10 ms dip straddles the gate even at a half-ms
    // shift. Cover both timings without changing any body samples.
    for (dip, rise, extra) in [(12, 8., 0), (10, 7.815, SR / 2000), (0, 8., 0)] {
        let split = dip > 0;
        // Positive controls preserve the previously selected project hops.
        // The end is the first hop below threshold, not the physical edge.
        for (ms, spans) in [
            (0, [(600, 750), (2110, 2250)]),
            (1, [(600, 750), (2110, 2250)]),
            (4, [(610, 750), (2110, 2260)]),
            (5, [(610, 750), (2110, 2260)]),
            (9, [(610, 760), (2120, 2260)]),
            (10, [(610, 760), (2120, 2260)]),
        ] {
            let pad = ms * SR / 1000 + extra;
            let len = SR * 31 / 10 + pad;
            let mut v = Audio::zeros(len);
            let mut b = Audio::zeros(len);
            for i in 0..len - pad {
                let time = std::f64::consts::TAU * i as f64 / SR as f64;
                let age = i / (SR / 1000);
                let phrase = (200..1400).contains(&age) || (1705..2905).contains(&age);
                let jump = [600, 2105]
                    .into_iter()
                    .any(|t| (t..t + 140).contains(&age) && !(t + 70 - dip / 2..t + 70 + dip / 2).contains(&age));
                let gain = if jump {
                    10_f64.powf(rise / 20.)
                } else if phrase {
                    1.
                } else {
                    0.
                };
                for c in 0..2 {
                    v.0[c][i + pad] = (0.04 * gain * (1000. * time).sin()) as f32;
                    b.0[c][i + pad] = (0.04 * (800. * time).sin()) as f32;
                }
            }
            let src = Source {
                rate: SR,
                frames: len,
                channels: 2,
            };
            let p = plan(&v, &b, src.clone(), src, false).unwrap();
            assert_eq!(p.rides.len(), if split { 0 } else { 2 }, "dip={dip} ms, pad={pad} frames");
            if split {
                assert!(p.reasons.iter().any(|s| s.contains("timing")));
            }
            for (r, (start, end)) in p.rides.iter().zip(spans) {
                assert_eq!(r.gain_db, -3.);
                assert_eq!(r.start, start * SR / 1000);
                assert_eq!(r.end, end * SR / 1000);
            }
        }
    }
}
#[test]
fn isolated_jump_only() {
    let bed = signal(0.08);
    let lift = |n: usize| {
        let mut voice = bed.clone();
        for ch in &mut voice.0 {
            for x in &mut ch[SR..SR + n] {
                *x *= 3.
            }
        }
        measure(&voice, &bed)
    };
    assert!(lift(SR).rides.is_empty());
    let mut p = lift(SR / 5);
    assert_eq!(p.rides.len(), 1);
    assert_eq!(p.rides[0].gain_db, -3.);
    p.rides[0].end = p.rides[0].start;
    assert!(p.validate().is_err());
}

#[test]
fn schema_one_examples() {
    for raw in [include_str!("plans/neutral.json"), include_str!("plans/adjusted.json")] {
        let p: MixPlan = serde_json::from_str(raw).unwrap();
        p.validate().unwrap();
        assert_eq!(serde_json::to_string_pretty(&p).unwrap(), raw.replace("\r\n", "\n"));
        let mut bad = serde_json::to_value(&p).unwrap();
        bad["actions"][1]["id"] = bad["actions"][0]["id"].clone();
        assert!(serde_json::from_value::<MixPlan>(bad).unwrap().validate().is_err());
    }
}

fn section_tone(seconds: usize) -> Audio {
    let mut base = Audio::zeros(SR * seconds);
    for ch in &mut base.0 {
        for (i, x) in ch.iter_mut().enumerate() {
            *x = (0.06 * (std::f64::consts::TAU * 300. * i as f64 / SR as f64).sin()) as f32;
        }
    }
    base
}

fn section_change(base: &Audio, factor: f32, start: usize) -> Audio {
    let mut x = base.clone();
    for ch in &mut x.0 {
        for y in &mut ch[start * SR..] {
            *y *= factor;
        }
    }
    x
}

fn inspect_section(v: &Audio, b: &Audio, neutral: bool) -> meek_core::prepare::Review {
    let src = Source {
        rate: SR,
        frames: v.len(),
        channels: 2,
    };
    meek_core::prepare::review_inputs(v, b, src.clone(), src, neutral).unwrap()
}

#[test]
fn sustained_backing_changes_are_auditions_only() {
    let base = section_tone(24);
    let change = |factor, start| section_change(&base, factor, start);
    let inspect = inspect_section;
    let louder = change(2., 16);
    let r = inspect(&base, &louder, false);
    assert_eq!(r.sections.len(), 1);
    let note = &r.sections[0];
    assert_eq!((note.start, note.end, note.audition_db), (16 * SR, 24 * SR, 1.5));
    // Both blocks have the same gap. Keep the earliest listening point.
    assert_eq!((note.min_gap_db, note.min_gap_start), (6.02, 16 * SR));
    assert_eq!(r.plan.vocal_db, -1.5);
    assert!(r.plan.rides.is_empty());
    assert_eq!(inspect(&base, &change(0.5, 16), false).sections[0].audition_db, -1.5);
    assert!(inspect(&louder, &louder, false).sections.is_empty());
    assert!(inspect(&base, &change(2., 20), false).sections.is_empty());
    assert!(inspect(&base, &louder, true).sections.is_empty());
    assert!(inspect(&base, &change(0.1, 16), false).sections.is_empty());
    assert!(inspect(&base, &change(0., 16), false).sections.is_empty());
}

#[test]
fn section_backing_edges_use_typical_level_without_changing_the_audition() {
    let voice = section_tone(24);
    for dir in [-1.0_f32, 1.] {
        let mut bed = section_change(&voice, 10_f32.powf(dir * 4. / 20.), 16);
        // Less than 1 dB in the opposite direction leaves the consecutive
        // gap veto alone. The other three seconds still set each block median.
        let edge = if dir < 0. { 16 } else { 23 };
        for (track, original) in bed.0.iter_mut().zip(&voice.0) {
            for i in edge * SR..(edge + 1) * SR {
                track[i] = original[i] * 10_f32.powf(-dir * 0.6 / 20.);
            }
        }
        let r = inspect_section(&voice, &bed, false);
        assert_eq!(r.sections.len(), 1);
        let note = &r.sections[0];
        assert_eq!((note.start, note.end, note.audition_db), (16 * SR, 24 * SR, 1.5 * f64::from(dir)));
        assert_eq!(note.opposing_start_db, (dir < 0.).then_some(0.6));
        assert_eq!(note.opposing_end_db, (dir > 0.).then_some(-0.6));
        assert!(r.plan.rides.is_empty());
    }
}

#[test]
fn section_grid_check_follows_the_original_midpoint_on_a_shifted_timeline() {
    let voice = section_tone(24);
    let bed = section_change(&voice, 2., 16);
    let review = inspect_section(&voice, &bed, false);
    let cue = &review.sections[0];
    let midpoint = cue.start.midpoint(cue.end);
    assert_eq!(cue.shifted_auditions_db[0], Some(1.5));
    // With 3 s added, only one complete block shows the sustained change.
    assert_eq!(cue.shifted_auditions_db[2], None);
    for seconds in 1..=3 {
        let prefix = seconds * SR;
        let shift = |x: &Audio| {
            let mut copy = Audio::zeros(x.len() + prefix);
            for (out, input) in copy.0.iter_mut().zip(&x.0) {
                out[prefix..].copy_from_slice(input);
            }
            copy
        };
        let other = inspect_section(&shift(&voice), &shift(&bed), false);
        let at_midpoint = other
            .sections
            .iter()
            .find(|s| (s.start..s.end).contains(&(midpoint + prefix)))
            .map(|s| s.audition_db);
        assert_eq!(cue.shifted_auditions_db[seconds - 1], at_midpoint);
    }
}

#[test]
fn section_reversal_uses_consecutive_paired_audio_across_block_boundaries() {
    let voice = section_tone(24);
    let gain = |db: f32| 10_f32.powf(db / 20.);
    let center = 20 * SR;
    // The backing rises 4 dB in the last two blocks. Center the excursion
    // on their boundary so a shorter run in each block can add up.
    let inspect = |offset: f32, local: f32, half_ms: usize, gap_ms: usize| {
        let bed = section_change(&voice, gain(offset), 0);
        let mut bed = section_change(&bed, gain(4.), 16);
        let half = half_ms * SR / 1000;
        let gap = gap_ms * SR / 1000;
        for ch in &mut bed.0 {
            for sample in &mut ch[center - half..center + half] {
                *sample *= gain(local - offset - 4.);
            }
            ch[center - gap..center + gap].fill(0.);
        }
        let r = inspect_section(&voice, &bed, false);
        assert_eq!(r.plan.vocal_db, f64::from(offset) - 1.5);
        assert!(r.plan.rides.is_empty());
        r.sections
    };
    assert!(inspect(0., -4., 500, 0).is_empty());
    // The apparent direction of the raw gap reverses after the static fader.
    assert!(inspect(2., 0.5, 400, 0).is_empty());
    assert_eq!(inspect(-2., -0.5, 400, 0)[0].audition_db, 1.5);
    for (db, half, gap) in [(-4., 50, 0), (-0.5, 400, 0), (-4., 400, 100), (4., 50, 50)] {
        assert_eq!(inspect(0., db, half, gap)[0].audition_db, 1.5);
    }
}

#[test]
fn uneven_section_reversal_withholds_both_lifts_and_cuts() {
    let base = section_tone(24);
    for sign in [-1_f32, 1.] {
        let gain = |db: f32| 10_f32.powf(sign * db / 20.);
        let voice = section_change(&section_change(&base, gain(1.4), 16), gain(1.5), 20);
        let clean = inspect_section(&voice, &base, false);
        assert_eq!(clean.sections[0].audition_db, -0.7 * f64::from(sign));
        let mut bed = base.clone();
        for ch in &mut bed.0 {
            for sample in &mut ch[20 * SR - SR / 2..20 * SR + SR / 2] {
                *sample *= gain(6.);
            }
        }
        let changed = inspect_section(&voice, &bed, false);
        assert!(changed.sections.is_empty());
        assert_eq!(changed.plan.rides, clean.plan.rides);
    }
}

#[test]
fn section_audition_is_limited_by_the_weakest_post_fader_gap() {
    let voice = section_tone(24);
    for dir in [-1., 1.] {
        // The fader matches the original 8 dB gap. In the last cell the voice
        // follows the backing by 1.4 dB, so the remaining gap limits the trial.
        let gain = |db: f64| 10_f64.powf(dir * db / 20.) as f32;
        let bed = section_change(&voice, gain(-8.), 0);
        let first = section_change(&bed, gain(4.), 16);
        let lead = section_change(&voice, gain(1.4), 20);
        let inspect = |last| inspect_section(&lead, &section_change(&first, gain(last - 4.), 20), false);
        let r = inspect(2.643);
        assert_eq!(r.plan.vocal_db - r.plan.instrumental_db, -8. * dir - 1.5);
        assert_eq!(r.sections.len(), 1);
        let note = &r.sections[0];
        assert_eq!((note.min_gap_db, note.min_gap_start), (1.24, 20 * SR));
        assert_eq!(note.audition_db, 1.24 * dir);
        // A 0.99 dB residual leaves only one qualifying four-second cell.
        assert!(inspect(2.39).sections.is_empty());
    }
}

#[test]
fn sustained_vocal_changes_are_opposite_auditions_only() {
    // Four unchanged cells establish the baseline even for a three-cell shift.
    let base = section_tone(28);
    let change = |db: f32, start| section_change(&base, 10_f32.powf(db / 20.), start);
    for (db, start) in [(3., 20), (-3., 16)] {
        let r = inspect_section(&change(db, start), &base, false);
        assert_eq!((r.plan.vocal_db, r.plan.instrumental_db), (-1.5, 0.));
        assert!(r.plan.rides.is_empty());
        assert_eq!(r.sections.len(), 1);
        let note = &r.sections[0];
        assert_eq!((note.start, note.end), (start * SR, 28 * SR));
        assert_eq!((note.vocal_change_db, note.backing_change_db), (f64::from(db), 0.));
        assert!(note.audition_db * f64::from(db) < 0. && note.audition_db.abs() <= 1.5);
    }
    let shared = change(3., 20);
    assert!(inspect_section(&shared, &shared, false).sections.is_empty());
    assert!(inspect_section(&shared, &base, true).sections.is_empty());
    for (db, start) in [(3., 24), (-20., 20), (1., 20)] {
        assert!(inspect_section(&change(db, start), &base, false).sections.is_empty());
    }
    assert!(inspect_section(&section_change(&base, 0., 20), &base, false).sections.is_empty());
}

#[test]
fn a_buried_vocal_section_gets_most_of_its_drop_back_but_cuts_stay_small() {
    let base = section_tone(28);
    for (db, expected) in [(-10., 7.), (-8., 5.), (-3., 1.5), (10., -1.5)] {
        let voice = section_change(&base, 10_f32.powf(db / 20.), 20);
        let r = inspect_section(&voice, &base, false);
        assert_eq!(r.sections.len(), 1, "{db}");
        assert_eq!((r.sections[0].basis, r.sections[0].audition_db), ("vocal", expected));
        assert!(r.plan.rides.is_empty());
    }
    // The same gap from a louder backing keeps the small limit.
    let bed = section_change(&base, 10_f32.powf(8. / 20.), 20);
    assert_eq!(inspect_section(&base, &bed, false).sections[0].audition_db, 1.5);
}

#[test]
fn a_long_quiet_take_is_raised_through_backing_drift_and_one_break() {
    let base = section_tone(60);
    let gain = |x: &mut Audio, from: usize, to: usize, db: f32| {
        for ch in &mut x.0 {
            for y in &mut ch[from * SR..to * SR] {
                *y *= 10_f32.powf(db / 20.);
            }
        }
    };
    let mut voice = base.clone();
    gain(&mut voice, 8, 28, -10.);
    let mut bed = base.clone();
    gain(&mut bed, 8, 12, -2.5);
    gain(&mut bed, 20, 24, -14.);
    let r = inspect_section(&voice, &bed, false);
    // The lift is applied, so it is no longer offered as a suggestion.
    assert!(r.sections.is_empty());
    let [ride] = &r.plan.rides[..] else { panic!("{:?}", r.plan.rides) };
    assert_eq!((ride.start, ride.end, ride.gain_db, ride.ramp()), (8 * SR, 28 * SR, 7., 28_800));
    assert!(r.plan.reasons.iter().any(|x| x.contains("Raised 7.0 dB before FX")));
    r.plan.validate().unwrap();
    // A mild drop is often phrasing. It stays a suggestion.
    let mut mild = base.clone();
    gain(&mut mild, 8, 28, -5.);
    let r = inspect_section(&mild, &base, false);
    assert!(r.plan.rides.is_empty() && !r.sections.is_empty());
    // A vocal that drops together with the backing is an arrangement change.
    let mut shared = base.clone();
    gain(&mut shared, 8, 28, -10.);
    let r = inspect_section(&voice, &shared, false);
    assert!(r.sections.is_empty() && r.plan.rides.is_empty());
    // A neutral comparison never moves anything.
    assert!(inspect_section(&voice, &bed, true).plan.rides.is_empty());
}

#[test]
fn the_vocal_follows_a_backing_that_falls_away_or_covers_it() {
    let voice = section_tone(60);
    let shaped = |db: f32| {
        let mut bed = voice.clone();
        for ch in &mut bed.0 {
            for y in &mut ch[20 * SR..32 * SR] {
                *y *= 10_f32.powf(db / 20.);
            }
        }
        inspect_section(&voice, &bed, false)
    };
    // Up to 4 dB of wander is normal on records. Only the rest is ridden, up to 6 dB.
    for (db, expected) in [(-7., -3.), (-9., -5.), (-14., -6.), (7., 3.)] {
        let r = shaped(db);
        let [ride] = &r.plan.rides[..] else {
            panic!("{db} {:?}", r.plan.rides)
        };
        assert!((ride.gain_db - expected).abs() < 0.11, "{db} {ride:?}");
        assert!(
            ride.start.abs_diff(20 * SR) <= 3 * SR / 2 && ride.end.abs_diff(32 * SR) <= 3 * SR / 2,
            "{ride:?}"
        );
        assert_eq!(ride.ramp(), 28_800);
        assert!(r.sections.is_empty());
        r.plan.validate().unwrap();
    }
    for db in [-5., 5., 0.] {
        assert!(shaped(db).plan.rides.is_empty(), "{db}");
    }
    // Half a minute of singing is needed to know what is usual.
    let short = section_tone(28);
    let bed = section_change(&short, 0.3, 20);
    assert!(inspect_section(&short, &bed, false).plan.rides.is_empty());
}

#[test]
fn a_raised_passage_counts_toward_headroom() {
    let mut voice = section_tone(60);
    let bed = section_tone(60);
    for ch in &mut voice.0 {
        for y in &mut ch[8 * SR..28 * SR] {
            *y *= 10_f32.powf(-0.5);
        }
        // One loud sample inside the quiet take becomes the loudest after a lift.
        ch[18 * SR] = 0.7;
    }
    let r = inspect_section(&voice, &bed, false);
    assert_eq!(r.plan.rides.len(), 1);
    let amp = |db: f64| 10_f64.powf(db / 20.);
    let top = 0.7 * amp(r.plan.rides[0].gain_db + r.plan.vocal_db) + 0.06 * amp(r.plan.instrumental_db);
    assert!(top <= amp(-1.) + 1e-6, "{top}");
    assert!(r.plan.instrumental_db < 0.);
}

#[test]
fn adjacent_mild_and_strong_vocal_shifts_offer_half_the_weaker_change() {
    let base = section_tone(28);
    let pair = |first: f32, second: f32| {
        let mut voice = base.clone();
        for ch in &mut voice.0 {
            for (block, db) in ch[20 * SR..].chunks_exact_mut(4 * SR).zip([first, second]) {
                let gain = 10_f32.powf(db / 20.);
                for sample in block {
                    *sample *= gain;
                }
            }
        }
        voice
    };
    for sign in [-1_f32, 1.] {
        for (a, b) in [(1.4, 2.9), (2.9, 1.4)] {
            let r = inspect_section(&pair(sign * a, sign * b), &base, false);
            assert_eq!((r.plan.vocal_db, r.plan.instrumental_db), (-1.5, 0.));
            assert!(r.plan.rides.is_empty());
            assert_eq!(r.sections.len(), 1, "sign={sign}, first={a}");
            let note = &r.sections[0];
            assert_eq!(note.basis, "vocal");
            assert_eq!(note.audition_db, -0.7 * f64::from(sign));
            assert_eq!(note.evidence_start.unwrap_or(note.start), 20 * SR);
            assert_eq!(note.evidence_end.unwrap_or(note.end), 28 * SR);
            assert!(note.start >= 20 * SR && note.start < note.end && note.end <= 28 * SR);
        }
    }
    // Mild alone, one strong block, a reversal, and a same-direction mean below 2 dB.
    for (a, b) in [(-1.4, -1.4), (0., -2.9), (1.4, -2.9), (-1.4, -2.5)] {
        assert!(inspect_section(&pair(a, b), &base, false).sections.is_empty(), "{a}, {b}");
    }
    let shared = pair(-1.4, -2.9);
    assert!(inspect_section(&shared, &shared, false).sections.is_empty());
}

#[test]
fn vocal_section_auditions_stay_inside_the_shift_even_when_evidence_cells_extend_beyond_it() {
    let base = section_tone(44);
    for db in [-3.5_f32, 3.5] {
        let mut shifted = base.clone();
        let gain = 10_f32.powf(db / 20.);
        for ch in &mut shifted.0 {
            for sample in &mut ch[13 * SR..27 * SR] {
                *sample *= gain;
            }
        }
        let r = inspect_section(&shifted, &base, false);
        assert_eq!(r.sections.len(), 1);
        let note = &r.sections[0];
        assert_eq!((note.evidence_start, note.evidence_end), (Some(12 * SR), Some(28 * SR)));
        assert_eq!(note.shifted_auditions_db, [Some(note.audition_db); 3]);
        assert!(note.start >= 13 * SR && note.end <= 27 * SR && note.end >= note.start + 12 * SR);
        assert_eq!((note.start % (SR / 2), note.end % (SR / 2)), (0, 0));
        assert!(note.audition_db * f64::from(db) < 0.);

        // A backing-only change retains the original four-second grid.
        let backing = inspect_section(&base, &shifted, false);
        assert_eq!(backing.sections.len(), 1);
        let note = &backing.sections[0];
        assert_eq!((note.start, note.end), (12 * SR, 28 * SR));
    }
}

#[test]
fn ambience_responds_to_spacing_and_exposure() {
    use meek_core::prepare::ambience;
    let n = 8 * SR;
    let mut voice = Audio::zeros(n);
    let mut bed = Audio::zeros(n);
    for ch in &mut bed.0 {
        ch.fill(0.08);
    }
    for ch in &mut voice.0 {
        for phrase in ch.chunks_mut(SR) {
            phrase[..SR * 8 / 10].fill(0.08);
        }
    }
    let src = Source {
        rate: SR,
        frames: n,
        channels: 2,
    };
    let mut p = plan(&voice, &bed, src.clone(), src, false).unwrap();
    // Control the phrase boundaries independently of the spectral activity detector.
    p.phrases = (0..8).map(|i| [i * SR, i * SR + SR * 8 / 10]).collect();
    p.vocal_db = 0.;
    p.instrumental_db = 0.;
    let inspect = |bed: &Audio, ms| ambience(&voice, bed, &p, &[], ms);
    let clear = inspect(&bed, 120.);
    assert_eq!((clear.tested_starts, clear.overlapping_starts), (7, 0));
    assert_eq!((clear.coincident_starts, clear.sustained_coincident_starts), (0, 0));
    assert_eq!((clear.room_db, clear.echo_db), (Some(-18.), Some(-26.)));
    assert_eq!(clear, inspect(&bed, 120.));
    // An exposed opening has no preceding backing to trigger a transition.
    // Use the same backing floor as for an almost silent opening.
    let mut opening = bed.clone();
    for ch in &mut opening.0 {
        ch[..2 * SR].fill(0.);
    }
    let silent = inspect(&opening, 120.);
    assert_eq!((silent.room_db, silent.echo_db), (Some(-22.), Some(-28.)));
    for ch in &mut opening.0 {
        ch[..2 * SR].fill(0.0002);
    }
    let quiet = inspect(&opening, 120.);
    assert_eq!((silent.room_db, silent.echo_db), (quiet.room_db, quiet.echo_db));
    for ch in &mut opening.0 {
        ch[..6 * SR].fill(0.);
    }
    let sparse = inspect(&opening, 120.);
    assert_eq!((sparse.room_db, sparse.echo_db), (None, None));
    let clash = inspect(&bed, 300.);
    assert_eq!(clash.overlapping_starts, 7);
    assert_eq!((clash.coincident_starts, clash.sustained_coincident_starts), (7, 7));
    assert_eq!(clash.reason, "echo_overlaps_entries");
    assert_eq!(clash.echo_db, None);
    assert_eq!(clash.echo_entry, None);
    assert_eq!(clear.echo_entry, None);
    assert_eq!(clear.room_gap.as_ref().unwrap().start, SR * 8 / 10);
    for ch in &mut bed.0 {
        ch[4 * SR..].fill(0.01);
    }
    let exposed = inspect(&bed, 120.);
    assert_eq!((exposed.room_db, exposed.echo_db), (Some(-22.), Some(-28.)));
    assert_eq!(inspect(&Audio::zeros(SR), 120.).room_db, None);
    assert_eq!(inspect(&bed, f64::NAN).room_db, None);
}

#[test]
fn echo_entry_counts_distinguish_a_glancing_repeat_from_sustained_activity() {
    use meek_core::{dsp::HOP, prepare::ambience};
    let mut voice = Audio::zeros(9 * SR);
    let mut bed = Audio::zeros(voice.len());
    let mut phrases = vec![];
    for ch in &mut bed.0 {
        ch.fill(0.08);
    }
    // At a 250 ms tap the first five repeats cover the full entry. Leave
    // the sixth at the boundary and the last two well clear.
    for (i, hops) in [83, 83, 83, 83, 83, 75, 65, 65, 65].into_iter().enumerate() {
        let end = i * SR + hops * HOP;
        phrases.push([i * SR, end]);
        for ch in &mut voice.0 {
            ch[i * SR..end].fill(0.08);
        }
    }
    let src = Source {
        rate: SR,
        frames: voice.len(),
        channels: 2,
    };
    let mut p = plan(&voice, &bed, src.clone(), src, false).unwrap();
    p.phrases = phrases;
    p.vocal_db = 0.;
    p.instrumental_db = 0.;
    let before = ambience(&voice, &bed, &p, &[], 250.);
    assert_eq!((before.tested_starts, before.overlapping_starts), (8, 5));
    assert_eq!((before.coincident_starts, before.sustained_coincident_starts), (5, 5));
    assert_eq!((before.room_db, before.echo_db), (Some(-18.), Some(-26.)));

    let edge = p.phrases[5][1];
    p.phrases[5][1] = edge + 8 * HOP;
    // A repeat in the first hop can finish just as the new voice starts
    // in the second. Two separate matches still need not be consecutive.
    for (offsets, first, counts) in [
        (&[0][..], 0., (5, 5)),
        (&[0][..], 0.08, (6, 5)),
        (&[0, 7][..], 0.08, (6, 5)),
        (&[6, 7][..], 0.08, (6, 6)),
    ] {
        for ch in &mut voice.0 {
            ch[6 * SR..6 * SR + HOP].fill(first);
            ch[edge..edge + 8 * HOP].fill(0.);
            for &offset in offsets {
                ch[edge + offset * HOP..edge + (offset + 1) * HOP].fill(0.08);
            }
        }
        let result = ambience(&voice, &bed, &p, &[], 250.);
        assert_eq!((result.tested_starts, result.overlapping_starts), (8, 6));
        assert_eq!((result.coincident_starts, result.sustained_coincident_starts), counts);
        assert_eq!(result.reason, "echo_overlaps_entries");
        assert_eq!((result.room_db, result.echo_db, result.echo_entry), (before.room_db, None, None));
    }
}

#[test]
fn responsive_inserts_distinguish_section_lifts_from_repeated_peaks() {
    use meek_core::prepare::review_with_inserts;
    let src = Source {
        rate: SR,
        frames: 8 * SR,
        channels: 2,
    };
    let audio = |level: fn(usize) -> f64| {
        let mut a = Audio::zeros(src.frames);
        for ch in &mut a.0 {
            for (i, sample) in ch.iter_mut().enumerate() {
                *sample = (level(i) * (std::f64::consts::TAU * 350. * i as f64 / SR as f64).sin()) as f32;
            }
        }
        a
    };
    let bed = audio(|_| 0.08);
    let inspect = |x: &Audio, enabled| review_with_inserts(x, &bed, src.clone(), src.clone(), false, enabled).unwrap();
    let lift = audio(|i| if i < 4 * SR { 0.05 } else { 0.13 });
    let old = inspect(&lift, false);
    let new = inspect(&lift, true);
    assert_eq!(old.plan, new.plan);
    assert!(old.foundation.unwrap().leveling_threshold_db.is_some());
    let settings = new.foundation.unwrap();
    assert_eq!(settings.eq_gain_db, Some(-1.5));
    assert!(settings.leveling_threshold_db.is_none());
    assert_eq!(settings.response.unwrap().peak_windows, 0);
    let steady = audio(|i| if i % SR < SR * 4 / 10 { 0.11 } else { 0.05 });
    // Clear peaks, but no more movement than a finished record.
    let f = inspect(&steady, true).foundation.unwrap();
    assert!(f.response.unwrap().peak_windows >= 3 && f.leveling_threshold_db.is_none());
    let repeated = audio(|i| if i % SR < SR * 4 / 10 { 0.13 } else { 0.05 });
    let f = inspect(&repeated, true).foundation.unwrap();
    let r = f.response.unwrap();
    assert!(r.peak_windows >= 3);
    assert!((1.5..2.).contains(&r.leveling_ratio.unwrap()));
    assert_eq!(r.deess_ratio, None);
    let isolated = audio(|i| {
        if (SR * 4 / 10..SR * 6 / 10).contains(&(i % SR)) {
            0.14
        } else {
            0.05
        }
    });
    let reviewed = inspect(&isolated, true);
    assert!(!reviewed.plan.rides.is_empty());
    assert!(reviewed.foundation.unwrap().leveling_threshold_db.is_none());
}

mod controls;
mod recovery;
mod resonance;
mod stack;

// Four identical two-second cells. All transitions are at zero crossings.
fn review_ride_cell(level: impl Fn(usize) -> f64) -> meek_core::prepare::Review {
    review_ride_export(level, 0., true)
}

fn review_ride_export(level: impl Fn(usize) -> f64, trim_db: f64, responsive: bool) -> meek_core::prepare::Review {
    review_paired_export(level, |_| 0.04, trim_db, responsive)
}

fn review_paired_export(
    level: impl Fn(usize) -> f64,
    bed_level: impl Fn(usize) -> f64,
    trim_db: f64,
    responsive: bool,
) -> meek_core::prepare::Review {
    let ms = |i: usize| i % (2 * SR) * 1000 / SR;
    review_timed_export(8, |i| level(ms(i)), |i| bed_level(ms(i)), trim_db, responsive)
}

fn review_timed_export(
    seconds: usize,
    level: impl Fn(usize) -> f64,
    bed_level: impl Fn(usize) -> f64,
    trim_db: f64,
    responsive: bool,
) -> meek_core::prepare::Review {
    review_timed_carrier(seconds, level, bed_level, |_| 800., trim_db, responsive)
}

fn review_timed_carrier(
    seconds: usize,
    level: impl Fn(usize) -> f64,
    bed_level: impl Fn(usize) -> f64,
    bed_hz: impl Fn(usize) -> f64,
    trim_db: f64,
    responsive: bool,
) -> meek_core::prepare::Review {
    use meek_core::prepare::review_with_inserts;
    let gain = 10_f64.powf(trim_db / 20.);
    let src = Source {
        rate: SR,
        frames: seconds * SR,
        channels: 2,
    };
    let mut voice = Audio::zeros(src.frames);
    let mut bed = Audio::zeros(src.frames);
    for (v, b) in voice.0.iter_mut().zip(&mut bed.0) {
        for (i, (lead, backing)) in v.iter_mut().zip(b).enumerate() {
            let phase = std::f64::consts::TAU * i as f64 / SR as f64;
            *lead = (gain * level(i) * (1000. * phase).sin()) as f32;
            *backing = (gain * bed_level(i) * (bed_hz(i) * phase).sin()) as f32;
        }
    }
    review_with_inserts(&voice, &bed, src.clone(), src, false, responsive).unwrap()
}

#[test]
fn leveling_counts_from_the_first_dry_hop_and_reports_project_times() {
    use meek_core::dsp::HOP;
    // At +370 ms a project-second boundary bisects the first crest.
    // With the middle crest present, 60% of the next second is loud.
    for pad in [0, 37, 50, 137] {
        for middle in [true, false] {
            let time = |i: usize| (i / HOP).checked_sub(pad).filter(|&t| t < 400);
            let high = 0.04 * 10_f64.powf(8. / 20.);
            let voice = |i| match time(i) {
                Some(143..183 | 320..360) => high,
                Some(220..260) if middle => high,
                Some(_) => 0.04,
                None => 0.,
            };
            let bed = |i| if time(i).is_some() { 0.04 } else { 0. };
            let review = review_timed_export(6, voice, bed, 0., true);
            assert!(review.plan.rides.is_empty());
            let f = review.foundation.unwrap();
            let r = f.response.unwrap();
            assert!(r.deess_spans.is_empty());
            assert_eq!((r.post_ride_frames, r.post_ride_range_db), (400, Some(8.)));
            assert_eq!((r.active_windows, r.peak_windows), (4, if middle { 3 } else { 2 }), "pad={pad}");
            assert_eq!(r.first_peak_start, Some(pad * HOP + SR));
            assert_eq!(f.leveling_threshold_db, middle.then_some(-24.));
            assert_eq!(r.leveling_ratio, middle.then_some(1.8));
            let end = (pad + 183) * HOP;
            assert_eq!(
                r.leveling_check.map(|c| (c.peak, c.recovery)),
                middle.then_some(([end - 4 * HOP, end], [end, end + 4 * HOP]))
            );
        }
    }
}

#[test]
fn split_crest_after_a_quiet_pickup_cannot_count_twice_for_leveling() {
    use meek_core::dsp::HOP;
    for start in [9, 10] {
        let voice = |i: usize| match i / HOP {
            180..220 | 357..397 => 0.04 * 10_f64.powf(8. / 20.),
            37..437 => 0.04,
            t if (start..start + 18).contains(&t) => 0.01,
            _ => 0.,
        };
        let bed = |i: usize| match i / HOP {
            9..28 => 0.01,
            37..437 => 0.04,
            _ => 0.,
        };
        let review = review_timed_export(5, voice, bed, 0., true);
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!(r.post_ride_frames, 418);
        assert_eq!(r.peak_windows, 2);
        assert!(f.leveling_threshold_db.is_none());
    }
}

#[test]
fn a_counted_tail_cannot_hide_a_separate_crest_after_a_quiet_pickup() {
    use meek_core::dsp::HOP;
    // The window starting at hop 209 contains 11 hops of the first crest
    // plus 40 of the next. At 210 it contains only 50 high hops in total.
    for (pickup, first, second, shared, gap, peaks) in [
        (9, 180..220, 257..297, false, None, 3),
        (10, 180..220, 257..297, false, None, 3),
        (9, 175..222, 250..288, false, None, 3),
        (9, 180..220, 257..297, true, None, 2),
        (9, 180..220, 257..297, false, Some(240), 2),
        // An observed return just before the join breaks proof of continuity.
        (9, 180..220, 257..297, false, Some(208), 2),
        // One uninterrupted rise. Its continuation cannot supply a count.
        (9, 180..220, 220..234, false, None, 2),
        // A 70 ms blip clears the shortened window's P90. It follows
        // closely enough that it is not isolated for a pre-FX ride.
        (9, 195..253, 263..270, false, None, 2),
    ] {
        let high = 0.04 * 10_f64.powf(8. / 20.);
        let voice = |i: usize| match i / HOP {
            240 if gap == Some(240) => 0.,
            208 if gap == Some(208) => 0.04,
            t if first.contains(&t) || second.contains(&t) || (357..397).contains(&t) => high,
            37..437 => 0.04,
            t if (pickup..pickup + 18).contains(&t) => 0.01,
            _ => 0.,
        };
        let bed = |i: usize| match i / HOP {
            t if shared && second.contains(&t) => high,
            9..28 => 0.01,
            37..437 => 0.04,
            _ => 0.,
        };
        let review = review_timed_export(5, voice, bed, 0., true);
        assert!(review.plan.rides.is_empty(), "{pickup} {first:?} {second:?}");
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert!(r.deess_spans.is_empty());
        assert_eq!(r.post_ride_frames, if gap == Some(240) { 417 } else { 418 });
        assert_eq!(r.post_ride_range_db, Some(8.));
        assert_eq!(
            (r.active_windows, r.peak_windows),
            (4, peaks),
            "{pickup} {first:?} {second:?} shared={shared} gap={gap:?}"
        );
        assert_eq!(f.leveling_threshold_db, (peaks == 3).then_some(-24.));
        assert_eq!(r.leveling_ratio, (peaks == 3).then_some(1.8));
        // A count recovered from a prefix must not qualify that entire window
        // for the release check. Prefer the ordinary later peak in that case.
        let end = if pickup == 9 { 397 * HOP } else { 220 * HOP };
        assert_eq!(
            r.leveling_check.map(|c| (c.peak, c.recovery)),
            (peaks == 3).then_some(([end - 4 * HOP, end], [end, end + 4 * HOP]))
        );
    }
}

#[test]
fn a_mostly_shared_first_peak_cannot_supply_evidence_for_a_retry() {
    use meek_core::dsp::HOP;
    let high = 0.04 * 10_f64.powf(0.4);
    for (delay, lift, count) in [(0, 8., 1), (2, 8., 2), (10, 8., 2), (29, 8., 3), (0, 4., 3)] {
        let voice = |i: usize| match i / HOP {
            180..220 | 257..297 | 357..397 => high,
            37..437 => 0.04,
            9..27 => 0.01,
            _ => 0.,
        };
        let bed = |i: usize| match i / HOP {
            t if (180 + delay..220).contains(&t) => 0.04 * 10_f64.powf(lift / 20.),
            37..437 => 0.04,
            9..28 => 0.01,
            _ => 0.,
        };
        let review = review_timed_export(5, voice, bed, 0., true);
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert!(r.deess_spans.is_empty());
        assert_eq!(r.peak_windows, count, "delay {delay}, backing {lift} dB");
        assert_eq!(f.leveling_threshold_db, (count == 3).then_some(-24.));
    }
}

#[test]
fn changing_the_backing_tone_cannot_hide_an_aligned_rise_from_the_retry() {
    use meek_core::dsp::HOP;
    // At 50 Hz the centered K-weighted rise can fall below the shared
    // threshold. Ten ms still spans one half-cycle at constant RMS.
    for first in [169, 180] {
        for bed_lift in [0., 4., 8.] {
            let middle = |i: usize| (257..297).contains(&(i / HOP));
            let voice = |i: usize| match i / HOP {
                t if (first..first + 40).contains(&t) || middle(i) || (357..397).contains(&t) => 0.04 * 10_f64.powf(0.4),
                37..437 => 0.04,
                9..27 => 0.01,
                _ => 0.,
            };
            let bed = |i: usize| match i / HOP {
                257..297 => 0.04 * 10_f64.powf(bed_lift / 20.),
                37..437 => 0.04,
                9..28 => 0.01,
                _ => 0.,
            };
            let hz = |i| if middle(i) { 50. } else { 800. };
            let review = review_timed_carrier(5, voice, bed, hz, 0., true);
            assert!(review.plan.rides.is_empty());
            let f = review.foundation.unwrap();
            let r = f.response.unwrap();
            assert!(r.deess_spans.is_empty());
            let independent = bed_lift < 8.;
            assert_eq!(
                r.peak_windows,
                if independent { 3 } else { 2 },
                "first {first}, backing {bed_lift} dB"
            );
            assert_eq!(f.leveling_threshold_db, independent.then_some(-24.));
            assert_eq!(r.leveling_ratio, independent.then_some(1.8));
        }
    }
}

#[test]
fn leveling_spares_shared_crests_but_keeps_independent_vocal_contrast() {
    let voice = |ms| if (300..700).contains(&ms) { 0.12 } else { 0.04 };
    // The same 9.54 dB vocal crest repeats every other second. A 3.52 dB
    // backing lift still leaves 6.02 dB of independent vocal contrast.
    for (start, peak, expected) in [(300, 0.12, 0), (300, 0.04, 4), (300, 0.02, 4), (900, 0.12, 4), (300, 0.06, 4)] {
        let bed = |ms| if (start..start + 400).contains(&ms) { peak } else { 0.04 };
        let review = review_paired_export(voice, bed, 0., true);
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!((r.peak_windows, r.active_windows), (expected, 8), "backing {peak} at {start} ms");
        assert_eq!(f.leveling_threshold_db.is_some(), expected > 0);
        assert_eq!(r.leveling_ratio.is_some(), expected > 0);
    }
}

#[test]
fn a_shared_section_lift_cannot_supply_the_deciding_leveling_peak() {
    use meek_core::prepare::review_with_inserts;
    let src = Source {
        rate: SR,
        frames: 40 * SR,
        channels: 2,
    };
    // The smaller crest two seconds into the section qualifies only with a vocal-only lift.
    // Four independent crests elsewhere still justify leveling either way.
    for (count, vocal_db, bed_db, peaks, active, start) in [
        (3, 0., 0., 3, 31, 16),
        (3, 3., 0., 4, 33, 16),
        (3, 3., 3., 3, 33, 16),
        (4, 3., 3., 4, 33, 16),
        (3, 3., 3., 3, 31, 14),
        (3, 3., 0., 4, 31, 14),
    ] {
        let mut voice = Audio::zeros(src.frames);
        let mut bed = Audio::zeros(src.frames);
        for i in 0..src.frames {
            let t = i as f64 / SR as f64;
            let second = i / SR;
            let hit = (0.3..0.7).contains(&(t - second as f64));
            let level = if hit && [2, 6, 10, 26][..count].contains(&second) {
                0.12
            } else if hit && second == start + 2 {
                0.063
            } else if second % 4 == 3 {
                0.08
            } else if second % 4 == 1 || [28, 32, 36].contains(&second) {
                0.032
            } else {
                0.04
            };
            // Preserve the 50 ms ramps and equal-power mono-to-stereo conversion.
            let ramp = (20. * (t - start as f64).min((start + 8) as f64 - t)).clamp(0., 1.);
            let tone = |hz: f64, amplitude: f64, db: f64| {
                let phase = i as f64 * std::f64::consts::TAU * hz / SR as f64;
                (amplitude * 10_f64.powf(db * ramp / 20.) * phase.sin()) as f32 * std::f32::consts::FRAC_1_SQRT_2
            };
            let lead = tone(1000., level, vocal_db);
            let backing = tone(800., 0.04, bed_db);
            for ch in 0..2 {
                voice.0[ch][i] = lead;
                bed.0[ch][i] = backing;
            }
        }
        let review = review_with_inserts(&voice, &bed, src.clone(), src.clone(), false, true).unwrap();
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!((r.peak_windows, r.active_windows), (peaks, active), "{count} {vocal_db} {bed_db}");
        assert_eq!(f.leveling_threshold_db.is_some(), peaks == 4);
        assert_eq!(r.leveling_ratio.is_some(), peaks == 4);
    }
}

#[test]
fn shared_section_discount_requires_backing_support_during_the_vocal_crest() {
    use meek_core::prepare::review_with_inserts;
    let src = Source {
        rate: SR,
        frames: 21 * SR,
        channels: 2,
    };
    // At 21 seconds the grid starting at 1 s gains its fifth complete block.
    // Both sources rise 8 dB from 6 to 14 s except in three peak seconds.
    // The vocal returns to baseline there, with a 400 ms independent crest.
    let render = |hz: f64, frames: usize, width_ms: usize, center_db: f64, outer_db: f64| {
        let mut audio = Audio::zeros(frames);
        for i in 0..frames {
            let second = i / SR;
            let ms = i % SR * 1000 / SR;
            let db = if [7, 9, 12].contains(&second) {
                if (500 - width_ms / 2..500 + width_ms / 2).contains(&ms) {
                    center_db
                } else {
                    outer_db
                }
            } else if (6..14).contains(&second) {
                8.
            } else {
                0.
            };
            let phase = std::f64::consts::TAU * hz * i as f64 / SR as f64;
            let sample = (0.04 * 10_f64.powf(db / 20.) * phase.sin()) as f32;
            for ch in &mut audio.0 {
                ch[i] = sample;
            }
        }
        audio
    };
    let voice = render(1000., src.frames, 400, 14., 0.);
    // At 480 ms the backing median is still high. A 4 dB lift under
    // the crest leaves it above threshold, while an 8 dB lift does not.
    for (tail, width, db, peaks) in [
        (SR / 100, 480, 0., 3),
        (0, 520, 0., 3),
        (0, 480, 0., 3),
        (0, 480, 4., 3),
        (0, 480, 8., 0),
    ] {
        let bed_src = Source {
            frames: src.frames - tail,
            ..src.clone()
        };
        let bed = render(800., bed_src.frames, width, db, 8.);
        let review = review_with_inserts(&voice, &bed, src.clone(), bed_src, false, true).unwrap();
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!(
            (r.peak_windows, r.active_windows),
            (peaks, 16),
            "tail={tail}, width={width}, db={db}"
        );
        assert_eq!(r.post_ride_range_db, Some(8.));
        assert_eq!(f.leveling_threshold_db, (peaks == 3).then_some(-24.));
        assert_eq!(r.leveling_ratio, (peaks == 3).then_some(1.8));
    }

    // Padding cannot supply the last missing hop of the fifth block.
    let pad = 37 * SR / 100;
    let padded = |x: &Audio| {
        let mut out = Audio::zeros(pad + x.len());
        for (to, from) in out.0.iter_mut().zip(&x.0) {
            to[pad..].copy_from_slice(from);
        }
        out
    };
    let voice = padded(&voice);
    for (tail, peaks) in [(0, 0), (SR / 100, 3)] {
        let bed = padded(&render(800., src.frames - tail, 480, 8., 8.));
        let vocal = Source {
            frames: voice.len(),
            ..src.clone()
        };
        let backing = Source {
            frames: bed.len(),
            ..src.clone()
        };
        let review = review_with_inserts(&voice, &bed, vocal, backing, false, true).unwrap();
        assert_eq!(review.foundation.unwrap().response.unwrap().peak_windows, peaks, "tail={tail}");
    }
}

#[test]
fn shared_short_accents_cannot_trigger_leveling_after_skipping_rides() {
    let accent = |ms: usize| if (400..600).contains(&(ms % 1000)) { 0.12 } else { 0.04 };
    for trim in [0., -12.] {
        let review = review_paired_export(accent, accent, trim, true);
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!((r.peak_windows, r.active_windows, r.post_ride_frames), (0, 8, 800));
        assert_eq!(r.post_ride_range_db, Some(9.54));
        assert_eq!((f.leveling_threshold_db, r.leveling_check), (None, None));
    }
}

#[test]
fn a_shared_last_crest_stays_out_when_half_a_window_is_loud() {
    use meek_core::dsp::HOP;
    use std::f64::consts::TAU;
    // A soft pickup anchors the bins 180 ms before the main phrase.
    // The final window has 40 strong hops. Exactly 40 low ones leave
    // both medians sensitive to smearing at the backing onset.
    for (last, bed_lift, shared) in [
        (79, 8., true),
        (80, 8., true),
        (81, 8., true),
        (85, 8., true),
        (86, 8., true),
        (80, 0., false),
        (85, 0., false),
        (80, 5.99, false),
        (80, 6.01, true),
        (81, 4.99, false),
        (81, 5.01, true),
    ] {
        let frames = (400 + last) * HOP;
        let mut voice = Audio::zeros(frames);
        let mut bed = Audio::zeros(frames);
        for i in 0..frames {
            let hop = i / HOP;
            let t = TAU * i as f64 / SR as f64;
            let loud = 0.04 * 10_f64.powf(0.4);
            let accent = [161, 281, 401].into_iter().any(|s| (s..s + 40).contains(&hop));
            let amp = |high| {
                if hop < 18 {
                    0.01
                } else if high {
                    loud
                } else {
                    0.04
                }
            };
            for ch in &mut voice.0 {
                ch[i] = (amp(accent) * (1000. * t).sin()) as f32;
            }
            for ch in &mut bed.0 {
                let gain = if hop >= 401 && accent { 10_f64.powf(bed_lift / 20.) } else { 1. };
                ch[i] = (amp(false) * gain * (800. * t).sin()) as f32;
            }
        }
        let source = Source {
            rate: SR,
            frames,
            channels: 2,
        };
        let review = meek_core::prepare::review_with_inserts(&voice, &bed, source.clone(), source, false, true).unwrap();
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!(r.peak_windows, if shared { 2 } else { 3 }, "last {last} backing {bed_lift} dB");
        assert_eq!(f.leveling_threshold_db, (!shared).then_some(-24.));
        assert_eq!(r.leveling_ratio, (!shared).then_some(1.8));
    }
}

#[test]
fn a_sustained_lift_crossing_a_second_is_not_a_pair_of_crests() {
    // Shift the same four 720 ms lifts from one second into two adjacent seconds.
    for start in [200, 640] {
        let reviewed = review_ride_cell(|ms| if (start..start + 720).contains(&ms) { 0.12 } else { 0.04 });
        assert!(reviewed.plan.rides.is_empty());
        assert_eq!(reviewed.observations.iter().filter(|n| n.kind == "sustained_lift").count(), 4);
        let f = reviewed.foundation.unwrap();
        let response = f.response.unwrap();
        assert_eq!(response.post_ride_range_db, Some(9.54));
        assert_eq!(
            (response.peak_windows, f.leveling_threshold_db, response.leveling_ratio),
            (0, None, None),
            "lift at {start} ms"
        );
    }
}

// Gain in dB above the 0.04 baseline. The 720 ms plateau excludes both ramps.
fn held_rise(ms: f64, center: usize, ramp: usize) -> f64 {
    let edge = ((ms - center as f64).abs() - 360.).max(0.);
    6. * (1. - edge / ramp as f64).max(0.)
}

#[test]
fn ramped_holds_do_not_supply_multiple_leveling_peaks() {
    use meek_core::dsp::HOP;
    // Two 720 ms plateaus in one phrase. Only the separate 200 ms accents
    // should receive rides. Moving the plateaus cannot create extra crests.
    for (center, ramp, accent) in [
        (1000, 100, true),
        (1000, 150, false),
        (900, 150, true),
        (1100, 150, true),
        (1500, 150, false),
        (1500, 100, false),
    ] {
        let voice = |i: usize| {
            let t = (i % (3 * SR)) as f64 * 1000. / SR as f64;
            let db = if accent && (2300.0..2500.).contains(&t) {
                6.
            } else {
                held_rise(t, center, ramp)
            };
            0.04 * 10_f64.powf(db / 20.)
        };
        let review = review_timed_export(6, voice, |_| 0.04, 0., true);
        assert_eq!(review.plan.phrases, [[0, 6 * SR]]);
        assert_eq!((review.plan.vocal_db, review.plan.instrumental_db), (-1.5, 0.));
        assert_eq!(review.plan.rides.len(), if accent { 2 } else { 0 });
        for (i, ride) in review.plan.rides.iter().enumerate() {
            assert_eq!(ride.gain_db, -3.);
            assert_eq!(ride.start, i * 3 * SR + 231 * HOP);
            assert_eq!(ride.end, i * 3 * SR + 250 * HOP);
        }
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!(r.post_ride_range_db, Some(6.));
        assert_eq!((r.peak_windows, f.leveling_threshold_db), (0, None), "center={center}, ramp={ramp}");
        let lifts: Vec<_> = review.observations.iter().filter(|n| n.kind == "sustained_lift").collect();
        assert_eq!(lifts.len(), 2);
        for (i, lift) in lifts.iter().enumerate() {
            let middle = i * 3 * SR + center * SR / 1000;
            assert!(lift.start <= middle - 36 * HOP && lift.end >= middle + 36 * HOP);
            assert_eq!(lift.value, if ramp == 100 { 5.38 } else { 6. });
        }
    }
}

#[test]
fn asymmetric_hold_cannot_supply_the_deciding_crest() {
    // Only the hold moves. Two separate 400 ms peaks are insufficient,
    // while adding a third should still enable leveling at the same settings.
    for (center, slow_in) in [(3000, true), (3007, false), (3500, true)] {
        for third in [false, true] {
            let voice = |i: usize| {
                let t = i as f64 * 1000. / SR as f64;
                let peak = [1500., 7500.].iter().any(|&c| (t - c).abs() < 200.) || third && (5300.0..5700.).contains(&t);
                let offset = t - f64::from(center);
                let ramp = if (offset < 0.) == slow_in { 320. } else { 40. };
                let edge = ((offset.abs() - 320.) / ramp).clamp(0., 1.);
                let db = if peak {
                    8.
                } else {
                    4. * (1. + (std::f64::consts::PI * edge).cos())
                };
                0.04 * 10_f64.powf(db / 20.)
            };
            let report = review_timed_export(9, voice, |_| 0.04, 0., true);
            assert!(report.plan.rides.is_empty());
            let f = report.foundation.unwrap();
            let r = f.response.unwrap();
            assert_eq!((r.post_ride_frames, r.post_ride_range_db), (900, Some(8.)));
            assert_eq!(r.peak_windows, if third { 3 } else { 2 }, "center={center}, slow_in={slow_in}");
            assert_eq!(f.leveling_threshold_db, third.then_some(-24.));
            assert_eq!(r.leveling_ratio, third.then_some(1.8));
            assert_eq!(report.observations.iter().filter(|n| n.kind == "sustained_lift").count(), 1);
        }
    }
}

#[test]
fn independent_crests_survive_ramped_holds() {
    // An independent 400 ms peak shares a second with a gradual rise.
    // A second control places the independent accent on the hold itself.
    for embedded in [false, true] {
        let review = review_timed_export(
            9,
            |i| {
                let t = (i % (3 * SR)) as f64 * 1000. / SR as f64;
                let (peak, center) = if embedded { (1400.0..1600., 1500) } else { (100.0..500., 1250) };
                let db = if peak.contains(&t) { 12. } else { held_rise(t, center, 150) };
                0.04 * 10_f64.powf(db / 20.)
            },
            |_| 0.04,
            0.,
            true,
        );
        assert!(review.plan.rides.is_empty());
        let lifts = review.observations.iter().filter(|n| n.kind == "sustained_lift").count();
        assert_eq!(lifts, if embedded { 0 } else { 3 });
        let r = review.foundation.unwrap().response.unwrap();
        assert_eq!(r.peak_windows, 3);
        assert_eq!(r.first_peak_start, Some(if embedded { SR } else { 0 }));
    }
}

#[test]
fn flat_shoulders_do_not_extend_the_lift_reference() {
    // The 6 dB hold rises only 4 dB above its flat exit. A gradual
    // entrance must not let the detector look past that exit.
    for ramp_in in [false, true] {
        let voice = |i: usize| {
            let t = (i % (3 * SR)) as f64 * 1000. / SR as f64;
            let db = if ramp_in && t < 1000. {
                held_rise(t, 1000, 150)
            } else if (640.0..1360.).contains(&t) {
                6.
            } else if (490.0..1510.).contains(&t) {
                2.
            } else {
                0.
            };
            0.04 * 10_f64.powf(db / 20.)
        };
        let report = review_timed_export(6, voice, |_| 0.04, 0., true);
        assert!(report.observations.iter().all(|n| n.kind != "sustained_lift"));
    }

    // Both contrasts clear 5 dB, but the two flat references disagree
    // by 3 dB. That mismatch alone is not evidence of a ramp.
    let uneven = |i: usize| {
        let db = match i * 1000 / SR {
            490..640 => 3.,
            640..1360 => 9.,
            _ => 0.,
        };
        0.04 * 10_f64.powf(db / 20.)
    };
    let report = review_timed_export(4, uneven, |_| 0.04, 0., true);
    assert!(report.observations.iter().all(|n| n.kind != "sustained_lift"));
}

#[test]
fn quieter_exports_keep_independent_crests_until_the_leveling_gate() {
    let level = |ms| match ms {
        300..700 => 0.12,
        940..1090 => 0.076,
        _ => 0.04,
    };
    // The 85th percentile is the 0.12 sine at -21.4267 dBFS plus trim.
    // Trims of -14.55 and -14.6 straddle -36 dBFS before threshold rounding.
    for (trim, threshold) in [(0., -22.4), (-12., -34.4), (-14., -36.4), (-14.5, -36.9), (-14.55, -37.)] {
        let review = review_ride_export(level, trim, true);
        assert_eq!(review.plan.rides.len(), 4);
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!(f.leveling_threshold_db, Some(threshold));
        assert!(r.leveling_below_gate_dbfs.is_none());
        assert_eq!((r.peak_windows, r.active_windows, r.post_ride_frames), (4, 8, 784));
        assert_eq!((r.post_ride_range_db, r.leveling_ratio), (Some(9.54), Some(1.95)));
        assert_eq!(r.leveling_check.unwrap().peak, [660 * SR / 1000, 700 * SR / 1000]);
    }
    let fixed = review_ride_export(level, -14.5, false).foundation.unwrap();
    assert_eq!(fixed.leveling_threshold_db, Some(-32.));
    assert!(fixed.response.is_none());
    let below = review_ride_export(level, -14.6, true).foundation.unwrap();
    let r = below.response.unwrap();
    assert_eq!(r.post_ride_range_db, Some(9.54));
    assert_eq!((r.peak_windows, r.leveling_below_gate_dbfs), (4, Some(-36.03)));
    assert_eq!((below.leveling_threshold_db, r.leveling_ratio), (None, None));
    assert!(r.leveling_check.is_none() && r.estimated_crest_reduction_db.is_none());
}

#[test]
fn a_lower_leveling_floor_does_not_promote_steady_or_already_ridden_exports() {
    for accented in [false, true] {
        let level = |ms| {
            if accented && (400..600).contains(&(ms % 1000)) {
                0.12
            } else {
                0.04
            }
        };
        let review = review_ride_export(level, -10.5, true);
        assert_eq!(review.plan.rides.len(), if accented { 8 } else { 0 });
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!(r.post_ride_range_db, Some(if accented { 6.54 } else { 0. }));
        assert_eq!(r.peak_windows, 0);
        assert_eq!((f.leveling_threshold_db, r.leveling_ratio), (None, None));
    }
}

#[test]
fn boundary_ride_preserves_independent_peaks_in_either_neighboring_second() {
    // The 400 ms rise is too long for a ride. Mirror it across the boundary
    // without moving the 150 ms accent that spans both analysis windows.
    for start in [300, 1300] {
        for accent in [false, true] {
            let review = review_ride_cell(|ms| {
                if (start..start + 400).contains(&ms) {
                    0.12
                } else if accent && (940..1090).contains(&ms) {
                    0.076
                } else {
                    0.04
                }
            });
            assert_eq!(review.plan.rides.len(), if accent { 4 } else { 0 });
            for (n, ride) in review.plan.rides.iter().enumerate() {
                let boundary = (2 * n + 1) * SR;
                assert!(ride.start < boundary && ride.end > boundary);
            }
            let f = review.foundation.unwrap();
            let r = f.response.unwrap();
            assert_eq!((r.peak_windows, r.active_windows), (4, 8), "start={start} ms, accent={accent}");
            // RMS of a 0.12 sine is -21.43 dBFS. Its contrast to 0.04 is 9.54 dB.
            assert_eq!(f.leveling_threshold_db, Some(-22.4));
            assert_eq!(r.leveling_ratio, Some(1.95));
            assert_eq!(r.first_peak_start, Some(start / 1000 * SR));
            assert_eq!(r.post_ride_frames, if accent { 784 } else { 800 });
            assert_eq!(r.post_ride_range_db, Some(9.54));
            assert_eq!(r.estimated_crest_reduction_db, Some(0.47));
        }
    }
}

#[test]
fn already_treated_accents_do_not_independently_trigger_leveling() {
    // The last case leaves +6.54 dB on each plateau even after its 3 dB cut.
    // Simply retaining all windows and counting those peaks again would fail.
    for (level, frequent) in [(0.076, false), (0.12, false), (0.12, true)] {
        let review = review_ride_cell(|ms| {
            let raised = if frequent {
                (400..600).contains(&(ms % 1000))
            } else {
                (940..1090).contains(&ms)
            };
            if raised { level } else { 0.04 }
        });
        assert_eq!(review.plan.rides.len(), if frequent { 8 } else { 4 });
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!((r.peak_windows, r.active_windows), (0, 8));
        assert_eq!((f.leveling_threshold_db, r.leveling_ratio), (None, None));
        assert_eq!((r.first_peak_start, r.estimated_crest_reduction_db), (None, None));
        if frequent {
            assert_eq!(f.active_range_db, 9.54);
            assert_eq!(r.post_ride_range_db, Some(6.54));
            assert_eq!(r.post_ride_frames, 768);
        }
    }
}

#[test]
fn repeated_quiet_rises_below_threshold_do_not_compress_a_louder_section() {
    let review = review_ride_cell(|ms| match ms {
        300..700 => 0.08,
        1000.. => 0.16,
        _ => 0.04,
    });
    assert!(review.plan.rides.is_empty());
    let f = review.foundation.unwrap();
    let r = f.response.unwrap();
    assert!(f.active_range_db > 10.);
    assert_eq!((r.peak_windows, r.active_windows), (0, 8));
    assert_eq!((f.leveling_threshold_db, r.leveling_ratio), (None, None));
}

#[test]
fn required_duration_excludes_unknown_ride_ramps() {
    let review = review_ride_cell(|ms| match ms {
        300..480 => 0.12,
        750.. => 0.,
        _ => 0.04,
    });
    assert_eq!(review.plan.rides.len(), 4);
    let f = review.foundation.unwrap();
    let r = f.response.unwrap();
    assert_eq!((f.paired_frames, r.post_ride_frames), (300, 284));
    assert_eq!(
        (r.post_ride_range_db, f.leveling_threshold_db, r.leveling_ratio),
        (None, None, None)
    );
}

// Generated bursts sit inside otherwise steady passages. All levels are peak amplitudes.
fn burst_signals(hz: f64, level: f64, low: f64, count: usize, trim: f64) -> (Audio, Audio) {
    let gain = 10_f64.powf(trim / 20.);
    let mut voice = Audio::zeros(6 * SR);
    let mut bed = Audio::zeros(6 * SR);
    for (v, b) in voice.0.iter_mut().zip(&mut bed.0) {
        for (i, (sample, backing)) in v.iter_mut().zip(b).enumerate() {
            let t = std::f64::consts::TAU * i as f64 / SR as f64;
            *backing = (gain * 0.12 * (800. * t).sin()) as f32;
            let event = i / SR < count && (SR * 4 / 10..SR * 56 / 100).contains(&(i % SR));
            let lead = if event {
                level * (hz * t).sin() + low * (1000. * t).sin()
            } else {
                0.08 * (1000. * t).sin()
            };
            *sample = (gain * lead) as f32;
        }
    }
    (voice, bed)
}

fn review_bursts(voice: &Audio, bed: &Audio, rate: usize, responsive: bool) -> meek_core::prepare::Review {
    let source = |rate| Source {
        rate,
        frames: 6 * rate,
        channels: 2,
    };
    meek_core::prepare::review_with_inserts(voice, bed, source(rate), source(SR), false, responsive).unwrap()
}

fn check_bursts(hz: f64, level: f64, low: f64, count: usize) -> meek_core::prepare::Review {
    let (voice, bed) = burst_signals(hz, level, low, count, 0.);
    review_bursts(&voice, &bed, SR, true)
}

#[test]
fn ineligible_bursts_cannot_lower_the_threshold_to_recruit_a_third_event() {
    // Two strong bursts and a quieter third leave only two above the median-based
    // cutoff. Extra 0.02 bursts measure -36.99 dBFS, below even the -36 dBFS
    // selection limit at the threshold floor. They must not change that decision.
    for count in [3, 6] {
        for third in [0.03, 0.08] {
            let (mut voice, bed) = burst_signals(7000., 0.08, 0., count, 0.);
            for ch in &mut voice.0 {
                for i in 2..count {
                    let peak = if i == 2 { third } else { 0.02 };
                    for sample in &mut ch[i * SR + SR * 4 / 10..i * SR + SR * 56 / 100] {
                        *sample *= peak / 0.08;
                    }
                }
            }
            let review = review_bursts(&voice, &bed, SR, true);
            assert!(review.plan.rides.is_empty());
            let f = review.foundation.unwrap();
            let r = f.response.unwrap();
            assert_eq!(f.sibilant_events, count);
            assert_eq!(r.deess_range.threshold_floor_db, -38.);
            assert_eq!(r.deess_candidates, Some(3));
            if third == 0.08 {
                assert_eq!(r.deess_above_threshold, Some(3));
                assert_eq!(f.deess_threshold_db, Some(-29.));
                assert_eq!(r.deess_spans.len(), 3);
            } else {
                assert_eq!(r.deess_above_threshold, Some(2));
                assert_eq!((f.deess_threshold_db, r.deess_ratio), (None, None));
                assert!(r.deess_spans.is_empty());
            }
        }
    }
}

#[test]
fn quiet_export_consonants_alone_do_not_justify_leveling() {
    // A shared backing accent prevents rides. At -34.77 dBFS the six
    // 160 ms bursts clear the new threshold but belong to the de-esser.
    let (voice, mut bed) = burst_signals(7000., 0.23, 0., 6, -19.);
    for second in bed.0.iter_mut().flat_map(|ch| ch.chunks_exact_mut(SR)) {
        for sample in &mut second[SR * 4 / 10..SR * 56 / 100] {
            *sample *= 4.;
        }
    }
    let review = review_bursts(&voice, &bed, SR, true);
    assert!(review.plan.rides.is_empty());
    let f = review.foundation.unwrap();
    let r = f.response.unwrap();
    assert_eq!((r.deess_spans.len(), r.peak_windows), (6, 0));
    assert_eq!((f.leveling_threshold_db, r.leveling_ratio), (None, None));
}

#[test]
fn responsive_deesser_tracks_common_trim_without_moving_or_strengthening_the_wet_spans() {
    use meek_core::dsp::HOP;
    let expected: Vec<_> = (0..4).map(|n| [n * SR + 42 * HOP, n * SR + 55 * HOP]).collect();
    for (trim, floor) in [(6., -32.), (0., -38.), (-6., -44.), (-12., -48.), (-15., -48.)] {
        let (voice, bed) = burst_signals(7000., 0.05, 0., 4, trim);
        let review = review_bursts(&voice, &bed, SR, true);
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        assert_eq!(f.deess_threshold_db, Some(-33. + trim));
        let response = f.response.unwrap();
        assert_eq!(response.deess_ratio, Some(1.35));
        assert_eq!(response.deess_spans, expected);
        assert_eq!(response.deess_range.threshold_floor_db, floor);
        assert_eq!(response.deess_range.event_floor_db, (floor - 6.).min(-42.));
        if trim == -12. {
            let fixed = review_bursts(&voice, &bed, SR, false).foundation.unwrap();
            assert_eq!(fixed.deess_threshold_db, Some(-36.));
            assert!(fixed.response.is_none());
        }
    }
}

#[test]
fn a_louder_export_does_not_promote_weak_high_band_bursts() {
    for trim in [0., 6., 12.] {
        // Each burst is about 12 dB below the surrounding tone. A fixed
        // detector floor would promote the same bursts on the hotter copy.
        let (voice, bed) = burst_signals(7000., 0.02, 0., 4, trim);
        let f = review_bursts(&voice, &bed, SR, true).foundation.unwrap();
        assert_eq!(f.sibilant_events, 4);
        let response = f.response.unwrap();
        assert_eq!((response.deess_candidates, response.deess_above_threshold), (Some(0), None));
        assert!(f.deess_threshold_db.is_none() && response.deess_spans.is_empty());
    }
}

#[test]
fn responsive_deesser_requires_usable_level_source_rate_and_brief_events() {
    fn dry(voice: &Audio, bed: &Audio, rate: usize) {
        let f = review_bursts(voice, bed, rate, true).foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!((f.deess_threshold_db, r.deess_ratio), (None, None));
        assert!(r.deess_spans.is_empty());
        assert_eq!((r.deess_candidates, r.deess_above_threshold), (None, None));
    }
    let (mut held, bed) = burst_signals(7000., 0.05, 0., 4, 0.);
    dry(&held, &bed, 22050);
    let (few, few_bed) = burst_signals(7000., 0.05, 0., 2, 0.);
    dry(&few, &few_bed, SR);
    // The detector must still skip weak or ridden consonants on a quieter
    // export. A 0.05 burst at -18 dB trim misses the required 2 dB margin.
    for (peak, trim) in [(0.015, -6.), (0.015, -12.), (0.23, -12.), (0.05, -18.)] {
        let (voice, bed) = burst_signals(7000., peak, 0., 4, trim);
        let review = review_bursts(&voice, &bed, SR, true);
        let f = review.foundation.unwrap();
        assert_eq!(f.sibilant_events, 4);
        assert_eq!(review.plan.rides.len(), if peak > 0.2 { 4 } else { 0 });
        assert!(f.deess_threshold_db.is_none() && f.response.unwrap().deess_spans.is_empty());
    }
    // A 36 dB common trim leaves an active voice but puts the bursts below detector reach.
    let (quiet, quiet_bed) = burst_signals(7000., 0.05, 0., 4, -36.);
    dry(&quiet, &quiet_bed, SR);
    for ch in &mut held.0 {
        for (i, sample) in ch.iter_mut().enumerate() {
            *sample = (0.05 * (std::f64::consts::TAU * 7000. * i as f64 / SR as f64).sin()) as f32;
        }
    }
    dry(&held, &bed, SR);
    assert!(review_bursts(&Audio::zeros(6 * SR), &bed, SR, true).foundation.is_none());
}

#[test]
fn responsive_detector_uses_band_level_and_only_selects_recurring_cue_interiors() {
    for (peak, low, threshold) in [(0.08, 0., -29.), (0.04, 0., -35.), (0.08, 0.06, -29.)] {
        let review = check_bursts(7000., peak, low, 4);
        let f = review.foundation.unwrap();
        assert_eq!(f.deess_threshold_db, Some(threshold));
        let spans = f.response.unwrap().deess_spans;
        assert_eq!(spans.len(), 4);
        for (span, cue) in spans
            .iter()
            .zip(review.observations.iter().filter(|x| x.kind == "possible_sibilance"))
        {
            assert_eq!(span, &[cue.start + 480, cue.end - 480]);
        }
    }
}

#[test]
fn distant_gain_rise_can_drop_marginal_cues_below_the_deesser_minimum() {
    use meek_core::dsp::HOP;
    let scale = |voice: &mut Audio, hops: std::ops::Range<usize>, gain: f32| {
        for channel in &mut voice.0 {
            for sample in &mut channel[hops.start * HOP..hops.end * HOP] {
                *sample *= gain;
            }
        }
    };
    for (count, onset) in [(3, 33), (5, 33), (3, 34), (5, 34)] {
        let (mut voice, bed) = burst_signals(7000., 0.08, 0., count, 0.);
        // Each burst starts at hop 40 of its second. The first two
        // lead-ins pass the coarse screen at either onset. Only the
        // earlier return has sufficient support at finer spacing.
        for start in [0, SR / HOP] {
            scale(&mut voice, start + 26..start + onset, 0.025);
            scale(&mut voice, start + onset..start + 36, 0.125);
        }
        // Set the loudest interval well after the last burst, at 5.4–5.9 s.
        scale(&mut voice, 540..590, 2.);
        let inspect = |voice: &Audio| {
            let review = review_bursts(voice, &bed, SR, true);
            assert!(review.plan.rides.is_empty());
            let cues: Vec<_> = review
                .observations
                .iter()
                .filter(|n| n.kind == "possible_sibilance")
                .map(|n| n.start)
                .collect();
            let f = review.foundation.unwrap();
            assert_eq!(f.sibilant_events, cues.len());
            (cues, f.deess_threshold_db, f.response.unwrap().deess_spans)
        };
        let (before, threshold, spans) = inspect(&voice);
        assert_eq!(before.len(), count);
        if onset == 33 {
            assert!(threshold.is_some());
            assert_eq!(spans.len(), count);
        } else {
            assert_eq!(threshold.is_some(), count == 5);
            assert_eq!(spans.len(), if count == 5 { 3 } else { 0 });
        }

        // Raise the gate by 6 dB without touching any burst or its context.
        scale(&mut voice, 540..590, 2.);
        let (after, new_threshold, remaining) = inspect(&voice);
        assert_eq!(after, before[2..]);
        if onset == 34 {
            // Removing the unsupported dry observations cannot now
            // change the insert, its threshold or any Wet interval.
            assert_eq!(new_threshold, threshold);
            assert_eq!(remaining, spans);
        } else if count == 5 {
            assert_eq!(new_threshold, threshold);
            assert_eq!(remaining, spans[2..]);
        } else {
            assert_eq!(new_threshold, None);
            assert!(remaining.is_empty());
        }
    }
}

#[test]
fn responsive_deesser_distinguishes_high_band_bursts_from_dips_in_the_body() {
    // Two pairs of 100 ms dips per phrase, with 10 ms ramps and 80 ms gaps.
    // Only the burst control changes the 7 kHz level within each phrase.
    for (held, expected) in [(false, 12), (true, 0)] {
        let mut voice = Audio::zeros(6 * SR);
        let mut bed = Audio::zeros(6 * SR);
        for i in 0..6 * SR {
            let t = std::f64::consts::TAU * i as f64 / SR as f64;
            for ch in &mut bed.0 {
                ch[i] = (0.12 * (800. * t).sin()) as f32;
            }
            let ms = (i % (2 * SR)) as f64 * 1000. / SR as f64;
            if !(200.0..1800.0).contains(&ms) {
                continue;
            }
            let gain = [0.85, 1., 1.15][i / (2 * SR)];
            let pulse = [330., 510., 1490., 1670.]
                .into_iter()
                .map(|center| ((50. - (ms - center).abs()) / 10.).clamp(0., 1.))
                .sum::<f64>();
            let body = (0.08 - 0.06 * pulse) * (3000. * t).sin();
            let high = 0.032 * (7000. * t).sin() * if held { 1. } else { pulse };
            for ch in &mut voice.0 {
                ch[i] = (gain * (body + high)) as f32;
            }
        }
        let review = review_bursts(&voice, &bed, SR, true);
        assert!(review.plan.rides.is_empty());
        let cues: Vec<_> = review.observations.iter().filter(|n| n.kind == "possible_sibilance").collect();
        assert_eq!(cues.len(), 12);
        assert!(cues.iter().all(|n| n.confidence == "tentative"));
        let spans = review.foundation.unwrap().response.unwrap().deess_spans;
        assert_eq!(spans.len(), expected, "held 7 kHz = {held}");
    }
}

#[test]
fn responsive_deesser_skips_weak_out_of_band_ridden_or_infrequent_events() {
    for (hz, peak, count) in [(7000., 0.08, 2), (7000., 0.015, 6), (10900., 0.08, 6), (7000., 0.23, 6)] {
        let review = check_bursts(hz, peak, 0., count);
        let f = review.foundation.unwrap();
        assert_eq!(f.sibilant_events, count);
        if peak > 0.2 {
            assert_eq!(review.plan.rides.len(), count);
        }
        let r = f.response.unwrap();
        assert!(r.deess_spans.is_empty());
        assert_eq!((f.deess_threshold_db, r.deess_ratio), (None, None));
    }
}

#[test]
fn space_checks_target_a_pause_and_a_shared_echo_entry_without_changing_sends() {
    use meek_core::{dsp::HOP, prepare::ambience};
    let n = 8 * SR;
    let mut voice = Audio::zeros(n);
    let mut bed = Audio::zeros(n);
    let mut phrases = Vec::new();
    for j in 0..8 {
        let start = j * SR;
        let end = start + (if j == 0 { 79 } else { 70 }) * HOP;
        phrases.push([start, end]);
        for ch in &mut voice.0 {
            ch[start..end].fill(0.08);
        }
    }
    for ch in &mut bed.0 {
        ch.fill(0.08);
        ch[370 * HOP..380 * HOP].fill(0.01);
    }
    let src = Source {
        rate: SR,
        frames: n,
        channels: 2,
    };
    let mut p = plan(&voice, &bed, src.clone(), src, false).unwrap();
    p.phrases = phrases;
    p.vocal_db = 0.;
    p.instrumental_db = 0.;
    // Straddle a whole-dB exposure step below both caps. The 0.65 slope gives
    // 3.497 and 3.510 dB, while one overlap in seven still costs 1 dB.
    for (offset, room, echo) in [(9.38, -19.5, -26.5), (9.4, -19.51, -26.51)] {
        p.vocal_db = offset;
        let result = ambience(&voice, &bed, &p, &[], 250.9);
        assert_eq!((result.room_exposure_db, result.echo_exposure_db), (Some(offset), Some(offset)));
        assert_eq!((result.tested_starts, result.overlapping_starts), (7, 1));
        assert!((result.room_db.unwrap() - room).abs() < 1e-9);
        assert!((result.echo_db.unwrap() - echo).abs() < 1e-9);
    }
    p.vocal_db = 0.;
    let inspect = |a: &Audio, b: &Audio| ambience(a, b, &p, &[], 250.);
    assert_eq!(inspect(&voice, &Audio::zeros(SR)).room_gap, None);
    let actual = inspect(&voice, &bed);
    assert_eq!(actual, inspect(&voice, &bed));
    assert_eq!((actual.tested_starts, actual.overlapping_starts), (7, 1));
    assert_eq!((actual.coincident_starts, actual.sustained_coincident_starts), (1, 1));
    assert_eq!((actual.room_db, actual.echo_db), (Some(-18.), Some(-26.)));
    let gap = actual.room_gap.unwrap();
    assert_eq!((gap.source_start, gap.start, gap.end), (360 * HOP, 370 * HOP, 380 * HOP));
    assert_eq!(gap.dry_gap_db, 18.06);
    let echo = actual.echo_entry.unwrap();
    assert_eq!((echo.source_start, echo.start, echo.end), (75 * HOP, 100 * HOP, 108 * HOP));
    assert_eq!(echo.dry_gap_db, -3.01);
    let shifted = ambience(&voice, &bed, &p, &[], 250.9).echo_entry.unwrap();
    assert_eq!(shifted.source_start, echo.source_start - 43);
    assert_eq!(shifted.dry_gap_db, -2.91);

    // Same count, but the earlier and later signals light up on disjoint hops.
    for ch in &mut voice.0 {
        ch[100 * HOP..104 * HOP].fill(0.);
    }
    let separate = inspect(&voice, &bed);
    assert_eq!(separate.overlapping_starts, 1);
    assert_eq!((separate.coincident_starts, separate.sustained_coincident_starts), (0, 0));
    assert_eq!(separate.echo_db, Some(-26.));
    assert_eq!(separate.echo_entry, None);
    for ch in &mut bed.0 {
        for &[_, z] in &p.phrases {
            ch[z..z + 10 * HOP].fill(0.);
        }
    }
    assert_eq!(inspect(&voice, &bed).room_gap, None);
    // No pause if the raw signal continues even outside the supplied spans.
    for ch in &mut voice.0 {
        ch.fill(0.08);
    }
    for ch in &mut bed.0 {
        ch.fill(0.08);
    }
    assert_eq!(inspect(&voice, &bed).room_gap, None);

    // The rounded source fits exactly at frame zero. A longer tap would
    // start before the file. Keep the overlap count and send in either case.
    p.phrases[0][1] = 10 * HOP;
    p.phrases[1][0] = 25 * HOP;
    let mut at_zero = ambience(&voice, &bed, &p, &[], 250.);
    assert_eq!(at_zero.echo_entry.take().unwrap().source_start, 0);
    assert_eq!(at_zero, ambience(&voice, &bed, &p, &[], 250.9));
}

#[test]
fn only_a_dry_recording_gets_extra_room_and_echo() {
    let source = || Source {
        rate: SR,
        frames: 24 * SR,
        channels: 2,
    };
    let bed = section_tone(24);
    // Extra space starts at a fall of 111 dB per second and is full from 151, so 131 gets half.
    // Notes with every other half second silent. A slow tail stands in for recorded reverb.
    let decide = |fall: f64, flip: f32| {
        let mut x = Audio::zeros(24 * SR);
        for i in 0..x.len() {
            let (t, at) = (i as f64 / SR as f64, (i % SR) as f64 / SR as f64);
            let wave: f64 = [400., 900., 1700., 3400.]
                .iter()
                .map(|hz| (std::f64::consts::TAU * hz * t).sin())
                .sum();
            let y = (0.03 * wave * 10_f64.powf(-fall * (at - 0.5).max(0.) / 20.)) as f32;
            x.0[0][i] = y;
            x.0[1][i] = y * flip;
        }
        let p = plan(&x, &bed, source(), source(), false).unwrap();
        meek_core::prepare::ambience(&x, &bed, &p, &[], 250.)
    };
    let (wet, middle, dry) = (decide(100., 1.), decide(131., 1.), decide(250., 1.));
    assert!((middle.fall_db_per_s.unwrap() - 131.).abs() < 5., "{middle:?}");
    assert!(
        (middle.room_db.unwrap() - wet.room_db.unwrap() - 3.).abs() < 0.8,
        "{wet:?} {middle:?}"
    );
    assert!((dry.room_db.unwrap() - wet.room_db.unwrap() - 6.).abs() < 0.3, "{wet:?} {dry:?}");
    // Opposite polarity between the channels must not change the reading.
    assert_eq!(decide(131., -1.).fall_db_per_s, middle.fall_db_per_s);
}

#[test]
fn echo_entry_ranks_the_exported_tap_without_changing_grid_evidence() {
    use meek_core::prepare::ambience;
    const MS: usize = SR / 1000;
    let mut voice = Audio::zeros(9300 * MS);
    let mut bed = Audio::zeros(voice.len());
    let sine = |hz: f64, i: usize| 0.04 * (std::f64::consts::TAU * hz * i as f64 / SR as f64).sin();
    for ch in &mut bed.0 {
        for (i, x) in ch.iter_mut().enumerate() {
            *x = sine(800., i) as f32;
        }
    }
    // Two earlier windows catch opposite slopes. Moving them earlier
    // includes more of the first release and less of the third phrase's attack.
    let mut tone = |start: usize, len: usize| {
        for ch in &mut voice.0 {
            for (i, x) in ch[start * MS..(start + len) * MS].iter_mut().enumerate() {
                let gain = i.min(len * MS - i).min(20 * MS) as f64 / (20 * MS) as f64;
                *x = (sine(1000., i) * gain) as f32;
            }
        }
    };
    for (i, len) in [640, 450, 600, 450, 450, 450, 450, 450, 450].into_iter().enumerate() {
        tone(100 + 1000 * i, len);
    }
    tone(2776, 144);
    let src = Source {
        rate: SR,
        frames: voice.len(),
        channels: 2,
    };
    let p = plan(&voice, &bed, src.clone(), src, false).unwrap();
    let inspect = |delay| ambience(&voice, &bed, &p, &[], delay);
    let mut grid = inspect(380.);
    assert_eq!(
        (grid.tested_starts, grid.overlapping_starts, grid.sustained_coincident_starts),
        (8, 2, 2)
    );
    // Generated words stop dead, so they get the full extra for a dry recording.
    assert_eq!((grid.room_db, grid.echo_db), (Some(-12.), Some(-20.)));
    let cue = grid.echo_entry.take().unwrap();
    assert_eq!((cue.source_start, cue.start, cue.dry_gap_db), (130560, 148800, -7.96));
    // 78 and 79 BPM both round to 380 ms for activity and routing.
    for (delay, source, entry, gap) in [(384.6, 34339, 52800, -7.75), (379.7, 130574, 148800, -7.83)] {
        let mut result = inspect(delay);
        let cue = result.echo_entry.take().unwrap();
        assert_eq!(
            (cue.source_start, cue.start, cue.end, cue.dry_gap_db),
            (source, entry, entry + 80 * MS, gap)
        );
        assert_eq!(result, grid);
    }
}

#[test]
fn leveling_recovery_can_cross_a_second_but_cannot_skip_a_gap() {
    use meek_core::dsp::HOP;
    // A 400 ms rise ends exactly on the boundary. The optional shoulder is
    // below threshold, but only 3.52 dB quieter, so it cannot count as recovery.
    for (shoulder_ms, gap) in [(0, false), (60, false), (70, false), (10, true)] {
        let review = review_ride_cell(|ms| {
            if (600..1000).contains(&ms) {
                0.12
            } else if (1000..1000 + shoulder_ms).contains(&ms) {
                if gap { 0. } else { 0.08 }
            } else {
                0.04
            }
        });
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        assert_eq!(f.leveling_threshold_db, Some(-22.4));
        let r = f.response.unwrap();
        assert_eq!(r.peak_windows, 4);
        if gap || shoulder_ms > 60 {
            assert!(r.leveling_check.is_none());
        } else {
            let cue = r.leveling_check.unwrap();
            let quiet = SR + shoulder_ms * SR / 1000;
            assert_eq!(cue.peak, [SR - 4 * HOP, SR]);
            assert_eq!(cue.recovery, [quiet, quiet + 4 * HOP]);
            assert!((cue.drop_db - 9.54).abs() < 0.01);
        }
    }
}

#[test]
fn leveling_retries_only_the_missing_audition_on_shifted_seconds() {
    // The first second qualifies for leveling but its shoulder delays recovery.
    // Two separate accents in the next second raise its median to the crest.
    // The half-second grid isolates the first accent from the other two.
    for (shoulder, shared, blip_bed, expected_ms) in [
        (true, false, None, Some(1340)),
        (true, true, None, None),
        // Identical vocal. Changing only the backing under a separate 10 ms
        // accent must never make the later shared peak eligible.
        (true, true, Some(0.12), None),
        (true, true, Some(0.04), None),
        (false, false, None, Some(440)),
    ] {
        let accent = |ms| matches!(ms, 1000..1380 | 1600..1980);
        let voice = |ms| match ms {
            80..480 => 0.115,
            480..580 if shoulder => 0.08,
            700..710 if blip_bed.is_some() => 0.12,
            _ if accent(ms) => 0.12,
            _ => 0.04,
        };
        let bed = |ms| match ms {
            700..710 => blip_bed.unwrap_or(0.04),
            _ if shared && accent(ms) => 0.12,
            _ => 0.04,
        };
        let review = review_paired_export(voice, bed, 0., true);
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!((r.active_windows, r.peak_windows), (8, 4));
        assert_eq!((f.leveling_threshold_db, r.leveling_ratio), (Some(-22.4), Some(1.95)));
        // A valid original cue wins even when the shifted peak is stronger.
        let expected = expected_ms.map(|ms| {
            let a = ms * SR / 1000;
            ([a, a + SR / 25], [a + SR / 25, a + 2 * SR / 25])
        });
        assert_eq!(r.leveling_check.map(|c| (c.peak, c.recovery)), expected);
    }
}

#[test]
fn leveling_shifted_recovery_respects_the_project_end_and_missing_hops() {
    use meek_core::dsp::HOP;
    // Three qualifying seconds have long shoulders. The final half-second
    // has too little contrast on its own, but the offset window has enough.
    // Delay both sources one more hop and that window exceeds the backing.
    for (pad, gap, shared, expected) in [
        (150, false, false, true),
        (151, false, false, false),
        (150, true, false, false),
        (150, false, true, false),
    ] {
        let time = |i: usize| (i / HOP).checked_sub(pad);
        let voice = |i| match time(i) {
            None => 0.,
            Some(300..338) => 0.12,
            Some(338) if gap => 0.,
            Some(t) if t < 300 && (8..48).contains(&(t % 100)) => 0.115,
            Some(t) if t < 300 && (48..58).contains(&(t % 100)) => 0.08,
            _ => 0.04,
        };
        let bed = |i| match time(i) {
            None => 0.,
            Some(300..338) if shared => 0.12,
            _ => 0.04,
        };
        let review = review_timed_export(5, voice, bed, 0., true);
        assert!(review.plan.rides.is_empty());
        let f = review.foundation.unwrap();
        let r = f.response.unwrap();
        assert_eq!((r.peak_windows, r.active_windows), (3, 4));
        assert!(f.leveling_threshold_db.is_some());
        let end = (pad + 338) * HOP;
        assert_eq!(
            r.leveling_check.map(|c| (c.peak, c.recovery)),
            expected.then_some(([end - 4 * HOP, end], [end, end + 4 * HOP])),
            "pad={pad}, gap={gap}, shared={shared}"
        );
    }
}

#[test]
fn a_ridden_accent_cannot_supply_the_only_recovery_example() {
    // The short accent drops immediately, but already has a pre-FX ride.
    // A separate untreated crest supports leveling with no prompt recovery.
    let review = review_ride_cell(|ms| match ms {
        220..320 => 0.16,
        600..1000 => 0.12,
        1000..1100 => 0.08,
        _ => 0.04,
    });
    assert_eq!(review.plan.rides.len(), 4);
    let f = review.foundation.unwrap();
    assert!(f.leveling_threshold_db.is_some());
    let r = f.response.unwrap();
    assert_eq!(r.peak_windows, 4);
    assert!(r.leveling_check.is_none());
}

#[test]
fn a_brief_peak_and_recovery_do_not_create_a_cue_without_leveling() {
    let review = review_ride_cell(|ms| if (400..440).contains(&ms) { 0.12 } else { 0.04 });
    let f = review.foundation.unwrap();
    assert_eq!(f.leveling_threshold_db, None);
    assert!(f.response.unwrap().leveling_check.is_none());
}

#[test]
fn leveling_prefers_a_stronger_sustained_crest_over_an_earlier_instant_drop() {
    use meek_core::dsp::HOP;
    let review = review_ride_cell(|ms| match ms {
        100..500 => 0.12,
        1200..1600 => 0.125,
        1600..1630 => 0.08,
        _ => 0.04,
    });
    let r = review.foundation.unwrap().response.unwrap();
    assert_eq!(r.peak_windows, 8);
    let cue = r.leveling_check.unwrap();
    assert_eq!(cue.peak, [156 * HOP, 160 * HOP]);
    assert_eq!(cue.recovery, [163 * HOP, 167 * HOP]);
    assert!((cue.drop_db - 9.90).abs() < 0.01);
}
