//! Many songs of every kind: how much of the music each version leaves in the voice.
use lab::common::*;
use lab::songs::{files, limit};
use lab::versions::*;
use lab::wild::{make, wild};
use lab::{left_db, rests_db};
use meek_core::dsp::Audio;
use meek_core::stats::percentile;
use rayon::prelude::*;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let count: u64 = args.get(1).map_or(40, |a| a.parse().unwrap());
    let kind = args.get(2).cloned().unwrap_or("lossless".into());
    let rests: Option<f64> = args.get(3).and_then(|a| a.parse().ok());
    let seconds: f64 = args.get(4).map_or(40.0, |a| a.parse().unwrap());
    let from: u64 = args.get(5).map_or(1, |a| a.parse().unwrap());
    let _ = limit;
    let rows: Vec<_> = (from..from + count)
        .into_par_iter()
        .map(|seed| {
            let w = wild(seed, rests);
            let (inst, voice) = make(&w, seconds);
            let (full, off, copy) = if kind == "lossless" {
                (mix(&inst, &voice), inst.clone(), voice.clone())
            } else {
                files(&kind, &inst, &voice, &format!("wild-{seed}"))
            };
            let full = if kind == "lossless" { full } else {
                // Lined up already: the off-vocal starts 0.25 s later.
                let cut = full.len().saturating_sub(off.len());
                Audio(full.0.map(|ch| ch[cut..].to_vec()))
            };
            let n = full.len().min(off.len()).min(copy.len());
            let trim = |x: &Audio| Audio(x.0.clone().map(|ch| ch[..n].to_vec()));
            let (full, off, copy) = (trim(&full), trim(&off), trim(&copy));
            let got = [old::subtract(&full, &off), draft::subtract(&full, &off), exp::subtract(&full, &off), new::subtract(&full, &off)];
            let left: [f64; 4] = std::array::from_fn(|i| left_db(&got[i], &copy, &off));
            let calm: [f64; 4] = std::array::from_fn(|i| rests_db(&got[i], &off, &copy));
            (w, left, calm)
        })
        .collect();
    println!("{:>5} {:>5} {:>5} {:>5} {:>5} {:>5} {:>5} {:>5} {:>4} {:>5} | {:>6} {:>6} {:>6} {:>6} | worse", "seed", "rest", "line", "vib", "brth", "pads", "air", "over", "loop", "held", "old", "draft", "exp", "new");
    for (w, l, _) in &rows {
        let worse: Vec<&str> = ["draft", "exp", "new"].iter().zip(&l[1..]).filter(|(_, x)| **x > l[0] + 0.5).map(|(n, _)| *n).collect();
        println!(
            "{:5} {:4.0}% {:5.1} {:5.3} {:5.0} {:5.2} {:5.0} {:5.1} {:>4} {:5.2} | {:6.1} {:6.1} {:6.1} {:6.1} | {}",
            w.seed, 100.0 * w.rests, w.line, w.vibrato, w.breath, w.pads, w.air, w.over, w.looped, w.held, l[0], l[1], l[2], l[3], worse.join(" ")
        );
    }
    let col = |i: usize| rows.iter().map(|r| r.1[i]).collect::<Vec<f64>>();
    for (i, name) in ["old", "draft", "exp", "new"].iter().enumerate() {
        let c = col(i);
        let d: Vec<f64> = c.iter().zip(col(0)).map(|(a, b)| a - b).collect();
        let e: Vec<f64> = c.iter().zip(col(1)).map(|(a, b)| a - b).collect();
        println!(
            "{name:6} median {:6.1}  p10 {:6.1}  p90 {:6.1}  max {:6.1} | against old: median {:+5.1} worst {:+5.1}, worse in {} of {} | against draft: median {:+5.1} worst {:+5.1} best {:+5.1}, worse in {}",
            percentile(&c, 50.0), percentile(&c, 10.0), percentile(&c, 90.0), percentile(&c, 100.0),
            percentile(&d, 50.0), percentile(&d, 100.0), d.iter().filter(|x| **x > 0.5).count(), d.len(),
            percentile(&e, 50.0), percentile(&e, 100.0), percentile(&e, 0.0), e.iter().filter(|x| **x > 0.5).count(),
        );
    }
}
