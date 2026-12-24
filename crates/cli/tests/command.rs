use std::process::Command;

/// What `meek` prints when it isn't told what to do: to a file or a pipe, or as if to a terminal with colors.
fn help(in_color: bool) -> String {
    let mut meek = Command::new(env!("CARGO_BIN_EXE_meek"));
    // Any value forces colors, "0" too.
    meek.env_remove("NO_COLOR").env_remove("CLICOLOR_FORCE");
    if in_color {
        meek.env("CLICOLOR_FORCE", "1");
    }
    String::from_utf8(meek.output().expect("run meek").stderr).expect("plain text")
}

#[test]
fn meek_shows_its_star_and_name() {
    let logo = include_str!("logo.txt").replace("VERSION", env!("CARGO_PKG_VERSION"));
    let shown = help(false);
    assert!(shown.starts_with(&logo), "{shown}");
    assert!(logo.is_ascii() && logo.lines().all(|line| line.len() < 80));
}

#[test]
fn each_half_has_its_color_and_nothing_else_changes() {
    let colored = help(true);
    let line = "\u{1b}[38;5;202m''''::::::::::::::\u{1b}[0m\u{1b}[38;5;74m ######\u{1b}[0m\n";
    assert!(colored.contains(line), "{colored:?}");
    let mut pieces = colored.split("\u{1b}[");
    let mut plain = pieces.next().unwrap_or_default().to_string();
    plain.extend(pieces.filter_map(|piece| Some(piece.split_once('m')?.1)));
    assert_eq!(plain, help(false));
}
