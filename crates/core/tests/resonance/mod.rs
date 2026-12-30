use meek_core::{
    dsp::{Audio, SR},
    prepare::{Review, Source, review_inputs},
};
use std::f64::consts::TAU;

const NOTE: usize = 3 * SR / 5;
const REST: usize = SR / 4;
const CELL: usize = NOTE + REST;
const PITCHES: [f64; 3] = [187.5, 312.5, 426.];
const LINE: f64 = 2343.75;
const BIN: f64 = 48000. / 2048.;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Sound {
    Fixed,
    Clean,
    Vowel,
    MovingHarmonic,
    MovingLine,
    StrongLine,
    OneLowerPeak,
    Harmony,
    Sweep,
    TwoNotes,
    Interference,
    Backing,
    PannedBacking,
    PannedLeft,
    PannedNeighbor,
}

fn inspect(sound: Sound, pitches: [f64; 3], hz: f64, gain: f64, neutral: bool) -> Review {
    let src = Source {
        frames: REST + 3 * CELL,
        rate: SR,
        channels: 2,
    };
    let mut voice = Audio::zeros(src.frames);
    let mut bed = Audio::zeros(src.frames);
    let mut seed = 163_u32;
    for i in 0..src.frames {
        let time = i as f64 / SR as f64;
        let line = (TAU * hz * time).sin();
        let mut backing = 0.04 * (TAU * 800. * time).sin();
        if sound == Sound::Backing {
            backing += 0.02 * line;
        }
        let mut vocal = if sound == Sound::Interference { 0.15 * line } else { 0. };
        let k = i.saturating_sub(REST);
        let (n, j) = (k / CELL, k % CELL);
        if i >= REST && j < NOTE {
            let t = j as f64 / SR as f64;
            let fade = j.min(NOTE - j).min(SR / 100) as f64 / (SR / 100) as f64;
            // Integrate a 180–480 Hz linear sweep rather than stepping the pitch.
            let cycles = if sound == Sound::Sweep {
                180. * t + 250. * t * t
            } else {
                pitches[n] * t
            };
            let phase = TAU * cycles;
            let tone = phase.sin() + 0.5 * (2. * phase).sin() + 0.3 * (3. * phase).sin() + 0.2 * (4. * phase).sin();
            let extra = match sound {
                Sound::Clean | Sound::Interference => 0.,
                Sound::TwoNotes if n == 2 => 0.,
                Sound::MovingHarmonic => 0.2 * (8. * phase).sin(),
                // Only the first note has a peak at hz/5. None of its other
                // components can support the corresponding second partial.
                Sound::OneLowerPeak if n == 0 => 0.1 * (TAU * (hz / 5.) * time).sin() + 0.15 * line,
                Sound::StrongLine => 0.18 * (TAU * hz * t).sin(),
                Sound::MovingLine => {
                    // Both outer notes are close to the middle, but nearly two bins apart.
                    let offset = [0.9, 0., -0.9][n] * BIN;
                    (TAU * (hz + offset) * t).sin() * if n == 1 { 0.19 } else { 0.15 }
                }
                Sound::Harmony => {
                    // A second voice a fifth above the first. A broad formant
                    // emphasizes the 7th, 5th then 3rd harmonic of the upper line.
                    let f = 1.5 * pitches[n];
                    let p = TAU * f * t;
                    let harmony = p.sin() + 0.5 * (2. * p).sin() + 0.3 * (3. * p).sin() + 0.2 * (4. * p).sin();
                    let vowel = (3..=10)
                        .map(|h| {
                            let offset = (f64::from(h) * f - 2340.) / 220.;
                            0.68 * (-0.5 * offset * offset).exp() * (f64::from(h) * p).sin()
                        })
                        .sum::<f64>();
                    0.2 * (harmony + vowel)
                }
                Sound::Vowel => {
                    // A broad, fixed formant emphasizes different harmonics as pitch changes.
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    let noise = 0.02 * (f64::from(seed) / f64::from(u32::MAX) - 0.5);
                    noise
                        + (5..=18)
                            .map(|h| {
                                let offset = (f64::from(h) * pitches[n] - 2350.) / 200.;
                                0.2 * (-0.5 * offset * offset).exp() * (f64::from(h) * phase).sin()
                            })
                            .sum::<f64>()
                }
                // Make the middle note the strongest example, with the same line on all three.
                _ => line * if n == 1 { 0.19 } else { 0.15 },
            };
            vocal += fade * (tone + extra);
        }
        for channel in &mut voice.0 {
            channel[i] = (gain * 0.08 * vocal) as f32;
        }
        for (index, channel) in bed.0.iter_mut().enumerate() {
            let sample = match (sound, index) {
                // Pooling both channels can mask a matching peak on the quieter side.
                (Sound::PannedBacking | Sound::PannedNeighbor, 0) | (Sound::PannedLeft, 1) => 4. * backing,
                (Sound::PannedBacking, 1) | (Sound::PannedLeft, 0) => backing + 0.008 * line,
                (Sound::PannedNeighbor, 1) => backing + 0.008 * (TAU * (hz + 4. * BIN) * time).sin(),
                _ => backing,
            };
            channel[i] = (gain * sample) as f32;
        }
    }
    review_inputs(&voice, &bed, src.clone(), src, neutral).unwrap()
}

