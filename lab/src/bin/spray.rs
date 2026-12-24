//! spray FOLDER: what a limiter puts in the treble. The loud mix of the middle voices, with its gain in steps of a
//! millisecond as in the test, and the same gain smoothed as a real limiter does. In dB under the music as a whole.
use std::path::Path;

use lab::real::{SONGS, load, releases};
use lab::versions;
use meek_core::dsp::{Audio, NB, T};
use meek_core::features::track;
use meek_core::stats::db;

fn main() {
    let folder = std::env::args().nth(1).unwrap();
    let folder = Path::new(&folder);
    let music = load(&folder.join("parade.mp3"));
    let song = SONGS.iter().find(|s| s.0 == "middle voices").unwrap();
    let [_, loud] = releases(song, &music, &folder.join("vocadito.zip"));
    let got = versions::new::separated(&loud.full, &loud.off).unwrap();
    let old = versions::old::separated(&loud.full, &loud.off).unwrap();
    let spans = got.reference.as_ref().unwrap().spans.clone();
    let n = got.vocal.len().min(loud.voice.len());
    let less = |x: &Audio| track(&Audio(std::array::from_fn(|c| (0..n).map(|s| x.0[c][s] - loud.voice.0[c][s]).collect())), false);
    let (now, before, voice) = (less(&got.vocal), less(&old.vocal), track(&loud.voice, false));
    let frames: Vec<usize> = spans.iter().flat_map(|s| s[0]..s[1].min(now.k.len())).collect();
    let sum = |f: &dyn Fn(usize) -> f64| db(frames.iter().map(|&t| f(t)).sum::<f64>());
    let whole = sum(&|t| got.it.bands[t].iter().map(|v| f64::from(*v)).sum());
    println!("   Hz    music  voice   left now   on master   (dB under all of the music)");
    for b in (0..NB).filter(|&b| T.centers[b] > 390.0) {
        let of = |x: &meek_core::features::Track| sum(&|t| f64::from(x.bands[t][b])) - whole;
        let was = sum(&|t| f64::from(before.bands[t][b])) - whole;
        println!("{:6.0} {:7.1} {:7.1} {:8.1} {:10.1}", T.centers[b], of(&got.it), of(&voice), of(&now), was);
    }
}
