//! The few places in a planned mix worth checking. Everything here is predicted from the two inputs and the plan.
use super::phrases::before_inserts;
use super::records::{BUILT_IN, Learned, Targets, learn, range, read, typical};
use super::render::tone_bands;
use super::rides::{self, MOST_RIDE_DB};
use super::tone::{MOST_SHELF_DB, NO_AIR_DB};
use super::{Audio, HOP, MixPlan, Review, Ride, SR, Section, Serialize, T, Tone, amp, db, median, rounded, tone_toward, track};
use crate::compare::biquad;
use crate::dsp::Filter;
use crate::stats::percentile;
use realfft::RealFftPlanner;
use std::thread;

/// Nineteen in twenty of 140 record excerpts read above this. Measured with `clarity` on separated voices.
pub const LEAST_CLARITY: f64 = 0.425;
/// Nineteen in twenty of the same excerpts read below this. Measured with `sharpness`.
pub const MOST_SHARP_DB: f64 = -4.5;
const PASSAGE: usize = 30 * SR;

/// One place or trait worth a listen, most important first. Times are samples at 48 kHz.
#[derive(Debug, Serialize, PartialEq)]
pub struct Check {
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end: Option<usize>,
    /// What the planned mix is predicted to read, or what AA changed.
    pub value: f64,
    /// Where finished records or AA itself stop.
    pub limit: f64,
    /// An unapplied change on the vocal that may help here.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub try_db: Option<f64>,
}

/// How far the loudest S sounds stand out: the 95th percentile of 5 to 10 kHz against the typical voice level.
pub fn sharpness(voice: &Audio) -> Option<f64> {
    let t = track(voice, false);
    let loud: Vec<_> = t.k.iter().map(|&k| db(f64::from(k).max(1e-20))).collect();
    let gate = (loud.iter().copied().fold(f64::NEG_INFINITY, f64::max) - 28.).max(-85.);
    let active: Vec<_> = (0..loud.len()).filter(|&i| loud[i] >= gate).collect();
    if active.len() * HOP < 5 * SR {
        return None;
    }
    let high = |&i: &usize| {
        let bands = T.centers.iter().zip(&t.bands[i]).filter(|(f, _)| (4900. ..10100.).contains(*f));
        db(bands.map(|(_, &p)| f64::from(p)).sum::<f64>().max(1e-20))
    };
    let levels: Vec<_> = active.iter().map(|&i| loud[i]).collect();
    Some(percentile(&active.iter().map(high).collect::<Vec<_>>(), 95.) - median(&levels))
}

/// What to check in a mix without added effects. Nothing here changes the plan.
pub fn checks(v: &Audio, b: &Audio, review: &Review, tone: Option<&Tone>, learned: Option<&Learned>) -> Vec<Check> {
    if review.plan.neutral {
        return vec![];
    }
    judge(v, b, &planned(v, b, &review.plan, tone), false, review, tone, learned)
}

