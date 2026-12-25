//! drops: in which small songs the page says something else about your reverb if the rig forgets how much music is left.
use lab::common::*;
use lab::songs::{breath_of, bright, release};
use meek_core::align::separate;
use meek_core::compare::{Report, analyse};
use meek_core::dsp::{Audio, SR};
use meek_core::features::{profile, track};
use meek_core::mixer::{Checked, Rig, Settings};
use rayon::prelude::*;

fn main() {
    let mut work: Vec<(u64, f64, usize)> = Vec::new();
    for seed in [3, 7, 9] {
        for to in [1.9, 1.78] {
            for every in [7, 15] {
                work.push((seed, to, every));
            }
        }
    }
    let rows: Vec<String> = work.par_iter().map(|&(seed, to, every)| {
        let (inst, tone, _) = synth_song(60.0, seed);
        let dry = mix(&tone, &breath_of(&tone, 11));
        let full = mix(&inst, &release(&dry));
        let whole = mix(&inst, &bright(&dry));
        let g = |i: usize| if i > 45 * SR || (i / (SR * every / 100)).is_multiple_of(2) { 2.0 } else { to };
        let whole = Audio(whole.0.map(|ch| ch.iter().enumerate().map(|(i, &v)| (f64::from(v) * g(i)) as f32).collect()));
        let it = track(&inst, false);
        let run = || -> Result<String, String> {
            let theirs = separate(&full, &inst, &it)?;
            let reference = profile(&theirs.track, &it, theirs.bleed_db, Some(theirs.bleed_bands), None)?;
            let yours = separate(&whole, &inst, &it)?;
            let read = profile(&yours.track, &it, yours.bleed_db, Some(yours.bleed_bands.clone()), Some(reference.spans.clone()))?;
            let check = analyse(&reference, &read, None, 0, 0.0, 1.0);
            let checked = Checked { bleed: yours.bleed_db, bleed_bands: yours.bleed_bands, lag_ms: 0.0, corr: 1.0 };
            let left: usize = yours.track.left.iter().map(|x| 4 + 4 * x.len()).sum();
            let rig = Rig::new(&yours.vocal, yours.track, it.clone(), theirs.track.k, reference, checked);
            let bytes = rig.to_bytes()?;
            let older = [&b"MEEKRIG1"[..], &bytes[8..bytes.len() - left]].concat();
            let say = |r: &Report| r.space.iter().map(|x| format!("{}={:.1}{:?}", x.key, x.yours, x.status)).collect::<Vec<_>>();
            let said = |b: &[u8]| -> Result<Vec<String>, String> { Ok(say(&Rig::from_bytes(b)?.report(&Settings::default())?)) };
            let a = say(&check);
            let differ = |b: Vec<String>| a.iter().zip(&b).filter(|(x, y)| x != y).map(|(x, y)| format!("{x} but {y}")).collect::<Vec<_>>().join("; ");
            Ok(format!("bleed {:.0} | page: {} | without: {}", yours.bleed_db, differ(said(&bytes)?), differ(said(&older)?)))
        };
        format!("{seed} {to} {every}: {}", run().unwrap_or_else(|e| format!("failed: {e}")))
    }).collect();
    println!("{}", rows.join("\n"));
}
