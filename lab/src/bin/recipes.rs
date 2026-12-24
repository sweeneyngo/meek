//! recipes VERSION LABEL FROM TO: the six recipes that the tests hold, with other songs.
use lab::common::*;
use lab::kitchen;
use lab::songs::{band, breath_of, bright, darkening, echoing, release, ride};
use lab::store::{keep, mine};
use meek_core::compare::Kind;
use meek_core::dsp::Audio;
use rayon::prelude::*;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (version, label) = (args[1].as_str(), args[2].as_str());
    let (from, to): (u64, u64) = (args[3].parse().unwrap(), args[4].parse().unwrap());
    let names = ["dull", "ending on darker words", "uneven", "quiet and unfinished", "a reverb the backing hides", "against a delay"];
    let work: Vec<(u64, usize)> = mine((from..=to).filter(|&s| s != 11).flat_map(|s| (0..names.len()).map(move |k| (s, k))).collect());
    let rows: Vec<String> = work
        .par_iter()
        .map(|&(seed, k)| {
            let (inst, tone, phrases) = synth_song(60.0, seed);
            let dry = mix(&tone, &breath_of(&tone, 11));
            let ends_dark = |x: &Audio| darkening(x, &phrases);
            let (theirs, yours) = match k {
                0 => (release(&dry), eq(&dry, &[band(Kind::HighShelf, 3000.0, -8.0), band(Kind::Bell, 1200.0, 5.0)])),
                1 => (release(&ends_dark(&dry)), ends_dark(&dry)),
                2 => (release(&dry), ride(&dry, &[[0.0, 20.0, -3.0], [30.0, 34.0, 4.0]])),
                3 => (release(&dry), scale(&ride(&dry, &[[10.0, 20.0, -100.0]]), -34.0)),
                4 => (bright(&dry), dry.clone()),
                _ => (echoing(&dry), dry.clone()),
            };
            let full = mix(&inst, &theirs);
            let row = match version {
                "old" => kitchen::old::case(&full, &inst, &yours).and_then(|c| c.cook()),
                "draft" => kitchen::draft::case(&full, &inst, &yours).and_then(|c| c.cook()),
                "exp" => kitchen::exp::case(&full, &inst, &yours).and_then(|c| c.cook()),
                "new" => kitchen::new::case(&full, &inst, &yours).and_then(|c| c.cook()),
                other => panic!("{other}"),
            };
            format!("{}|{seed}\t{}", names[k], row.unwrap_or_else(|e| format!("failed: {e}")))
        })
        .collect();
    keep("recipes", label, &rows);
}
