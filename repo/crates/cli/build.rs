use std::fs;
use std::path::{Path, PathBuf};

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            walk(&path, out);
        } else {
            out.push(path);
        }
    }
}

fn main() {
    let dist = Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default()).join("../../ui/dist");
    println!("cargo::rerun-if-changed={}", dist.display());
    let mut files = Vec::new();
    walk(&dist, &mut files);
    files.sort();
    let entries: String = files
        .iter()
        .filter_map(|f| {
            let rel = f.strip_prefix(&dist).ok()?.to_str()?.replace('\\', "/");
            Some(format!("({rel:?}, include_bytes!({:?})),\n", f.canonicalize().ok()?))
        })
        .collect();
    let out = Path::new(&std::env::var("OUT_DIR").unwrap_or_default()).join("assets.rs");
    if let Err(e) = fs::write(out, format!("pub static ASSETS: &[(&str, &[u8])] = &[\n{entries}];\n")) {
        panic!("can't write the UI asset table: {e}");
    }
}
