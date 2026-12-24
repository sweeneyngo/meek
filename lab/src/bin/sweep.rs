//! sweep VERSION LABEL SET...: how much of the music one version of core leaves in the voice of every song in a set.
//! Writes store/left/SET/LABEL.tsv: song, music left all through, music left where nobody sings, error under the voice.
use lab::common::*;
use lab::songs::{disc, band_song_with, files};
use lab::store::{keep, mine, song};
use lab::versions::*;
use lab::wild::{Wild, in_parts, make, wild};
use lab::{bands_db, error_db, left_db, rests_db, ridden};
use meek_core::dsp::{Audio, SR};
use rayon::prelude::*;

fn gate(x: &Audio, share: f64, period: f64) -> Audio {
    let sings = period * (1.0 - share);
    ridden(x, |s| {
        let t = (s as f64 / SR as f64) % period;
        if share <= 0.0 {
            return 1.0;
        }
        (t / 0.02).min(1.0).min(((sings - t) / 0.02).max(0.0)).min(1.0)
    })
}

fn made(set: &str, name: &str) -> (Audio, Audio) {
    let part: Vec<&str> = name.split('_').collect();
    let num = |i: usize| part[i].parse::<f64>().unwrap();
    match part[0] {
        // wild_SEED[_RESTS in percent]
        "wild" => {
            let seconds = if set.contains("long") { 120.0 } else { 40.0 };
            make(&wild(num(1) as u64, part.get(2).map(|p| p.parse::<f64>().unwrap() / 100.0)), seconds)
        }
        // The same in parts, without a loop: parts_SEED[_RESTS]
        "parts" => {
            let w = wild(num(1) as u64, part.get(2).map(|p| p.parse::<f64>().unwrap() / 100.0));
            in_parts(&Wild { looped: false, ..w }, 48.0)
        }
        // The off-vocal is longer than the song at both ends, with music there or with next to nothing: ends_SEED_RESTS
        "ends" => make(&wild(num(1) as u64, Some(num(2) / 100.0)), 36.0),
        // Only a piece of a song: clip_SEED_SECONDS
        "clip" => {
            let (inst, voice) = make(&wild(num(1) as u64, None), 30.0);
            let cut = |x: &Audio| Audio(x.0.clone().map(|ch| ch[8 * SR..(8 + num(2) as usize) * SR].to_vec()));
            (cut(&inst), cut(&voice))
        }
        // Silence in front and behind, as on a disc: hush_SEED_RESTS
        "hush" | "dust" => {
            let (inst, voice) = make(&wild(num(1) as u64, Some(num(2) / 100.0)), 30.0);
            let around = |x: &Audio| Audio(x.0.clone().map(|ch| [vec![0.0; 4 * SR], ch, vec![0.0; 6 * SR]].concat()));
            (around(&inst), around(&voice))
        }
        "loop" => {
            let (inst, voice) = looped(32);
            let all = Audio(voice.0.map(|ch| (0..32 * SR).map(|s| ch[s % (2 * SR)]).collect()));
            (inst, gate(&all, num(1) / 100.0, 4.0))
        }
        "noise" => {
            let inst = shaped_noise(&mut Rng::new(1), 40.0, 0.3, 0.1);
            let voice = shaped_noise(&mut Rng::new(2), 40.0, 0.3, 0.06);
            (inst, gate(&voice, num(1) / 100.0, 4.0))
        }
        "band" => {
            let share = num(2) / 100.0;
            let gap = 3.0 * share / (1.0 - share);
            band_song_with(num(1) as u64, 40.0, (2.0, 4.0), (0.8 * gap, 1.2 * gap), 0.0)
        }
        _ => panic!("{name}"),
    }
}

