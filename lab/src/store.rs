//! Songs and results that were made before, kept on disk.
use std::fs;
use std::path::PathBuf;

use meek_core::dsp::Audio;

pub fn root() -> PathBuf {
    std::env::var_os("STORE").map_or_else(|| PathBuf::from("/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/store"), PathBuf::from)
}

fn save(path: &PathBuf, x: &Audio) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let raw: Vec<u8> = x.0.iter().flatten().flat_map(|v| v.to_le_bytes()).collect();
    let part = path.with_extension(format!("part{}", std::process::id()));
    fs::write(&part, raw).unwrap();
    fs::rename(part, path).unwrap();
}

fn load(path: &PathBuf) -> Option<Audio> {
    let raw = fs::read(path).ok()?;
    let all: Vec<f32> = raw.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
    let (l, r) = all.split_at(all.len() / 2);
    Some(Audio([l.to_vec(), r.to_vec()]))
}

/// The full song, the off-vocal and the voice as it is in the full song, made once.
pub fn song(key: &str, make: impl FnOnce() -> (Audio, Audio, Audio)) -> (Audio, Audio, Audio) {
    let at = |part: &str| root().join("songs").join(format!("{key}.{part}"));
    if let (Some(a), Some(b), Some(c)) = (load(&at("full")), load(&at("off")), load(&at("copy"))) {
        return (a, b, c);
    }
    let (a, b, c) = make();
    save(&at("full"), &a);
    save(&at("off"), &b);
    save(&at("copy"), &c);
    (a, b, c)
}

/// The part of a list that this machine works on: PART of PARTS.
pub fn mine<T>(all: Vec<T>) -> Vec<T> {
    let num = |name: &str, or: usize| std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(or);
    let (part, parts) = (num("PART", 0), num("PARTS", 1));
    all.into_iter().enumerate().filter(|(i, _)| i % parts == part).map(|(_, x)| x).collect()
}

/// Prints every row for the log, and keeps them in a file.
pub fn keep(table: &str, label: &str, rows: &[String]) {
    for row in rows {
        println!("ROW\t{table}\t{label}\t{row}");
    }
    let dir = root().join(table);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join(format!("{label}.tsv")), rows.join("\n") + "\n").unwrap();
}