#[test]
fn stationary_peak_is_one_tentative_listening_interval_across_levels_and_bin_offsets() {
    // The detuned line is half a bin higher. Keep it midway between harmonics 12 and 13.
    for (pitches, hz, gain) in [
        (PITCHES, LINE, 1.),
        (PITCHES, LINE, 0.1),
        ([188.4375, 312.5, 426.], LINE + BIN / 2., 1.),
    ] {
        let review = inspect(Sound::Fixed, pitches, hz, gain, false);
        let peaks: Vec<_> = review.observations.iter().filter(|o| o.kind == "stationary_peak").collect();
        assert_eq!(peaks.len(), 1, "{hz} Hz at gain {gain}: {:?}", review.observations);
        assert!(
            review
                .observations
                .iter()
                .all(|o| !matches!(o.kind, "persistent_tone" | "local_tone"))
        );
        let peak = peaks[0];
        assert!(peak.tone_evidence.is_none());
        assert_eq!((peak.confidence, peak.metric), ("tentative", "frequency_hz"));
        assert!((peak.value - hz).abs() <= BIN);
        assert_eq!(peak.support.len(), 3);
        assert_eq!((peak.start, peak.end), (peak.support[0].start, peak.support[0].end));
        for (i, sample) in peak.support.iter().enumerate() {
            assert!(sample.end >= sample.start + SR / 5);
            assert!((sample.frequency_hz - hz).abs() <= BIN);
            assert!(
                peak.support[..i]
                    .iter()
                    .all(|prior| (prior.pitch_hz / sample.pitch_hz).log2().abs() >= 0.25)
            );
        }
        let middle = REST + CELL;
        assert!(peak.start + SR / 5 <= peak.end);
        assert!(peak.start + SR / 40 >= middle && peak.end <= middle + NOTE + SR / 40, "{peak:?}");
        assert!(review.plan.rides.is_empty());
    }
    assert!(inspect(Sound::Fixed, PITCHES, LINE, 1., true).observations.is_empty());
}

