//! gate copies LABEL FROM TO | gate real LABEL FOLDER: for every band of the tone, how far off meek reads it, and how far
//! the voice is over the music that may be left there while someone sings: by the quietest seconds, by what the frames say,
//! and really.
use std::path::Path;

use lab::common::scale;
use lab::songs::{MIXES, band_song, files};
use lab::store::mine;
use lab::{real, versions};
use meek_core::align::align_to;
use meek_core::dsp::{Audio, NB, T};
use meek_core::features::{Track, smooth_db, track};
use meek_core::stats::{db, percentile};
use rayon::prelude::*;

fn bands(full: &Audio, off: &Audio, voice: &Audio) -> String {
    let got = match versions::new::separated(full, off) {
        Ok(got) => got,
        Err(e) => return format!("failed: {e}"),
    };
    let Ok(orig) = got.reference.clone() else { return "failed: no voice".into() };
    let n = got.vocal.len().min(voice.len());
    let cut = |x: &Audio| Audio(x.0.clone().map(|ch| ch[..n].to_vec()));
    let rest = track(&Audio(std::array::from_fn(|c| (0..n).map(|s| got.vocal.0[c][s] - voice.0[c][s]).collect())), false);
    let truth = track(&cut(voice), true);
    let v: &Track = &got.track;
    let lv = smooth_db(&v.k);
    let len = v.k.len().min(rest.k.len());
    let inside: Vec<usize> = orig.spans.iter().flat_map(|s| s[0]..s[1].min(len)).collect();
    let cut = percentile(&inside.iter().map(|&t| lv[t]).collect::<Vec<_>>(), 95.0) - 20.0;
    let frames: Vec<usize> = inside.into_iter().filter(|&t| lv[t] > cut).collect();
    let sum = |f: &dyn Fn(usize) -> f64| db(frames.iter().map(|&t| f(t)).sum::<f64>());
    let k = [sum(&|t| f64::from(v.k[t])), sum(&|t| f64::from(truth.k[t]))];
    let all_left = sum(&|t| f64::from(rest.k[t])) - sum(&|t| f64::from(got.it.k[t]));
    let least = |x: f64| 10f64.powf(x / 10.0);
    let left = |t: usize| f64::from(v.left[t]);
    let all_said = sum(&|t| f64::from(got.it.k[t]) * left(t).max(least(got.bleed))) - sum(&|t| f64::from(got.it.k[t]));
    // The same share from the other guess, which counts how far from 1 a level is that isn't used.
    let away = versions::exp::separated(full, off).map_or(f64::NAN, |other| {
        sum(&|t| f64::from(got.it.k[t]) * f64::from(other.track.away[t])).max(sum(&|t| f64::from(got.it.k[t]) * least(got.bleed))) - sum(&|t| f64::from(got.it.k[t]))
    });
    let shrink = {
        let aligned = align_to(off, &got.it.k, full, true).unwrap().audio;
        let here = |x: &Audio| meek_exp::dsp::Audio(x.0.clone());
        meek_exp::dsp::shrink(&here(&aligned), &here(off))
    };
    let mut out = vec![format!("away={away:.1}"), format!("sung={all_left:.1}"), format!("said={all_said:.1}"), format!("bleed={:.1}", got.bleed)];
    for b in 0..NB {
        let (own, music) = (sum(&|t| f64::from(v.bands[t][b])), sum(&|t| f64::from(got.it.bands[t][b])));
        let real = sum(&|t| f64::from(truth.bands[t][b]));
        let quiet = own - music - got.bands[b];
        let said = own - sum(&|t| f64::from(got.it.bands[t][b]) * left(t).max(least(got.bands[b])));
        let really = own - sum(&|t| f64::from(rest.bands[t][b]));
        out.push(format!("{:.0}:{:.2}:{quiet:.1}:{said:.1}:{really:.1}:{:.1}:{:.1}", T.centers[b], (own - k[0]) - (real - k[1]), own - k[0], own - music) + &format!(":{:.4}", shrink[b]));
    }
    out.join(" ")
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let label = args[2].as_str();
    if args[1] == "real" {
        let folder = Path::new(&args[3]);
        let music = real::load(&folder.join("parade.mp3"));
        let place = std::env::temp_dir().join(format!("gate-{}", std::process::id()));
        std::fs::create_dir_all(&place).unwrap();
        for song in real::SONGS.iter().filter(|s| args.get(4).is_none_or(|a| s.0.contains(a.as_str()))) {
            let releases = real::releases(song, &music, &folder.join("vocadito.zip"));
            let rows: Vec<String> = real::KINDS
                .par_iter()
                .map(|&(kind, loud, full, off)| {
                    let release = &releases[usize::from(loud)];
                    let file = |name: &str, sound: &Audio, (ending, how): real::Format| {
                        let path = place.join(format!("{}-{kind}-{name}.{ending}", song.0).replace(' ', "_"));
                        real::save(&path, sound, how);
                        real::load(&path)
                    };
                    let (full, off) = (file("full", &release.full, full), file("off", &release.off, off));
                    format!("real {kind}|{}\t{}", song.0, bands(&full, &off, &scale(&release.voice, 0.0)))
                })
                .collect();
            rows.iter().for_each(|r| println!("ROW\tgate\t{label}\t{r}"));
        }
        let _ = std::fs::remove_dir_all(&place);
        return;
    }
    let (from, to): (u64, u64) = (args[3].parse().unwrap(), args[4].parse().unwrap());
    for seed in mine((from..=to).collect::<Vec<u64>>()) {
        let (inst, dry) = band_song(seed, 60.0);
        let kinds = ["lossless", "longer", "other eq", "loud", "louder", "glued", "pressed", "one mp3", "two 320k", "two 128k", "twins 320k", "twins 128k"];
        let work: Vec<(&str, usize)> = kinds.iter().flat_map(|k| (0..MIXES.len()).map(move |m| (*k, m))).collect();
        let rows: Vec<String> = work
            .par_iter()
            .map(|&(kind, m)| {
                let (mixed, original) = MIXES[m];
                let name = format!("gate-{seed}-{}-{}", kind.replace(' ', "-"), mixed.replace(' ', "-"));
                let (full, off, copy) = files(kind, &inst, &original(&dry), &name);
                format!("{kind}|{mixed}|{seed}\t{}", bands(&full, &off, &copy))
            })
            .collect();
        rows.iter().for_each(|r| println!("ROW\tgate\t{label}\t{r}"));
    }
}
