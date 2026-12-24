//! floor: small made-up songs that show each of the two new rules: before them, and now.
use lab::common::*;
use lab::ridden;
use lab::songs::MIXES;
use lab::versions;
use meek_core::dsp::{Audio, SR};

macro_rules! say {
    ($v:ident, $full:expr, $off:expr, $voice:expr) => {{
        let got = versions::$v::separated($full, $off).unwrap();
        let (report, _) = got.report_on($voice).unwrap();
        let space = got.reference.as_ref().unwrap().space.clone();
        let bands: Vec<String> = report.tone.fit.iter().flat_map(|f| f.by_band.iter().filter(|b| b[1].abs() > 0.5)).map(|b| format!("{:.0}:{:+.1}", b[0], b[1])).collect();
        format!("floor {:6.1} early {:6.1} bleed {:6.1} kept {:?} asks {:?} off {:?}", space.tail_floor, space.tail_early, got.bleed, versions::$v::unknown(&report), versions::$v::asks(&report), bands)
    }};
}

fn both(name: &str, full: &Audio, inst: &Audio, voice: &Audio) {
    println!("{name:34} before {}", say!(left, full, inst, voice));
    println!("{name:34} now    {}", say!(new, full, inst, voice));
}

fn main() {
    let which = std::env::args().nth(1).unwrap();
    for seed in [3u64, 7] {
        let (inst, tone, phrases) = synth_song(40.0, seed);
        let dry = mix(&tone, &breath(&tone));
        let sung = |s: usize| phrases.iter().any(|&(a, b)| (a..b).contains(&(s as f64 / SR as f64)));
        if which == "rests" {
            for top in [3000.0, 6000.0, 12000.0] {
                let dull = lowpass(&inst, top);
                for (mixed, how) in MIXES {
                    let voice = how(&dry);
                    both(&format!("{seed} music to {top} {mixed}"), &mix(&dull, &voice), &dull, &voice);
                }
            }
        }
        if which == "treble" {
            // The treble of the music goes down while someone sings, as in a master pressed in bands. The voice has none.
            for (top, by) in [(9000.0, 0.85), (6000.0, 0.85), (4000.0, 0.85), (4000.0, 0.9), (6000.0, 0.8)] {
                let low = lowpass(&inst, top);
                let high = mix(&inst, &scale(&Audio(low.0.clone().map(|ch| ch.iter().map(|v| -v).collect())), 0.0));
                let voice = lowpass(&dry, 9000.0);
                let voice = mix(&voice, &ridden(&scale(&shaped_noise(&mut Rng::new(9), 40.0, 0.0, 0.0004), 0.0), |s| if sung(s) { 1.0 } else { 0.0 }));
                let full = mix(&mix(&low, &ridden(&high, |s| if sung(s) { by } else { 1.0 })), &voice);
                both(&format!("{seed} treble over {top} x{by}"), &full, &inst, &voice);
            }
        }
        if which == "encoder" {
            // Noise in the treble, louder while someone sings.
            for (under, more) in [(-20.0, 5.0), (-17.0, 5.0), (-17.0, 3.0), (-14.0, 5.0)] {
                let voice = lowpass(&dry, 9000.0);
                let voice = mix(&voice, &ridden(&shaped_noise(&mut Rng::new(9), 40.0, 0.0, 0.0004), |s| if sung(s) { 1.0 } else { 0.0 }));
                let low = lowpass(&inst, 9000.0);
                let high = mix(&inst, &Audio(low.0.clone().map(|ch| ch.iter().map(|v| -v).collect())));
                let level = |x: &Audio| (x.0[0].iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / x.len() as f64).sqrt();
                let noise = shaped_noise(&mut Rng::new(12), 40.0, 0.5, 1.0);
                let noise = mix(&noise, &Audio(lowpass(&noise, 9000.0).0.map(|ch| ch.iter().map(|v| -v).collect())));
                let g = level(&high) / level(&noise) * 10f64.powf(under / 20.0);
                let up = 10f64.powf(more / 20.0);
                let full = mix(&mix(&inst, &voice), &ridden(&noise, |s| if sung(s) { g * up } else { g }));
                both(&format!("{seed} noise {under} dB, {more} more"), &full, &inst, &voice);
            }
        }
    }
}