/// What to check in the finished mix. With `space` it holds the room and echo AA added.
pub fn judge(
    v: &Audio,
    b: &Audio,
    mix: &[Audio; 2],
    space: bool,
    review: &Review,
    tone: Option<&Tone>,
    learned: Option<&Learned>,
) -> Vec<Check> {
    let plan = &review.plan;
    let whole = |kind, value: f64, limit| Check {
        kind,
        start: None,
        end: None,
        value,
        limit,
        try_db: None,
    };
    let mut found: Vec<_> = passages(mix)
        .into_iter()
        .filter_map(|(start, clarity)| {
            let (clarity, end) = (clarity.filter(|&c| c < LEAST_CLARITY)?, (start + PASSAGE).min(v.len()));
            let near = review
                .sections
                .iter()
                .filter(|s| s.audition_db > 0. && s.start < end && start < s.end);
            Some(Check {
                start: Some(start),
                end: Some(end),
                try_db: near.map(|s| s.audition_db).reduce(f64::max),
                ..whole("hard_to_hear", (clarity * 1000.).round() / 1000., LEAST_CLARITY)
            })
        })
        .collect();
    found.sort_by(|a, b| a.value.total_cmp(&b.value));
    let nothing = learn(&[]);
    let learned = learned.unwrap_or(&nothing);
    let reading = typical(&read(&mix[0], &mix[1])).values;
    let compare = |reading: &[Option<f64>; 6], m: usize, low: Option<&'static str>, high: Option<&'static str>| {
        let (([least, most], _), value) = (range(m, learned), reading[m]?);
        let under = least.filter(|&x| value < x).zip(low);
        let (limit, kind) = under.or_else(|| most.filter(|&x| value > x).zip(high))?;
        Some(whole(kind, value, limit))
    };
    let outside = |m, low, high| compare(&reading, m, low, high);
    // Without the room AA adds, a voice as wet as a finished one was recorded or exported that way.
    let wet = if space {
        let bare = planned(v, b, plan, tone);
        compare(&typical(&read(&bare[0], &bare[1])).values, 5, Some("existing_room"), None)
    } else {
        outside(5, Some("existing_room"), None)
    };
    let tail = || review.observations.iter().find(|o| o.kind == "possible_ambience");
    found.extend(wet.or_else(|| tail().map(|o| whole("existing_room", o.value, 0.))));
    if space {
        found.extend(outside(5, None, Some("still_dry")));
    }
    found.extend(outside(0, Some("quiet_voice"), Some("loud_voice")));
    // Dry voices are often steadier than records, and AA has nothing that adds movement.
    found.extend(outside(1, None, Some("wide_swings")));
    found.extend(outside(2, None, Some("boomy")));
    if let Some(sharp) = sharpness(&mix[0]).filter(|&s| s > MOST_SHARP_DB) {
        found.push(whole("sharp_s", rounded(sharp), MOST_SHARP_DB));
    }
    found.extend(plan.rides.iter().filter(|r| r.gain_db.abs() >= MOST_RIDE_DB).map(|r| Check {
        start: Some(r.start),
        end: Some(r.end),
        ..whole("large_move", r.gain_db, MOST_RIDE_DB)
    }));
    let dull = || {
        let of = |m| outside(m, Some("still_dull"), Some("too_bright"));
        of(4).or_else(|| of(3))
    };
    let highs = match tone {
        Some(t) if t.air_db < NO_AIR_DB => Some(whole("no_high_end", t.air_db, NO_AIR_DB)),
        Some(t) => dull().or_else(|| {
            let near = t.shelf_gain_db >= MOST_SHELF_DB - 1.;
            near.then(|| whole("big_boost", t.shelf_gain_db, MOST_SHELF_DB))
        }),
        None => dull(),
    };
    found.extend(highs);
    if reading.iter().all(Option::is_none) {
        found.push(whole("unmeasured", 0., 0.));
    }
    found
}

