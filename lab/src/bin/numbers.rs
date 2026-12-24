//! numbers: how far the voice is off, and how much of the music is left in the rests, for a loop and a whole song in
//! eleven kinds of files. Every version of core takes the music out of the same files.
use lab::common::*;
use lab::store::mine;
use lab::versions;
use lab::{error_db, rests_db};
use meek_core::align::separate;
use meek_core::compare::{Band, Kind};
use meek_core::dsp::{Audio, SR, shift};
use meek_core::features::track;
use meek_core::stats::db;
use rayon::prelude::*;

fn power(a: &Audio) -> f64 {
    a.0.iter().flatten().map(|&v| f64::from(v) * f64::from(v)).sum::<f64>() / (2 * a.len()) as f64
}

/// 48 kHz all through, so nothing but the codec is between the song and what comes back.
fn codec(x: &Audio, rate: &str, name: &str) -> Audio {
    let dir = std::env::temp_dir().join(format!("meek-numbers-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("temp dir");
    let [raw, mp3, back] = ["raw", "mp3", "out"].map(|end| dir.join(format!("{name}.{end}")));
    let bytes: Vec<u8> = (0..x.len()).flat_map(|s| [x.0[0][s], x.0[1][s]]).flat_map(f32::to_le_bytes).collect();
    std::fs::write(&raw, bytes).expect("raw");
    let run = |args: &mut std::process::Command| assert!(args.status().expect("ffmpeg").success());
    let ffmpeg = || std::process::Command::new("ffmpeg");
    run(ffmpeg().args(["-v", "error", "-y", "-f", "f32le", "-ar", "48000", "-ac", "2", "-i"]).arg(&raw).args(["-c:a", "libmp3lame", "-b:a", rate]).arg(&mp3));
    run(ffmpeg().args(["-v", "error", "-y", "-i"]).arg(&mp3).args(["-f", "f32le", "-ar", "48000", "-ac", "2"]).arg(&back));
    let got: Vec<f32> = std::fs::read(&back).expect("decoded").chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    Audio(std::array::from_fn(|c| got.iter().skip(c).step_by(2).copied().collect()))
}

/// The gain `after` has over `before`, in blocks of a millisecond.
fn gains(before: &Audio, after: &Audio) -> Vec<f32> {
    (0..before.len())
        .step_by(SR / 1000)
        .map(|a| {
            let at = (a..(a + SR / 1000).min(before.len()))
                .max_by(|&i, &j| before.0[0][i].abs().total_cmp(&before.0[0][j].abs()))
                .unwrap_or(a);
            if before.0[0][at] == 0.0 { 1.0 } else { after.0[0][at] / before.0[0][at] }
        })
        .collect()
}

fn times(x: &Audio, gain: &[f32]) -> Audio {
    Audio(x.0.clone().map(|ch| ch.iter().enumerate().map(|(s, v)| v * gain[s / (SR / 1000)]).collect()))
}

type Case = (String, Audio, Audio, Audio);

fn cases(song: &str, inst: &Audio, voice: &Audio, no_rests: &Audio, moves: bool) -> Vec<Case> {
    let mut out: Vec<Case> = Vec::new();
    let mut one = |name: &str, full: Audio, inst: &Audio, truth: Audio| out.push((format!("{song}: {name}"), full, Audio(inst.0.clone()), truth));
    let same = |x: &Audio| Audio(x.0.clone());
    let full = mix(inst, voice);
    let level = db(power(&full));
    one("lossless", same(&full), inst, same(voice));
    let eqd = eq(inst, &[Band { kind: Kind::Bell, freq: 1000.0, gain: 1.5, bw: 2.0 }, Band { kind: Kind::HighShelf, freq: 5000.0, gain: 3.0, bw: 1.0 }]);
    one("other EQ", mix(&eqd, voice), inst, same(voice));
    if moves {
        one("shifted", shift(&full, 1234, full.len() + 1234).expect("shift"), inst, same(voice));
    }
    let limited = compress(&full, level + 2.0, 4.0);
    let g = gains(&full, &limited);
    one("gain ride", limited, inst, times(voice, &g));
    let hot = scale(&full, 8.0);
    let loud = compress(&hot, level + 8.0, 20.0);
    let g = gains(&hot, &loud);
    one("mastered loud", loud, inst, times(&scale(voice, 8.0), &g));
    one("mp3 320k", codec(&full, "320k", &format!("{song}-full")), inst, same(voice));
    one("two mp3 128k", codec(&full, "128k", &format!("{song}-full")), &codec(inst, "128k", &format!("{song}-inst")), same(voice));
    one("hardly any rests", mix(inst, no_rests), inst, same(no_rests));
    let quiet = scale(voice, -24.0);
    one("very quiet voice", mix(inst, &quiet), inst, quiet);
    let wet = reverb(voice, 4.0, -6.0, 1, 0.0);
    one("long reverb", mix(inst, &wet), inst, wet);
    out
}

macro_rules! said {
    ($v:ident, $full:expr, $inst:expr, $truth:expr) => {
        match versions::$v::separated($full, $inst) {
            Ok(got) => format!("{:.1}\t{:.1}\t{:.1}", error_db(&got.vocal, $truth), rests_db(&got.vocal, $inst, $truth), got.bleed),
            Err(e) => format!("failed: {e}"),
        }
    };
}

fn main() {
    let (inst, voice) = looped(32);
    let round = Audio(voice.0.clone().map(|ch| (0..ch.len()).map(|s| ch[s % (2 * SR)]).collect()));
    let mut all = cases("loop", &inst, &voice, &round, false);
    let s = &*SONG;
    let (a, b) = s.phrases[2];
    let (a, b) = ((a * SR as f64) as usize + 4800, (b * SR as f64) as usize - 4800);
    let held = Audio(s.vocal.0.clone().map(|ch| (0..ch.len()).map(|i| ch[a + i % (b - a)]).collect()));
    all.extend(cases("song", &s.inst, &s.vocal, &held, true));
    let _ = (separate, track);
    let rows: Vec<String> = mine(all)
        .into_par_iter()
        .flat_map(|(name, full, inst, truth)| {
            [("old", said!(old, &full, &inst, &truth)), ("draft", said!(draft, &full, &inst, &truth)), ("new", said!(new, &full, &inst, &truth))]
                .map(|(v, row)| format!("ROW\tnumbers\t{v}\t{name}\t{row}"))
        })
        .collect();
    for row in rows {
        println!("{row}");
    }
}
