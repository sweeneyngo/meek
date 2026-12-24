//! masters DIR: the song in DIR (off.wav and voice.wav as raw floats) as six masters. How much of the music the quietest
//! seconds and the rests have, and how far off the guess for the rests is. In dB.
use lab::common::{mix, scale};
use lab::songs::limit;
use lab::versions;
use meek_core::dsp::{Audio, SR};
use meek_core::features::track;
use meek_core::space::gaps;
use meek_core::stats::db;

fn read(path: &str) -> Audio {
    let bytes = std::fs::read(path).unwrap();
    let all: Vec<f32> = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    Audio(std::array::from_fn(|c| all.iter().skip(c).step_by(2).copied().collect()))
}

macro_rules! say {
    ($v:ident, $full:expr, $off:expr, $voice:expr, $left:expr) => {{
        let got = versions::$v::separated($full, $off).unwrap();
        let spans = got.reference.as_ref().unwrap().spans.clone();
        let n = got.vocal.len().min($voice.len());
        let cut = |x: &Audio| Audio(x.0.clone().map(|ch| ch[..n].to_vec()));
        let wrong = track(&mix(&cut(&got.vocal), &scale(&Audio($voice.0.clone().map(|ch| ch[..n].iter().map(|v| -v).collect())), 0.0)), false);
        let least = 10f64.powf(got.bleed / 10.0);
        let (mut truth, mut guess, mut music) = (0.0, 0.0, 0.0);
        for (_, end, _) in gaps(&spans, wrong.k.len()) {
            let (mut two, mut here) = ([0.0; 2], 0.0);
            for t in end + SR / 4800..(end + 7 * SR / 4800).min(wrong.k.len()) {
                truth += f64::from(wrong.k[t]);
                here += f64::from(got.it.k[t]);
                let left: [f32; 2] = $left(&got.track, t);
                for (sum, x) in two.iter_mut().zip(left) {
                    *sum += f64::from(got.it.k[t]) * f64::from(x);
                }
            }
            music += here;
            guess += two[0].min(two[1]).max(least * here);
        }
        format!("{:7.1} {:7.1} {:+7.1}", got.bleed, db(truth) - db(music), db(guess) - db(truth))
    }};
}

fn main() {
    let dir = std::env::args().nth(1).unwrap();
    let (inst, voice) = (read(&format!("{dir}/off.raw")), read(&format!("{dir}/voice.raw")));
    println!("hotter by |  draft: quietest, rests, guess off |  new: quietest, rests, guess off");
    for by in [0.0, 1.0, 2.0, 4.0, 6.0, 8.0] {
        let plain = scale(&mix(&inst, &voice), by);
        let (full, off) = (limit(&plain, 50.0), limit(&scale(&inst, by), 50.0));
        let step = SR / 1000;
        let gain = |j: usize| {
            let s = (j * step..((j + 1) * step).min(plain.len())).max_by(|&a, &b| plain.0[0][a].abs().total_cmp(&plain.0[0][b].abs())).unwrap();
            if plain.0[0][s] == 0.0 { 1.0 } else { full.0[0][s] / plain.0[0][s] }
        };
        let gains: Vec<f32> = (0..plain.len().div_ceil(step)).map(gain).collect();
        let sung = Audio(scale(&voice, by).0.map(|ch| ch.iter().enumerate().map(|(s, v)| v * gains[s / step]).collect()));
        println!("{by:9.1} | {} | {}", say!(draft, &full, &off, sung, |v: &meek_draft::features::Track, t: usize| [v.left[t]; 2]), say!(new, &full, &off, sung, |v: &meek_core::features::Track, t: usize| [v.left[0][t], v.left[1][t]]));
    }
}