/// How much of the voice's movement survives under the backing, from 0 to 1. Short-time objective intelligibility
/// (Taal and others, 2011) for the voice alone against the voice with its backing, only while the voice is active.
/// None with less than five seconds of voice.
pub fn clarity(voice: &Audio, backing: &Audio) -> Option<f64> {
    // 25.6 ms every 12.8 ms, and 384 ms at a time, in 15 bands from 150 Hz up.
    const WINDOW: usize = 1229;
    const STEP: usize = 614;
    const SIZE: usize = 2048;
    const RUN: usize = 30;
    const BANDS: usize = 15;
    let n = voice.len().min(backing.len());
    let mono = |x: &Audio| -> Vec<f64> { (0..n).map(|i| f64::from(x.0[0][i] + x.0[1][i]) / 2.).collect() };
    let alone = mono(voice);
    let both: Vec<f64> = alone.iter().zip(mono(backing)).map(|(v, b)| v + b).collect();
    let starts: Vec<usize> = (0..n.saturating_sub(WINDOW)).step_by(STEP).collect();
    let loud: Vec<f64> = starts
        .iter()
        .map(|&a| db(alone[a..a + WINDOW].iter().map(|x| x * x).sum::<f64>() / WINDOW as f64))
        .collect();
    let gate = percentile(&loud, 99.) - 40.;
    let active: Vec<usize> = starts
        .into_iter()
        .zip(&loud)
        .filter(|&(_, &l)| l > gate && l > -80.)
        .map(|(a, _)| a)
        .collect();
    if active.len() * STEP < 5 * SR {
        return None;
    }
    let window: Vec<f64> = (1..=WINDOW)
        .map(|i| 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / (WINDOW + 1) as f64).cos())
        .collect();
    let edge = |i: f64| (150. * 2f64.powf(i / 3. - 1. / 6.) * SIZE as f64 / SR as f64).round() as usize;
    let edges: Vec<[usize; 2]> = (0..BANDS)
        .map(|i| [edge(i as f64), edge(i as f64 + 1.).max(edge(i as f64) + 1)])
        .collect();
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(SIZE);
    let bands = |x: &[f64]| -> Vec<[f64; BANDS]> {
        let (mut frame, mut out) = (fft.make_input_vec(), fft.make_output_vec());
        let of = |&a: &usize| {
            frame.fill(0.);
            for (f, (x, w)) in frame.iter_mut().zip(x[a..a + WINDOW].iter().zip(&window)) {
                *f = x * w;
            }
            fft.process(&mut frame, &mut out).expect("clarity fft");
            std::array::from_fn(|j| out[edges[j][0]..edges[j][1]].iter().map(|c| c.norm_sqr()).sum::<f64>().sqrt())
        };
        active.iter().map(of).collect()
    };
    let (clean, heard) = (bands(&alone), bands(&both));
    let (mut sum, mut count) = (0., 0);
    for end in (RUN..=clean.len()).step_by(5) {
        for j in 0..BANDS {
            let x: [f64; RUN] = std::array::from_fn(|i| clean[end - RUN + i][j]);
            let y: [f64; RUN] = std::array::from_fn(|i| heard[end - RUN + i][j]);
            let energy = |v: &[f64]| v.iter().map(|v| v * v).sum::<f64>();
            if energy(&x) < 1e-16 {
                continue;
            }
            let scale = (energy(&x) / (energy(&y) + 1e-20)).sqrt();
            let y: [f64; RUN] = std::array::from_fn(|i| (y[i] * scale).min(x[i] * (1. + 10f64.powf(0.75))));
            let mean = |v: &[f64]| v.iter().sum::<f64>() / RUN as f64;
            let (mx, my) = (mean(&x), mean(&y));
            let (mut xy, mut xx, mut yy) = (0., 0., 0.);
            for (x, y) in x.iter().zip(&y) {
                xy += (x - mx) * (y - my);
                xx += (x - mx).powi(2);
                yy += (y - my).powi(2);
            }
            if xx * yy > 0. {
                sum += xy / (xx * yy).sqrt();
                count += 1;
            }
        }
    }
    (count > 0).then(|| sum / f64::from(count))
}

/// The rides as a gain for every sample.
pub(super) fn ride_gain(length: usize, rides: &[Ride]) -> Vec<f32> {
    let mut gain = vec![1_f32; length];
    for r in rides {
        let (ramp, change) = (r.ramp() as f64, amp(r.gain_db) - 1.);
        for (i, g) in gain.iter_mut().enumerate().take(r.end).skip(r.start) {
            let edge = (i - r.start).min(r.end - i) as f64 / ramp;
            *g += (change * edge.min(1.)) as f32;
        }
    }
    gain
}

