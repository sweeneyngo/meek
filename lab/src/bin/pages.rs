//! Where the page and `meek check --mix` differ on your reverb: the draft's rig and the new one.
use lab::common::*;
use lab::songs::{MIXES, band_song, breath_of, bright, files, release};
use lab::store::mine;
use meek_core::dsp::{Audio, SR};
use rayon::prelude::*;

macro_rules! differ {
    ($core:ident, $full:expr, $off:expr, $whole:expr) => {{
        use $core::align::separate;
        use $core::compare::{Report, analyse};
        use $core::features::{profile, track};
        use $core::mixer::{Checked, Rig, Settings};
        let here = |x: &Audio| $core::dsp::Audio(x.0.clone());
        let off = here($off);
        let it = track(&off, false);
        let run = || -> Result<String, String> {
            let theirs = separate(&here($full), &off, &it)?;
            let reference = profile(&theirs.track, &it, theirs.bleed_db, Some(theirs.bleed_bands), None)?;
            let yours = separate(&here($whole), &off, &it)?;
            let read = profile(&yours.track, &it, yours.bleed_db, Some(yours.bleed_bands.clone()), Some(reference.spans.clone()))?;
            let check = analyse(&reference, &read, None, 0, 0.0, 1.0);
            let checked = Checked { bleed: yours.bleed_db, bleed_bands: yours.bleed_bands, lag_ms: 0.0, corr: 1.0 };
            let rig = Rig::new(&yours.vocal, yours.track, it.clone(), theirs.track.k, reference, checked);
            let page = Rig::from_bytes(&rig.to_bytes()?)?.report(&Settings::default())?;
            let say = |r: &Report| r.space.iter().map(|x| format!("{}={:.1}{:?}", x.key, x.yours, x.status)).collect::<Vec<_>>();
            let (a, b) = (say(&check), say(&page));
            let off: Vec<String> = a.iter().zip(&b).filter(|(x, y)| x != y).map(|(x, y)| format!("{x} but the page {y}")).collect();
            Ok(if off.is_empty() { "same".into() } else { off.join("; ") })
        };
        run().unwrap_or_else(|e| format!("failed: {e}"))
    }};
}

fn main() {
    let jump = |x: &Audio, to: f64| {
        let g = |i: usize| if (i / (SR * 3 / 20)).is_multiple_of(2) { 2.0 } else { to };
        Audio(x.0.clone().map(|ch| ch.iter().enumerate().map(|(i, &v)| (f64::from(v) * g(i)) as f32).collect()))
    };
    let mut work: Vec<(String, u64, f64)> = Vec::new();
    for seed in [3, 7, 9, 13, 22] {
        for to in [1.9, 1.78, 1.6] {
            work.push(("jumps".into(), seed, to));
        }
    }
    for seed in 1..=8 {
        for kind in ["loud", "louder", "one mp3", "two 320k", "two 128k"] {
            work.push((kind.into(), seed, 0.0));
        }
    }
    mine(work).par_iter().for_each(|(kind, seed, to)| {
        let (full, off, whole) = if kind == "jumps" {
            let (inst, tone, _) = synth_song(60.0, *seed);
            let dry = mix(&tone, &breath_of(&tone, 11));
            (mix(&inst, &release(&dry)), inst.clone(), jump(&mix(&inst, &bright(&dry)), *to))
        } else {
            let (inst, dry) = band_song(*seed, 60.0);
            let (full, off, _) = files(kind, &inst, &MIXES[1].1(&dry), &format!("page-{seed}-{kind}-a").replace(' ', "-"));
            let (whole, _, _) = files(kind, &inst, &MIXES[2].1(&dry), &format!("page-{seed}-{kind}-b").replace(' ', "-"));
            (full, off, whole)
        };
        let old = differ!(meek_draft, &full, &off, &whole);
        let new = differ!(meek_core, &full, &off, &whole);
        println!("ROW\tpages\tboth\t{kind}|{seed}|{to}\tdraft: {old}\tnew: {new}");
    });
}