#[test]
fn changing_harmonics_broad_vowels_and_ambiguous_lines_are_not_stationary_peak_evidence() {
    for (sound, pitches, hz) in [
        (Sound::Clean, PITCHES, LINE),
        (Sound::Vowel, PITCHES, LINE),
        (Sound::MovingHarmonic, PITCHES, LINE),
        // A stationary frequency can be the 12th, 9th and 6th harmonic on successive notes.
        (Sound::Fixed, [225., 300., 450.], 2700.),
        (Sound::Sweep, PITCHES, LINE),
        (Sound::Fixed, [187.5; 3], LINE),
        (Sound::TwoNotes, PITCHES, LINE),
        (Sound::Interference, PITCHES, LINE),
        (Sound::Backing, PITCHES, LINE),
    ] {
        let review = inspect(sound, pitches, hz, 1., false);
        assert!(
            review
                .observations
                .iter()
                .all(|o| !matches!(o.kind, "stationary_peak" | "local_tone")),
            "{sound:?} {pitches:?}: {:?}",
            review.observations
        );
    }
}

#[test]
fn a_line_shared_by_only_the_quieter_backing_channel_is_ambiguous() {
    for (sound, expected) in [(Sound::PannedNeighbor, 1), (Sound::PannedBacking, 0), (Sound::PannedLeft, 0)] {
        let review = inspect(sound, PITCHES, LINE, 1., false);
        let cues = review
            .observations
            .iter()
            .filter(|o| matches!(o.kind, "stationary_peak" | "persistent_tone" | "local_tone"))
            .collect::<Vec<_>>();
        assert_eq!(cues.len(), expected, "{sound:?}: {cues:?}");
        if let Some(cue) = cues.first() {
            assert_eq!(
                (cue.kind, cue.confidence, cue.metric),
                ("stationary_peak", "tentative", "frequency_hz")
            );
            assert!((cue.value - LINE).abs() <= BIN);
        }
    }
}

#[test]
fn one_lower_peak_alone_does_not_explain_a_fixed_line() {
    let review = inspect(Sound::OneLowerPeak, PITCHES, LINE, 1., false);
    let cue = review.observations.iter().find(|o| o.kind == "stationary_peak").unwrap();
    assert!((cue.value - LINE).abs() <= BIN);
}

#[test]
fn three_note_support_cannot_drift_by_two_bins() {
    // Keep each line halfway between harmonics of its supporting note.
    let pitches = [(LINE + 0.9 * BIN) / 12.5, LINE / 7.5, (LINE - 0.9 * BIN) / 5.5];
    let review = inspect(Sound::MovingLine, pitches, LINE, 1., false);
    assert!(
        review
            .observations
            .iter()
            .all(|o| !matches!(o.kind, "stationary_peak" | "local_tone"))
    );
}

#[test]
fn shared_overtones_of_a_quieter_harmony_do_not_identify_a_whistle() {
    // All three highlighted overtones are at exactly LINE, but
    // every component of the input belongs to one of the two voices.
    let pitches = [7., 5., 3.].map(|n| LINE / n / 1.5);
    for gain in [1., 0.1] {
        let review = inspect(Sound::Harmony, pitches, LINE, gain, false);
        assert!(
            review
                .observations
                .iter()
                .all(|o| !matches!(o.kind, "stationary_peak" | "local_tone"))
        );
    }
}