/// The voice and backing as the plan leaves them: rides, tone EQ and faders. Compression, de-essing and room are left out.
pub fn planned(v: &Audio, b: &Audio, p: &MixPlan, tone: Option<&Tone>) -> [Audio; 2] {
    let gain = before_inserts(v.len(), p);
    let shapes: Vec<_> = tone.map(tone_bands).unwrap_or_default().iter().map(biquad).collect();
    let level = amp(p.vocal_db + tone.map_or(0., |t| t.trim_db));
    let voice = |side: &[f32]| {
        let mut chain: Vec<_> = shapes.iter().map(|&s| Filter::new(s)).collect();
        let one = |(&x, &g): (&f32, &f32)| (chain.iter_mut().fold(f64::from(x * g), |s, f| f.next(s)) * level) as f32;
        side.iter().zip(&gain).map(one).collect::<Vec<_>>()
    };
    let bed = amp(p.instrumental_db) as f32;
    [
        Audio([voice(&v.0[0]), voice(&v.0[1])]),
        Audio([0, 1].map(|c| b.0[c].iter().map(|x| x * bed).collect())),
    ]
}

/// Nine in ten record excerpts read above this, so a raised passage aims here.
const CLEAR: f64 = 0.452;
/// Every decibel adds about 0.02 of clarity on real songs, and this much still sounds like the same performance level.
const MOST_UNCOVER_DB: f64 = 3.;
const LEAST_UNCOVER_DB: f64 = 1.;

/// Raise a passage whose words the backing hides, by the smallest half decibel that makes it as clear as records.
/// Other moves stay as they are. The tone EQ counts even where it is switched off, so every mode shares one balance.
pub(super) fn uncover(
    p: &mut MixPlan,
    sections: &mut Vec<Section>,
    [v, b]: [&Audio; 2],
    (voice, bed): (&[f64], &[f64]),
    gate: f64,
    limit: usize,
    targets: &Targets,
) {
    const SECOND: usize = SR / HOP;
    let count = voice.len().min(bed.len());
    let active = |i: &usize| voice[*i] >= gate && voice[*i] > -85. && bed[*i] > -75.;
    // A short clip cannot show what is usual for the song.
    if (0..count).filter(active).count() < 30 * SECOND {
        return;
    }
    let mix = planned(v, b, p, tone_toward(v, b, p, targets).as_ref());
    let most_level = BUILT_IN[0][4] + targets.level_db - Targets::default().level_db;
    let quiet = |at: usize| {
        let at = at / HOP;
        let near = at.saturating_sub(SECOND)..(at + SECOND).min(count);
        near.min_by(|&a, &b| voice[a].total_cmp(&voice[b])).unwrap_or(at) * HOP
    };
    let measured = passages(&mix);
    let hidden: Vec<_> = measured.iter().filter(|x| x.1.is_some_and(|c| c < CLEAR)).map(|x| x.0).collect();
    // When most of a song reads this way it is the overall balance, which records already set.
    if hidden.len() * 2 > measured.iter().filter(|x| x.1.is_some()).count() {
        return;
    }
    let mut raise: Vec<(usize, usize, f64, f64)> = vec![];
    for start in hidden {
        let end = (start + PASSAGE).min(limit);
        if end <= start {
            continue;
        }
        let ride_at = |at: usize| {
            p.rides
                .iter()
                .filter(|r| (r.start..r.end).contains(&at))
                .map(|r| r.gain_db)
                .sum::<f64>()
        };
        let levels: Vec<_> = (start / HOP..(end / HOP).min(count))
            .filter(active)
            .map(|i| voice[i] + ride_at(i * HOP) + p.vocal_db - p.instrumental_db - bed[i])
            .collect();
        if levels.is_empty() {
            continue;
        }
        let most = MOST_UNCOVER_DB.min(((most_level - median(&levels)) * 2.).floor() / 2.);
        let with = |gain: f64| {
            let part = |x: &Audio, g: f32| [0, 1].map(|c| x.0[c][start..end.min(x.len())].iter().map(|s| s * g).collect());
            clarity(&Audio(part(&mix[0], amp(gain) as f32)), &Audio(part(&mix[1], 1.))).unwrap_or(1.)
        };
        let gain = (1..=(2. * most).max(0.) as usize)
            .map(|n| n as f64 / 2.)
            .find(|&g| with(g) >= CLEAR)
            .unwrap_or(most);
        if gain < LEAST_UNCOVER_DB {
            continue;
        }
        match raise.last_mut() {
            // Neighbors move as one, so the voice does not dip between them.
            Some(last) if last.1 == start => {
                last.1 = end;
                last.3 = last.3.min(most);
                last.2 = last.2.max(gain).min(last.3);
            }
            _ => raise.push((start, end, gain, most)),
        }
    }
    for (start, end, gain, _) in raise {
        let mut free = vec![];
        let (mut from, stop) = (quiet(start).max(HOP), quiet(end).min(limit));
        // Moves are in order and may never touch. One can end just inside this passage, or right where it begins or ends.
        for r in p.rides.iter().filter(|r| r.start < stop + HOP) {
            free.push((from, r.start.saturating_sub(HOP)));
            from = from.max(r.end + HOP);
        }
        free.push((from, stop));
        for (start, end) in free.into_iter().filter(|(a, z)| *z >= a + rides::PASSAGE) {
            sections.retain(|s| s.audition_db <= 0. || s.end <= start || s.start >= end);
            p.reasons.push(format!(
                "{:.2}-{:.2} s. The backing hides more of the words here than on nine in ten records. Raised {gain:+.1} dB before FX. Lower or bypass the pre-FX envelope if the words are clear enough.",
                start as f64 / SR as f64,
                end as f64 / SR as f64
            ));
            p.rides.push(Ride { start, end, gain_db: gain });
        }
        p.rides.sort_by_key(|r| r.start);
    }
}

