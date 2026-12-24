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

const LOGO: &str = include_str!("logo.txt");

#[test]
fn meek_shows_its_star_and_name() {
    // So that the star and the name can be copied into logo.txt from what a failure prints.
    let shown = help(false).replace(env!("CARGO_PKG_VERSION"), "VERSION");
    assert!(shown.starts_with(LOGO), "{shown}");
    assert!(LOGO.is_ascii() && LOGO.lines().all(|line| line.len() < 80));
}

#[test]
fn each_half_has_its_color_and_nothing_else_changes() {
    let star = LOGO.split("\n\n").next().unwrap_or_default();
    // The name stands to the right of the star's 40 columns.
    let half = |marks: &str| -> String {
        star.lines()
            .flat_map(|line| line.chars().take(40))
            .filter(|mark| marks.contains(*mark))
            .collect()
    };
    let colored = help(true);
    let mut pieces = colored.split("\u{1b}[");
    let mut plain = pieces.next().unwrap_or_default().to_string();
    let (mut you, mut original) = (String::new(), String::new());
    for (color, text) in pieces.filter_map(|piece| piece.split_once('m')) {
        plain.push_str(text);
        match color {
            "38;5;202" => you.push_str(text),
            "38;5;74" => original.push_str(text),
            _ => {}
        }
    }
    assert_eq!(plain, help(false));
    assert_eq!([you, original].map(|text| text.replace(' ', "")), [half("'.:"), half("\",#")]);
}