#[test]
fn a_strong_upper_line_must_not_pull_the_pitch_estimate_onto_itself() {
    for (hz, orders) in [
        (2343.75, [11., 7., 5.]),
        (2841., [14., 9., 6.]),
        (3470., [17., 11., 7.]),
        (3901., [19., 12., 8.]),
    ] {
        // A fixed tone halfway between partials on every note.
        let pitches = orders.map(|n| hz / (n + 0.5));
        let review = inspect(Sound::StrongLine, pitches, hz, 1., false);
        let cue = review.observations.iter().find(|o| o.kind == "stationary_peak");
        assert!(cue.is_some_and(|o| (o.value - hz).abs() < 1.), "{hz} Hz");
        // The same line becomes a genuine high harmonic on all three notes.
        for offset in [0., 0.05] {
            let pitches = orders.map(|n| hz / (n + offset));
            let review = inspect(Sound::StrongLine, pitches, hz, 1., false);
            assert!(
                review
                    .observations
                    .iter()
                    .all(|o| !matches!(o.kind, "stationary_peak" | "local_tone"))
            );
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Probe {
    Independent,
    LateCutoff,
    Clean,
    Shared,
    Held,
    Continuous,
    Hum,
    Intermittent,
    MissingMiddle,
    LaterInterference,
    LaterBleed,
    NearHarmonic,
    UpperVoice,
    UpperWithFixedLine,
    UpperFundamental,
    BareLine,
    Faint,
}

const PERIOD: usize = 800 * SR / 1000;
const CUTOFF: usize = 4 * PERIOD + 620 * SR / 1000;

fn short_pitch_probe(case: Probe) -> Review {
    pitch_probe(case, false)
}

fn pitch_probe(case: Probe, local: bool) -> Review {
    motion_probe(case, local, 750., 0.)
}

fn motion_probe(case: Probe, local: bool, upper_hz: f64, depth_hz: f64) -> Review {
    // Each 480 ms word has three 160 ms pitch plateaus. Put transitions
    // halfway between the scheduled 40 ms analysis centers.
    const STEP: usize = 160 * SR / 1000;
    const WORD: usize = 3 * STEP;
    let src = Source {
        rate: SR,
        frames: if local { 12 * SR } else { 6 * PERIOD },
        channels: 2,
    };
    let mut voice = Audio::zeros(src.frames);
    let mut bed = Audio::zeros(src.frames);
    let mut phase = 0.0_f64;
    // Hold the lead pitches constant while moving the upper voice.
    let (hz, orders) = match case {
        Probe::UpperVoice | Probe::UpperWithFixedLine | Probe::UpperFundamental | Probe::BareLine => (1500., [5., 4., 3.]),
        _ => (LINE, [11., 7., 5.]),
    };
    for i in 0..src.frames {
        let case = if i >= 10 * SR && case == Probe::LaterInterference {
            Probe::Continuous
        } else if i >= 11 * SR && case == Probe::LaterBleed {
            Probe::Shared
        } else if local && !(3 * SR..9 * SR).contains(&i) {
            Probe::Clean
        } else {
            case
        };
        let t = TAU * i as f64 / SR as f64;
        // Integrate 5 Hz vibrato once so the partials follow the same pitch.
        let p = upper_hz * t + depth_hz / 5. * (5. * t).sin();
        let line = match case {
            Probe::UpperVoice | Probe::UpperFundamental | Probe::BareLine => (2. * p).sin(),
            _ => (hz * t).sin(),
        };
        let shared = case == Probe::Shared && (local || i < 4 * PERIOD);
        let backing = 0.09 * (800. * t).sin() + if shared { 0.02 * line } else { 0. };
        let j = (i + PERIOD - 140 * SR / 1000) % PERIOD;
        let mut sample = match case {
            Probe::Continuous => 0.18 * line,
            Probe::Hum => 0.18 * line + 0.24 * (60. * t).sin(),
            _ => 0.,
        };
        if j < WORD {
            if j == 0 {
                phase = 0.;
            }
            let order = if case == Probe::Held { 11. } else { orders[j / STEP] };
            let offset = match case {
                Probe::NearHarmonic if local => 0.,
                Probe::NearHarmonic => 0.05,
                _ => 0.5,
            };
            phase += TAU * hz / ((order + offset) * SR as f64);
            let body = phase.sin() + 0.5 * (2. * phase).sin() + 0.3 * (3. * phase).sin();
            let harmony = match case {
                Probe::UpperVoice | Probe::UpperWithFixedLine => 0.1 * p.sin() + 0.08 * (3. * p).sin(),
                Probe::UpperFundamental => 0.1 * p.sin(),
                _ => 0.,
            };
            let level = match case {
                Probe::Clean | Probe::Continuous | Probe::Hum => 0.,
                Probe::Intermittent if local && !(5 * SR..6 * SR).contains(&i) => 0.,
                Probe::Intermittent if !local && i >= 3 * PERIOD => 0.,
                // Leave one full analysis window of clearance around the missing block.
                Probe::MissingMiddle if (5 * SR - SR / 20..7 * SR + SR / 20).contains(&i) => 0.,
                Probe::LateCutoff if i >= CUTOFF => 0.,
                Probe::Faint => 0.01,
                _ => 0.18,
            };
            let fade = j.min(WORD - j).min(SR / 100) as f64 / (SR / 100) as f64;
            sample += fade * (body + harmony + level * line);
        }
        for ch in &mut voice.0 {
            ch[i] = (0.08 * sample) as f32;
        }
        for ch in &mut bed.0 {
            ch[i] = backing as f32;
        }
    }
    review_inputs(&voice, &bed, src.clone(), src, false).unwrap()
}

fn upper_cue(case: Probe, upper: f64, depth: f64) -> Option<f64> {
    let review = motion_probe(case, false, upper, depth);
    let cue = review
        .observations
        .iter()
        .find(|o| matches!(o.kind, "persistent_tone" | "stationary_peak" | "local_tone"))?;
    assert_eq!(cue.kind, "persistent_tone", "{upper} Hz: {case:?}");
    Some(cue.value)
}

#[test]
fn second_harmonic_of_a_held_upper_voice_is_not_an_independent_tone() {
    // The two detuned notes put the third partial near opposite sides of a
    // bin boundary. With vibrato, the fundamental crosses a boundary too.
    for (upper, depth) in [(750., 0.), (746.1, 0.), (753.8, 0.), (761.5, 1.5)] {
        assert_eq!(upper_cue(Probe::UpperVoice, upper, depth), None, "{upper} Hz");
        for case in [Probe::BareLine, Probe::UpperFundamental] {
            let cue = upper_cue(case, upper, depth);
            assert!(
                cue.is_some_and(|hz| (hz - 2. * upper).abs() < 1. + 2. * depth),
                "{upper} Hz: {case:?} {cue:?}"
            );
        }
    }
}

#[test]
fn upper_vibrato_does_not_hide_an_independent_fixed_line() {
    // Replace the moving second harmonic with a fixed line at the same level.
    assert_eq!(upper_cue(Probe::UpperVoice, 710., 12.), None);
    let cue = upper_cue(Probe::UpperWithFixedLine, 710., 12.);
    assert!(cue.is_some_and(|hz| (hz - 1500.).abs() < 1.), "{cue:?}");
}

#[test]
fn persistent_tone_is_a_listening_cue_without_three_sustained_notes() {
    let clean = short_pitch_probe(Probe::Clean);
    let marked = short_pitch_probe(Probe::Independent);
    assert_eq!(marked.plan, clean.plan);
    assert_eq!((marked.plan.vocal_db, marked.plan.instrumental_db), (-1.5, 0.));
    assert!(marked.plan.rides.is_empty());
    assert!(
        clean
            .observations
            .iter()
            .all(|o| !matches!(o.kind, "persistent_tone" | "local_tone"))
    );
    assert!(
        marked
            .observations
            .iter()
            .all(|o| !matches!(o.kind, "stationary_peak" | "local_tone"))
    );
    let hits: Vec<_> = marked.observations.iter().filter(|o| o.kind == "persistent_tone").collect();
    assert_eq!(hits.len(), 1, "{:?}", marked.observations);
    let cue = hits[0];
    assert_eq!((cue.confidence, cue.metric), ("tentative", "frequency_hz"));
    assert!((cue.value - LINE).abs() < 1.);
    assert!(cue.start < cue.end && cue.end <= marked.plan.vocal.frames);
    assert!(cue.tone_evidence.is_some());
}

#[test]
fn persistent_readings_stop_after_five_words_without_automating_the_span() {
    // Identical 800 ms cycles, including the line phase. Only the sixth word is clean.
    let marked = short_pitch_probe(Probe::LateCutoff);
    let full = short_pitch_probe(Probe::Independent);
    assert_eq!(marked.plan, short_pitch_probe(Probe::Clean).plan);
    assert!(marked.plan.rides.is_empty());
    let cue = marked.observations.iter().find(|o| o.kind == "persistent_tone").unwrap();
    let evidence = cue.tone_evidence.as_ref().unwrap();
    let all = full.observations.iter().find_map(|o| o.tone_evidence.as_ref()).unwrap();
    assert_eq!(evidence.readings * 6, all.readings * 5);
    assert!(evidence.readings >= 5);
    assert_eq!(evidence.first_frame, all.first_frame);
    assert_eq!(evidence.last_frame + PERIOD, all.last_frame);
    assert!((CUTOFF - SR / 10..CUTOFF).contains(&evidence.last_frame));
    // Adjacent analysis centers are 40 ms apart within words. The largest
    // spacing crosses a rest, from one word's last center to the next first.
    let across_rest = 5 * PERIOD + evidence.first_frame - evidence.last_frame;
    assert_eq!(evidence.largest_spacing_frames, across_rest);
    assert!((evidence.first_frame..=evidence.last_frame).contains(&evidence.audition_frame));
    assert!((cue.start..cue.end).contains(&evidence.audition_frame));
    assert!(cue.end - cue.start < evidence.last_frame - evidence.first_frame);
}

#[test]
fn repetition_alone_cannot_establish_an_independent_tone() {
    for case in [
        Probe::Shared,
        Probe::Held,
        Probe::Continuous,
        Probe::Hum,
        Probe::Intermittent,
        Probe::NearHarmonic,
        Probe::Faint,
    ] {
        let review = short_pitch_probe(case);
        assert!(
            review
                .observations
                .iter()
                .all(|o| !matches!(o.kind, "persistent_tone" | "local_tone")),
            "{case:?}: {:?}",
            review.observations
        );
    }
}

#[test]
fn local_tone_uses_recording_coordinates_across_short_notes() {
    let marked = pitch_probe(Probe::Independent, true);
    assert_eq!(marked.plan, pitch_probe(Probe::Clean, true).plan);
    assert!(marked.plan.rides.is_empty());
    assert!(
        marked
            .observations
            .iter()
            .all(|o| !matches!(o.kind, "persistent_tone" | "stationary_peak"))
    );
    let cues: Vec<_> = marked.observations.iter().filter(|o| o.kind == "local_tone").collect();
    assert_eq!(cues.len(), 1, "{:?}", marked.observations);
    let cue = cues[0];
    assert!((cue.value - LINE).abs() < 1.);
    let evidence = cue.tone_evidence.as_ref().unwrap();
    assert!(cue.cue.contains("six-second analysis window"));
    assert_eq!((cue.start, cue.end), (evidence.audition_frame - SR, evidence.audition_frame + SR));
    assert!(evidence.readings >= 25);
    assert!((3 * SR..4 * SR).contains(&evidence.first_frame));
    assert!((8 * SR..9 * SR).contains(&evidence.last_frame));
    assert!((evidence.first_frame..=evidence.last_frame).contains(&evidence.audition_frame));
    assert!((cue.start..cue.end).contains(&evidence.audition_frame));
    assert!(evidence.largest_spacing_frames < SR);
}

#[test]
fn local_tone_rejects_ambiguous_or_brief_lines_in_the_middle_window() {
    for case in [
        Probe::Clean,
        Probe::Continuous,
        Probe::Shared,
        Probe::NearHarmonic,
        Probe::Intermittent,
        Probe::MissingMiddle,
        Probe::LaterInterference,
        Probe::LaterBleed,
        Probe::Held,
    ] {
        let review = pitch_probe(case, true);
        assert!(
            review
                .observations
                .iter()
                .all(|o| !matches!(o.kind, "persistent_tone" | "local_tone")),
            "{case:?}: {:?}",
            review.observations
        );
    }
}
