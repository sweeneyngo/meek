//! treble FOLDER [SONG]: what the leftover of the loud mix is while someone sings, band by band. How much of it is a level
//! that the band has for itself, and how much is sound that the off-vocal doesn't have. In dB under the music of the band.
use std::path::Path;

use lab::common::scale;
use lab::real::{SONGS, load, releases};
use lab::versions;
use meek_core::align::align_to;
use meek_core::dsp::{Audio, C32, Framer, NB, T};
use meek_core::features::track;
use meek_core::stats::{db, median};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let folder = Path::new(&args[1]);
    let music = load(&folder.join("parade.mp3"));
    let song = SONGS.iter().find(|s| s.0.contains(args.get(2).map_or("middle", |s| s.as_str()))).unwrap();
    let [_, loud] = releases(song, &music, &folder.join("vocadito.zip"));
    let full = align_to(&loud.off, &track(&loud.off, false).k, &loud.full, true).unwrap().audio;
    let now = versions::new::separated(&loud.full, &loud.off).unwrap();
    let old = versions::old::separated(&loud.full, &loud.off).unwrap();
    let spans = now.reference.as_ref().unwrap().spans.clone();
    let n = [now.vocal.len(), loud.voice.len(), full.len(), loud.off.len()].into_iter().min().unwrap();
    let less = |a: &Audio, b: &Audio| Audio(std::array::from_fn(|c| (0..n).map(|s| a.0[c][s] - b.0[c][s]).collect()));
    let real = less(&full, &loud.voice);
    let (taken, taken_old) = (less(&full, &now.vocal), less(&full, &old.vocal));
    let off = scale(&Audio(loud.off.0.clone().map(|ch| ch[..n].to_vec())), 0.0);
    let mut f = [&off, &real, &taken, &taken_old].map(|x| Framer::new(x));
    // Per band: the music, the level's part and the rest of what is left, now and on master, and the levels as they are.
    let mut sums = vec![[0f64; 8]; NB];
    let mut levels: Vec<Vec<[f64; 4]>> = vec![Vec::new(); NB];
    for t in spans.iter().flat_map(|s| s[0]..s[1]).filter(|t| t * 480 + 2048 < n) {
        let [a, b, c, d] = &mut f;
        let (o, r, now, was) = (a.at(t), b.at(t), c.at(t), d.at(t));
        for b in 0..NB {
            let bins: Vec<(usize, usize)> = (0..2).flat_map(|c| (0..T.band_of_bin.len()).filter(|&k| T.band_of_bin[k] == Some(b)).map(move |k| (c, k))).collect();
            let dot = |x: &[Vec<C32>; 2], y: &[Vec<C32>; 2]| bins.iter().map(|&(c, k)| f64::from((x[c][k] * y[c][k].conj()).re)).sum::<f64>();
            let own = dot(o, o).max(1e-20);
            let (level, taken, before) = (dot(r, o) / own, dot(now, o) / own, dot(was, o) / own);
            let gap = |x: &[Vec<C32>; 2]| bins.iter().map(|&(c, k)| f64::from((r[c][k] - x[c][k]).norm_sqr())).sum::<f64>();
            let (left, left_old) = (gap(now), gap(was));
            sums[b][0] += own;
            sums[b][1] += (level - taken).powi(2) * own;
            sums[b][2] += left;
            sums[b][3] += (level - before).powi(2) * own;
            sums[b][4] += left_old;
            sums[b][5] += dot(r, r) - level * level * own;
            levels[b].push([own, level, taken, before]);
        }
    }
    println!("   Hz | left now, of it the band's own level | left on master, of it level | not in the off-vocal at all | level in the band by loudness of the frame: really, taken now, on master");
    for b in (0..NB).filter(|&b| T.centers[b] > 390.0) {
        let s = &sums[b];
        let under = |x: f64| db(x) - db(s[0]);
        levels[b].sort_by(|x, y| y[0].total_cmp(&x[0]));
        let part = |from: usize, to: usize, i: usize| median(&levels[b][levels[b].len() * from / 100..levels[b].len() * to / 100].iter().map(|l| l[i]).collect::<Vec<_>>());
        let say = |from, to| format!("{:.3} {:.3} {:.3}", part(from, to, 1), part(from, to, 2), part(from, to, 3));
        println!("{:6.0} | {:6.1} {:6.1} | {:6.1} {:6.1} | {:6.1} | loudest 5 %: {} | next 20 %: {} | rest: {}", T.centers[b], under(s[2]), under(s[1]), under(s[4]), under(s[3]), under(s[5]), say(0, 5), say(5, 25), say(25, 100));
    }
}
