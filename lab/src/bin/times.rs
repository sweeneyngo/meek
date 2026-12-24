//! times [RUNS]: how long taking the music out of a four-minute song takes, and all of `meek reference` after the files are
//! read, for every version of core on the same machine. The versions take turns.
use std::hint::black_box;
use std::time::Instant;

use lab::common::*;
use lab::versions;
use meek_core::dsp::SR;

fn main() {
    let runs: usize = std::env::args().nth(1).map_or(5, |a| a.parse().unwrap());
    let (inst, voice) = looped(240);
    assert_eq!(inst.len(), 240 * SR);
    let full = mix(&inst, &voice);
    let mut took: Vec<(&str, Vec<f64>, Vec<f64>)> = ["old", "draft", "new"].map(|v| (v, Vec::new(), Vec::new())).into();
    macro_rules! time {
        ($at:expr, $v:ident) => {{
            let start = Instant::now();
            black_box(versions::$v::subtract(&full, &inst));
            took[$at].1.push(start.elapsed().as_secs_f64());
            let start = Instant::now();
            black_box(versions::$v::separated(&full, &inst).is_ok());
            took[$at].2.push(start.elapsed().as_secs_f64());
        }};
    }
    for _ in 0..=runs {
        time!(0, old);
        time!(1, draft);
        time!(2, new);
    }
    let middle = |v: &[f64]| {
        let mut v = v[1..].to_vec(); // The first round warms up.
        v.sort_unstable_by(f64::total_cmp);
        (v[v.len() / 2], v[0], v[v.len() - 1])
    };
    for (v, sub, all) in &took {
        let (a, b) = (middle(sub), middle(all));
        println!(
            "TIMES {v:6} the subtraction {:.2} s ({:.2} to {:.2}), with the measuring {:.2} s ({:.2} to {:.2}), {runs} runs, {} threads",
            a.0, a.1, a.2, b.0, b.1, b.2, rayon::current_num_threads()
        );
    }
}
