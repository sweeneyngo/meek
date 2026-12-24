//! Which small song shows that the guess is off where the music stops: the draft, and with the fix from try-left. Then what
//! that does to the readings.
use lab::common::*;
use lab::ridden;
use lab::songs::breath_of;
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
    let jumps = |i: usize| if (i / (SR * 3 / 20)).is_multiple_of(2) { 2.0 } else { 1.78 };
    let slow = |i: usize| 1.0 + 0.03 * (i as f64 / SR as f64).sin();
    let rides: [(&str, &(dyn Fn(usize) -> f64 + Sync)); 2] = [("jumps", &jumps), ("slow", &slow)];
    let noise = shaped_noise(&mut Rng::new(1), 20.0, 0.0, 0.1);
    let rests = |rms: f64, n: usize| ridden(&shaped_noise(&mut Rng::new(2), 20.0, 0.0, rms), move |s| if s % SR < SR * n / 10 { 1.0 } else { 0.0 });
    let breathy = mix(&SONG.vocal, &breath(&SONG.vocal));
    let songs = [
        ("SONG", SONG.inst.clone(), SONG.vocal.clone()),
        ("SONG+breath", SONG.inst.clone(), breathy),
        ("noise, loud, 7/10", noise.clone(), rests(0.3, 7)),
        ("noise, even, 7/10", noise.clone(), rests(0.1, 7)),
        ("noise, soft, 7/10", noise.clone(), rests(0.03, 7)),
        ("noise, loud, 10/10", noise.clone(), rests(0.3, 10)),
    ];
    println!("{:20} {:6} {:>8} {:>7} {:>7}", "song", "ride", "stops to", "draft", "fixed");
    for (name, i, v) in &songs {
        for (ride, by) in rides {
            for to in [1.0, 1e-3, 1e-5] {
                let inst = ridden(i, |s| if (40..50).contains(&(s % SR * 100 / SR)) { to } else { 1.0 });
                let full = ridden(&mix(&inst, v), by);
                let voice = ridden(v, by);
                let k = track(&inst, false).k;
                let a = meek_draft::dsp::subtract(&meek_draft::dsp::Audio(full.0.clone()), &meek_draft::dsp::Audio(inst.0.clone()));
                let b = meek_left::dsp::subtract(&meek_left::dsp::Audio(full.0.clone()), &meek_left::dsp::Audio(inst.0.clone()));
                println!(
                    "{name:20} {ride:6} {to:>8.0e} {:7.1} {:7.1}",
                    off(&Audio(a.0.0), &a.1, &voice, &k, &|_| true),
                    off(&Audio(b.0.0), &b.1, &voice, &k, &|_| true)
                );
            }
        }
    }

    // A break: the music stops for a while as every line ends, and as every other begins.
    println!("\nreadings of the reverb kept back, songs with a break of 0.1 s in the music at n places a line");
    let seeds: Vec<u64> = (1..=24).filter(|&s| s != 11).collect();
    for (what, wet) in [("bright reverb", true), ("dry", false)] {
        for (ride, by) in [("level", &(|_: usize| 1.0) as &(dyn Fn(usize) -> f64 + Sync)), ("jumps", &jumps)] {
            for to in [1.0, 1e-5] {
                let got: Vec<[usize; 4]> = seeds
                    .par_iter()
                    .map(|&seed| {
                        let (inst, vocal, phrases) = synth_song(40.0, seed);
                        let vocal = mix(&vocal, &breath_of(&vocal, seed + 100));
                        let voice = if wet { reverb(&vocal, 1.6, -12.0, 4, -4.0) } else { vocal };
                        let stop = |s: usize| {
                            let t = s as f64 / SR as f64;
                            phrases.iter().any(|&(a, b)| (a + 0.5..a + 0.6).contains(&t) || (b + 0.3..b + 0.4).contains(&t))
                        };
                        let inst = ridden(&inst, |s| if stop(s) { to } else { 1.0 });
                        let full = ridden(&mix(&inst, &voice), by);
                        let copy = ridden(&voice, by);
                        macro_rules! by {
                            ($v:ident) => {{
                                let got = lab::versions::$v::separated(&full, &inst).unwrap();
                                match got.report_on(&copy) {
                                    Ok((r, _)) => [lab::versions::$v::asks(&r).len(), lab::versions::$v::unknown(&r).len()],
                                    Err(_) => [99, 99],
                                }
                            }};
                        }
                        let (a, b) = (by!(draft), by!(left));
                        [a[0], a[1], b[0], b[1]]
                    })
                    .collect();
                let n = |i: usize| got.iter().map(|g| g[i]).sum::<usize>();
                println!("{what:14} {ride:6} {to:>8.0e} | wrong: draft {:3} fixed {:3} | kept back: draft {:3} fixed {:3} | {} songs", n(0), n(2), n(1), n(3), seeds.len());
            }
        }
    }
}
