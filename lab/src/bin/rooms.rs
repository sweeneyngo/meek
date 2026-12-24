//! rooms VERSION LABEL FROM TO: recipes for songs whose reverb hides its fall, with a voice of yours that is wide by itself or not.
use lab::common::*;
use lab::kitchen;
use lab::songs::{band, breath_of, bright, squash};
use lab::store::{keep, mine};
use meek_core::compare::Kind;
use meek_core::dsp::{Audio, SR};
use rayon::prelude::*;

/// The same line sung twice, `by` dB apart from each other's middle: a copy 12.5 ms late, on the sides only.
fn doubled(x: &Audio, by: f64) -> Audio {
    let late = |ch: &Vec<f32>| -> Vec<f32> { [vec![0.0; SR / 80], ch[..ch.len() - SR / 80].to_vec()].concat() };
    let g = 10f64.powf(by / 20.0) as f32;
    let side = late(&x.0[0]);
    Audio([
        x.0[0].iter().zip(&side).map(|(m, s)| m + g * s).collect(),
        x.0[1].iter().zip(&side).map(|(m, s)| m - g * s).collect(),
    ])
}

/// `bright` with a reverb of 4 s.
fn hall(x: &Audio) -> Audio {
    let toned = eq(x, &[band(Kind::HighShelf, 5000.0, 5.0), band(Kind::Bell, 2500.0, -4.0)]);
    reverb(&squash(&toned, 15.0, 6.0), 4.0, -10.0, 4, -2.0)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (version, label) = (args[1].as_str(), args[2].as_str());
    let (from, to): (u64, u64) = (args[3].parse().unwrap(), args[4].parse().unwrap());
    type Voice = fn(&Audio) -> Audio;
    // The original's voice before its reverb, and yours, and the reverb.
    type Room = fn(&Audio) -> Audio;
    let kinds: [(&str, Voice, Voice, Room); 13] = [
        ("plain", |x| x.clone(), |x| x.clone(), bright),
        ("yours -3", |x| x.clone(), |x| doubled(x, -3.0), bright),
        ("yours -6", |x| x.clone(), |x| doubled(x, -6.0), bright),
        ("yours -9", |x| x.clone(), |x| doubled(x, -9.0), bright),
        ("yours -12", |x| x.clone(), |x| doubled(x, -12.0), bright),
        ("yours -18", |x| x.clone(), |x| doubled(x, -18.0), bright),
        ("both -12", |x| doubled(x, -12.0), |x| doubled(x, -12.0), bright),
        ("both -6", |x| doubled(x, -6.0), |x| doubled(x, -6.0), bright),
        ("theirs -12", |x| doubled(x, -12.0), |x| x.clone(), bright),
        ("yours has some", |x| x.clone(), |x| reverb(x, 0.8, -16.0, 7, -4.0), bright),
        ("hall, plain", |x| x.clone(), |x| x.clone(), hall),
        ("hall, yours -6", |x| x.clone(), |x| doubled(x, -6.0), hall),
        ("hall, yours -12", |x| x.clone(), |x| doubled(x, -12.0), hall),
    ];
    let work: Vec<(u64, usize)> = mine((from..=to).filter(|&s| s != 11).flat_map(|s| (0..kinds.len()).map(move |k| (s, k))).collect());
    let rows: Vec<String> = work
        .par_iter()
        .map(|&(seed, k)| {
            let (name, theirs, yours, room) = kinds[k];
            let (inst, tone, _) = synth_song(60.0, seed);
            let dry = mix(&tone, &breath_of(&tone, 11));
            let full = mix(&inst, &room(&theirs(&dry)));
            let mine = yours(&dry);
            let row = match version {
                "old" => kitchen::old::case(&full, &inst, &mine).and_then(|c| c.cook()),
                "draft" => kitchen::draft::case(&full, &inst, &mine).and_then(|c| c.cook()),
                "exp" => kitchen::exp::case(&full, &inst, &mine).and_then(|c| c.cook()),
                "new" => kitchen::new::case(&full, &inst, &mine).and_then(|c| c.cook()),
                other => panic!("{other}"),
            };
            format!("{name}|{seed}\t{}", row.unwrap_or_else(|e| format!("failed: {e}")))
        })
        .collect();
    keep("rooms", label, &rows);
}
