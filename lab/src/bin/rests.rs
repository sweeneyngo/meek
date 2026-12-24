//! What each version leaves behind when the voice rests less and less.
use lab::common::*;
use lab::songs::*;
use lab::versions::*;
use lab::{error_db, left_db, rests_db, ridden};
use meek_core::dsp::{Audio, SR};
use rayon::prelude::*;

/// Chords going round and a voice in step with them, resting for `share` of every 4 s.
fn loops(seconds: usize, share: f64) -> (Audio, Audio) {
    let (inst, voice) = looped(seconds);
    // The voice of the first 2 s, over and over: it never rests by itself.
    let all = Audio(voice.0.map(|ch| (0..seconds * SR).map(|s| ch[s % (2 * SR)]).collect()));
    (inst, gate(&all, share, 4.0))
}

fn gate(x: &Audio, share: f64, period: f64) -> Audio {
    let sings = period * (1.0 - share);
    ridden(x, |s| {
        let t = (s as f64 / SR as f64) % period;
        if share <= 0.0 { return 1.0; }
        (t / 0.02).min(1.0).min(((sings - t) / 0.02).max(0.0)).min(1.0)
    })
}

fn noise(seconds: f64, share: f64) -> (Audio, Audio) {
    let inst = shaped_noise(&mut Rng::new(1), seconds, 0.3, 0.1);
    let voice = shaped_noise(&mut Rng::new(2), seconds, 0.3, 0.06);
    (inst, gate(&voice, share, 4.0))
}

fn band(seed: u64, seconds: f64, share: f64) -> (Audio, Audio) {
    let gap = 3.0 * share / (1.0 - share);
    band_song_with(seed, seconds, (2.0, 4.0), (0.8 * gap, 1.2 * gap), 0.0)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let shares: Vec<f64> = args.get(1).map_or(vec![0.0, 0.03, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4], |a| {
        a.split(',').map(|x| x.parse().unwrap()).collect()
    });
    let mut cases: Vec<(String, f64, Audio, Audio)> = Vec::new();
    for &share in &shares {
        let (i, v) = loops(32, share);
        cases.push(("loop".into(), share, i, v));
        let (i, v) = noise(40.0, share);
        cases.push(("noise".into(), share, i, v));
    }
    let bands: Vec<_> = shares
        .par_iter()
        .flat_map(|&share| (1..=3u64).into_par_iter().map(move |seed| (share, seed)))
        .map(|(share, seed)| {
            let (i, v) = band(seed, 40.0, share);
            (format!("band{seed}"), share, i, v)
        })
        .collect();
    cases.extend(bands);
    let wet: Vec<_> = cases.par_iter().map(|(n, s, i, v)| (format!("{n}+verb"), *s, i.clone(), reverb(v, 1.5, -12.0, 1, -4.0))).collect();
    cases.extend(wet);
    println!("{:12} {:>5} | {:>7} {:>7} {:>7} {:>7} | rests: {:>7} {:>7} {:>7} {:>7}", "song", "rests", "old", "draft", "exp", "new", "old", "draft", "exp", "new");
    let mut rows: Vec<(String, f64, [f64; 4], [f64; 4])> = cases
        .par_iter()
        .map(|(name, share, inst, voice)| {
            let full = mix(inst, voice);
            let got = [old::subtract(&full, inst), draft::subtract(&full, inst), exp::subtract(&full, inst), new::subtract(&full, inst)];
            let left = std::array::from_fn(|i| left_db(&got[i], voice, inst));
            let dry_rests = std::array::from_fn(|i| rests_db(&got[i], inst, voice));
            let _ = error_db;
            (name.clone(), *share, left, dry_rests)
        })
        .collect();
    rows.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
    for (name, share, l, r) in rows {
        println!(
            "{name:12} {:>4.0}% | {:7.1} {:7.1} {:7.1} {:7.1} | rests: {:7.1} {:7.1} {:7.1} {:7.1}",
            share * 100.0, l[0], l[1], l[2], l[3], r[0], r[1], r[2], r[3]
        );
    }
}