/// The plan leaves headroom for the recordings and rides alone. Tone EQ and room can add peaks on top.
/// Lowers both faders until the sum of `mix` has 1 dB of sample headroom, and `mix` with them.
pub fn headroom(p: &mut MixPlan, mix: &mut [Audio; 2]) {
    if p.neutral {
        return;
    }
    let [voice, bed] = mix;
    let mut peak = 0_f32;
    for (v, b) in voice.0.iter().zip(&bed.0) {
        for i in 0..v.len().max(b.len()) {
            let (v, b) = (v.get(i).copied().unwrap_or_default(), b.get(i).copied().unwrap_or_default());
            peak = peak.max(v.abs()).max(b.abs()).max((v + b).abs());
        }
    }
    if f64::from(peak) > amp(-1.) {
        let trim = ((-1. - 20. * f64::from(peak).log10()) * 100.).floor() / 100.;
        p.vocal_db = rounded(p.vocal_db + trim);
        p.instrumental_db = rounded(p.instrumental_db + trim);
        p.reasons.push(format!(
            "Both faders moved {trim:+.2} dB because the vocal effects add peaks. The balance stays the same. Check rendered peaks."
        ));
        p.actions = p.action_index();
        let trim = amp(trim) as f32;
        mix.iter_mut().flat_map(|x| &mut x.0).flatten().for_each(|s| *s *= trim);
    }
}

/// `clarity` for every 30 seconds, by where they start.
pub fn passages([voice, backing]: &[Audio; 2]) -> Vec<(usize, Option<f64>)> {
    passages_for(voice, backing)
}

pub(super) fn passages_for(voice: &Audio, backing: &Audio) -> Vec<(usize, Option<f64>)> {
    let n = voice.len().min(backing.len());
    let cut = |x: &Audio, a: usize| Audio([0, 1].map(|c| x.0[c][a..(a + PASSAGE).min(n)].to_vec()));
    let starts: Vec<_> = (0..((n + PASSAGE / 3) / PASSAGE).max(1)).map(|i| i * PASSAGE).collect();
    let mut found = vec![];
    for few in starts.chunks(super::records::AT_ONCE) {
        thread::scope(|s| {
            let runs: Vec<_> = few
                .iter()
                .map(|&a| s.spawn(move || (a, clarity(&cut(voice, a), &cut(backing, a)))))
                .collect();
            found.extend(runs.into_iter().map(|r| r.join().expect("clarity")));
        });
    }
    found
}
