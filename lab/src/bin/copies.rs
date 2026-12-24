//! copies VERSION LABEL FROM TO: what meek says about a perfect copy of the original's voice, for seven kinds of files and
//! five mixes of every song from FROM to TO. Every mistake is meek's own: nothing is wrong with a perfect copy.
use lab::songs::{MIXES, band_song, files, later};
use lab::store::{keep, mine, song};
use lab::{kitchen, versions};
use rayon::prelude::*;

pub const KINDS: [&str; 9] = ["lossless", "other eq", "loud", "louder", "glued", "pressed", "one mp3", "two 320k", "two 128k"];

macro_rules! row {
    ($v:ident, $full:expr, $off:expr, $copy:expr) => {{
        let said = versions::$v::separated(&$full, &$off).and_then(|got| {
            let (report, _) = got.report_on(&$copy)?;
            Ok((versions::$v::asks(&report), versions::$v::unknown(&report), got.bleed, versions::$v::values(&report)))
        });
        match said {
            Ok((asks, unknown, bleed, values)) => format!("{}\t{}\t{bleed:.1}\t{}\t{}\t{}", asks.len(), unknown.len(), asks.join(", "), unknown.join(", "), values.join(" ")),
            Err(e) => format!("failed: {e}"),
        }
    }};
}

macro_rules! cook {
    ($v:ident, $full:expr, $off:expr, $take:expr) => {
        kitchen::$v::case(&$full, &$off, &$take).and_then(|c| c.cook()).unwrap_or_else(|e| format!("failed: {e}"))
    };
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (version, label) = (args[1].as_str(), args[2].as_str());
    let (from, to): (u64, u64) = (args[3].parse().unwrap(), args[4].parse().unwrap());
    let cooks = args.get(5).is_some_and(|a| a == "cook");
    for seed in mine((from..=to).collect::<Vec<u64>>()) {
        let (inst, dry) = band_song(seed, 60.0);
        let work: Vec<(&str, usize)> = KINDS.iter().flat_map(|k| (0..MIXES.len()).map(move |m| (*k, m))).collect();
        let rows: Vec<String> = work
            .par_iter()
            .filter(|(kind, _)| !cooks || ["lossless", "loud", "one mp3"].contains(kind))
            .filter(|(kind, _)| std::env::var("KIND").is_ok_and(|k| k == *kind) || (std::env::var("KIND").is_err() && !["pressed", "glued"].contains(kind)))
            .map(|&(kind, m)| {
                let (mixed, original) = MIXES[m];
                let name = format!("{seed}-{}-{}", kind.replace(' ', "-"), mixed.replace(' ', "-"));
                let (full, off, copy) = song(&format!("copies/{name}"), || files(kind, &inst, &original(&dry), &name));
                let said = if cooks {
                    let take = if kind == "lossless" { dry.clone() } else { later(&dry) };
                    match version {
                        "old" => cook!(old, full, off, take),
                        "draft" => cook!(draft, full, off, take),
                        "exp" => cook!(exp, full, off, take),
                        "new" => cook!(new, full, off, take),
                        other => panic!("{other}"),
                    }
                } else {
                    match version {
                        "old" => row!(old, full, off, copy),
                        "draft" => row!(draft, full, off, copy),
                        "exp" => row!(exp, full, off, copy),
                        "new" => row!(new, full, off, copy),
                        other => panic!("{other}"),
                    }
                };
                format!("{kind}|{mixed}|{seed}\t{said}")
            })
            .collect();
        for row in &rows {
            println!("ROW\t{}\t{label}\t{row}", if cooks { "cook" } else { "copies" });
        }
        let _ = keep;
    }
}
