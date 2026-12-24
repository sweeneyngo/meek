use std::process::Command;

/// What `meek` prints when it isn't told what to do.
fn help(colors: &str) -> String {
    let out = Command::new(env!("CARGO_BIN_EXE_meek"))
        .env_remove("NO_COLOR")
        .env("CLICOLOR_FORCE", colors)
        .output()
        .expect("run meek");
    String::from_utf8(out.stderr).expect("plain text")
}

#[test]
fn meek_shows_its_star_and_name() {
    let logo = include_str!("logo.txt").replace("VERSION", env!("CARGO_PKG_VERSION"));
    let shown = help("0");
    assert!(shown.starts_with(&logo), "{shown}");
    assert!(logo.is_ascii() && logo.lines().all(|line| line.len() < 80));
}

#[test]
fn each_half_has_its_color_and_nothing_else_changes() {
    let colored = help("1");
    let line = "\u{1b}[38;5;202m''''::::::::::::::\u{1b}[0m\u{1b}[38;5;74m ######\u{1b}[0m\n";
    assert!(colored.contains(line), "{colored:?}");
    let mut pieces = colored.split("\u{1b}[");
    let mut plain = pieces.next().unwrap_or_default().to_string();
    plain.extend(pieces.filter_map(|piece| Some(piece.split_once('m')?.1)));
    assert_eq!(plain, help("0"));
}
