//! How far the guess of the music left is off where the music stops for a moment: the draft, and with the fix from try-left.
use lab::common::*;
use lab::ridden;
use lab::wild::{make, wild};
use meek_core::dsp::{Audio, SR};
use meek_core::features::track;
use meek_core::stats::db;
use rayon::prelude::*;

fn off(vocal: &Audio, left: &[f32], voice: &Audio, music_k: &[f32], at: &dyn Fn(usize) -> bool) -> f64 {
    let wrong = track(&mix(vocal, &ridden(voice, |_| -1.0)), false);
    let sum = |of: &dyn Fn(usize) -> f64| (0..left.len()).filter(|&t| at(t)).map(of).sum::<f64>();
    db(sum(&|t| f64::from(left[t]) * f64::from(music_k[t]))) - db(sum(&|t| f64::from(wrong.k[t])))
}

fn main() {
    let mut cases: Vec<(String, Audio, Audio)> = vec![("SONG".into(), SONG.inst.clone(), SONG.vocal.clone())];
    cases.extend((1..=8u64).map(|s| {
        let (i, v) = make(&wild(s, None), 40.0);
        (format!("wild {s}"), i, v)
    }));
    let jumps = |i: usize| if (i / (SR * 3 / 20)).is_multiple_of(2) { 2.0 } else { 1.78 };
    let flat = |_: usize| 1.0;
    let slow = |i: usize| 1.0 + 0.2 * (i as f64 / SR as f64).sin();
    let rides: [(&str, &(dyn Fn(usize) -> f64 + Sync)); 3] = [("level", &flat), ("jumps", &jumps), ("slow", &slow)];
    println!("{:8} {:6} {:>8} | {:>7} {:>7} | next to a stop: {:>7} {:>7}", "song", "ride", "stops to", "draft", "fixed", "draft", "fixed");
    let mut work = Vec::new();
    for (name, i, v) in &cases {
        for (ride, by) in &rides {
            for to in [1.0, 1e-2, 1e-3, 1e-5, 0.0] {
                work.push((name, i, v, *ride, *by, to));
            }
        }
    }
    let rows: Vec<String> = work
        .par_iter()
        .map(|(name, i, v, ride, by, to)| {
            let stopped = |t: usize| (38..53).contains(&(t % 100));
            let inst = ridden(i, |s| if (40..50).contains(&(s % SR * 100 / SR)) { *to } else { 1.0 });
            let full = ridden(&mix(&inst, v), by);
            let voice = ridden(v, by);
            let k = track(&inst, false).k;
            let here = |x: &Audio| meek_draft::dsp::Audio(x.0.clone());
            let (a, left_a) = meek_draft::dsp::subtract(&here(&full), &here(&inst));
            let there = |x: &Audio| meek_left::dsp::Audio(x.0.clone());
            let (b, left_b) = meek_left::dsp::subtract(&there(&full), &there(&inst));
            let (a, b) = (Audio(a.0), Audio(b.0));
            let near = |t: usize| (36..40).contains(&(t % 100)) || (50..54).contains(&(t % 100));
            let _ = stopped;
            format!(
                "{name:8} {ride:6} {to:>8.0e} | {:7.1} {:7.1} | {:7.1} {:7.1}",
                off(&a, &left_a, &voice, &k, &|_| true),
                off(&b, &left_b, &voice, &k, &|_| true),
                off(&a, &left_a, &voice, &k, &near),
                off(&b, &left_b, &voice, &k, &near)
            )
        })
        .collect();
    println!("{}", rows.join("\n"));
}
