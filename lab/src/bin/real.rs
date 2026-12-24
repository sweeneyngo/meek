//! real VERSION LABEL FOLDER [SONG]: 27 real singers over a real song, as four songs and four kinds of files. What meek
//! gets wrong or keeps back about the voice that is really in them, how far off each reading is, and what is left.
use std::path::Path;

use lab::common::scale;
use lab::real::{KINDS, SONGS, load, releases, save};
use lab::versions;
use meek_core::dsp::Audio;
use meek_core::features::track;
use meek_core::stats::{db, median};
use rayon::prelude::*;

macro_rules! row {
    ($v:ident, $full:expr, $off:expr, $voice:expr) => {{
        let got = versions::$v::separated($full, $off).unwrap();
        let (report, _) = got.report_on($voice).unwrap();
        let spans = got.reference.as_ref().unwrap().spans.clone();
        let n = got.vocal.len().min($voice.len());
        let rest = track(&Audio(std::array::from_fn(|c| (0..n).map(|s| got.vocal.0[c][s] - $voice.0[c][s]).collect())), false);
        let over = |a: usize, b: usize| {
            let sum = |k: &[f32]| k[a.min(k.len())..b.min(k.len())].iter().map(|v| f64::from(*v)).sum::<f64>();
            db(sum(&rest.k)) - db(sum(&got.it.k))
        };
        let rests = median(&spans.iter().filter(|s| s[2] + 70 < rest.k.len()).map(|s| over(s[2] + 10, s[2] + 70)).collect::<Vec<_>>());
        let sung = median(&spans.iter().map(|s| over(s[0], s[1])).collect::<Vec<_>>());
        let asks = versions::$v::asks(&report);
        let unknown = versions::$v::unknown(&report);
        format!(
            "{}\t{}\t{:.1}\t{}\t{}\t{} left_rests={rests:.1} left_sung={sung:.1}",
            asks.len(), unknown.len(), got.bleed, asks.join(", "), unknown.join(", "), versions::$v::values(&report).join(" ")
        )
    }};
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (version, label, folder) = (args[1].as_str(), args[2].as_str(), Path::new(&args[3]));
    let music = load(&folder.join("parade.mp3"));
    let place = std::env::temp_dir().join(format!("real-{}", std::process::id()));
    std::fs::create_dir_all(&place).unwrap();
    for song in SONGS.iter().filter(|s| args.get(4).is_none_or(|a| s.0.contains(a.as_str()))) {
        let releases = releases(song, &music, &folder.join("vocadito.zip"));
        let rows: Vec<String> = KINDS
            .par_iter()
            .map(|&(kind, loud, full, off)| {
                let release = &releases[usize::from(loud)];
                let file = |name: &str, sound: &Audio, (ending, how): lab::real::Format| {
                    let path = place.join(format!("{}-{kind}-{name}.{ending}", song.0).replace(' ', "_"));
                    save(&path, sound, how);
                    load(&path)
                };
                let (full, off) = (file("full", &release.full, full), file("off", &release.off, off));
                let voice = scale(&release.voice, 0.0);
                let said = match version {
                    "old" => row!(old, &full, &off, &voice),
                    "draft" => row!(draft, &full, &off, &voice),
                    "exp" => row!(exp, &full, &off, &voice),
                    "new" => row!(new, &full, &off, &voice),
                    other => panic!("{other}"),
                };
                format!("{}|{kind}\t{said}", song.0)
            })
            .collect();
        for row in rows {
            println!("ROW\treal\t{label}\t{row}");
        }
    }
    let _ = std::fs::remove_dir_all(&place);
}