fn names(set: &str) -> Vec<String> {
    // SET is KIND-SONGS, like lossless-wild or two320-short
    let songs = set.split_once('-').unwrap().1;
    match songs {
        "wild" => (1..=120).map(|s| format!("wild_{s}")).collect(),
        "wild2" => (201..=400).map(|s| format!("wild_{s}")).collect(),
        "parts" => (1..=60).map(|s| format!("parts_{s}")).collect(),
        "parts0" => (1..=60).map(|s| format!("parts_{s}_0")).collect(),
        "long" => (1..=24).map(|s| format!("wild_{s}")).collect(),
        "few" => (1..=40).map(|s| format!("wild_{s}")).collect(),
        "short" => [0, 3, 6, 10, 15].iter().flat_map(|r| (501..=524).map(move |s| format!("wild_{s}_{r}"))).collect(),
        "clips" => [2, 4, 7, 12].iter().flat_map(|r| (601..=630).map(move |s| format!("clip_{s}_{r}"))).collect(),
        "ends" | "dust" => [0, 3, 6, 10, 15].iter().flat_map(|r| (501..=524).map(move |s| format!("{}_{s}_{r}", set.split_once('-').unwrap().1))).collect(),
        "hush" => [0, 3, 6, 10, 15].iter().flat_map(|r| (501..=524).map(move |s| format!("hush_{s}_{r}"))).collect(),
        "steps" => {
            let shares = [0, 3, 5, 10, 15, 20, 25, 30, 40];
            let one = shares.iter().flat_map(|r| [format!("loop_{r}"), format!("noise_{r}")]);
            one.chain(shares.iter().flat_map(|r| (1..=3).map(move |s| format!("band_{s}_{r}")))).collect()
        }
        _ => panic!("{set}"),
    }
}

/// Where the song plays while the off-vocal is longer.
fn inside(name: &str, len: usize) -> std::ops::Range<usize> {
    if name.starts_with("dust") { 4 * SR - SR / 10..len - 6 * SR + SR / 10 } else { 3 * SR..len - 5 * SR }
}

/// Nothing at all outside of this part, as where meek lines a shorter file up.
fn only(x: &Audio, part: std::ops::Range<usize>) -> Audio {
    Audio(x.0.clone().map(|ch| ch.into_iter().enumerate().map(|(s, v)| if part.contains(&s) { v } else { 0.0 }).collect()))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (version, label) = (args[1].as_str(), args[2].as_str());
    for set in &args[3..] {
        let kind = match set.split_once('-').unwrap().0 {
            "lossless" => "lossless",
            "eq" => "other eq",
            "loud" => "loud",
            "louder" => "louder",
            "pressed" => "pressed",
            "glued" => "glued",
            "mp3" => "one mp3",
            "two320" => "two 320k",
            "two128" => "two 128k",
            other => panic!("{other}"),
        };
        let rows: Vec<String> = mine(names(set))
            .into_par_iter()
            .map(|name| {
                let (full, off, copy) = song(&format!("{}/{name}", set.replace("wild2", "wild").replace("few", "wild")), || {
                    let (inst, voice) = made(set, &name);
                    if name.starts_with("ends") {
                        return (only(&mix(&inst, &voice), inside(&name, inst.len())), inst, voice);
                    }
                    if name.starts_with("dust") {
                        return (only(&disc(&mix(&inst, &voice), 1), inside(&name, inst.len())), disc(&inst, 2), voice);
                    }
                    if name.starts_with("hush") {
                        // Each file is rounded to 16 bits with a noise of its own.
                        return (disc(&mix(&inst, &voice), 1), disc(&inst, 2), voice);
                    }
                    if kind == "lossless" {
                        return (mix(&inst, &voice), inst, voice);
                    }
                    let (full, off, copy) = files(kind, &inst, &voice, &format!("{set}-{name}"));
                    // Line them up by hand: the full song has 0.25 s in front of it.
                    let cut = full.len().saturating_sub(off.len());
                    let n = off.len().min(copy.len()).min(full.len() - cut);
                    let trim = |x: &Audio, at: usize| Audio(x.0.clone().map(|ch| ch[at..at + n].to_vec()));
                    (trim(&full, cut), trim(&off, 0), trim(&copy, 0))
                });
                let got = match version {
                    "old" => old::subtract(&full, &off),
                    "draft" => draft::subtract(&full, &off),
                    "exp" => exp::subtract(&full, &off),
                    "new" => new::subtract(&full, &off),
                    other => panic!("{other}"),
                };
                let at = inside(&name, off.len());
                let cut = |x: &Audio| if name.starts_with("ends") || name.starts_with("dust") { Audio(x.0.clone().map(|ch| ch[at.start + SR / 2..at.end - SR / 2].to_vec())) } else { x.clone() };
                let (got, copy, off) = (cut(&got), cut(&copy), cut(&off));
                let (mean, worst) = bands_db(&got, &copy, &off);
                format!(
                    "{name}\t{:.3}\t{:.3}\t{:.3}\t{mean:.3}\t{worst:.3}",
                    left_db(&got, &copy, &off),
                    rests_db(&got, &off, &copy),
                    error_db(&got, &copy)
                )
            })
            .collect();
        keep(&format!("left/{set}"), label, &rows);
    }
}
