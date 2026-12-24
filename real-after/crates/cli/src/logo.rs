//! meek's star and name in plain characters, for the terminal.

use clap::builder::styling::{Ansi256Color, Style};

/// Your half of the star, on 40 dots and on 16. The original's is the same half, turned around.
const STAR: &str = include_str!("../../../docs/logo/star.txt");
const NAME: &str = include_str!("../../../docs/logo/word.txt");
const ABOUT: [&str; 5] = [
    "",
    concat!("meek ", env!("CARGO_PKG_VERSION")),
    "Measure how a vocal sits on an",
    "instrumental, against the original",
    "release.",
];

pub const YOU: Style = Ansi256Color(202).on_default();
pub const ORIGINAL: Style = Ansi256Color(74).on_default();

/// A character stands for two dots, one above the other: none, the upper, the lower, both.
type Marks = [char; 4];
/// So that the halves can be told apart without colors too.
const LIGHT: Marks = [' ', '\'', '.', ':'];
const HEAVY: Marks = [' ', '"', ',', '#'];

type Dots = Vec<Vec<bool>>;

fn dots(drawing: &str) -> Dots {
    drawing.lines().map(|row| row.chars().map(|dot| dot == '#').collect()).collect()
}

fn turned(dots: &[Vec<bool>]) -> Dots {
    dots.iter().rev().map(|row| row.iter().rev().copied().collect()).collect()
}

fn typed(dots: &[Vec<bool>], marks: Marks) -> Vec<String> {
    let mark = |upper: bool, lower: bool| marks[usize::from(upper) + 2 * usize::from(lower)];
    dots.chunks(2)
        .map(|two| {
            two[0]
                .iter()
                .enumerate()
                .map(|(x, &upper)| mark(upper, two.get(1).is_some_and(|row| row[x])))
                .collect()
        })
        .collect()
}

/// The star with the name beside it, 79 columns wide.
pub fn banner() -> String {
    let yours = dots(STAR.split("\n\n").next().unwrap_or_default());
    let halves = typed(&yours, LIGHT).into_iter().zip(typed(&turned(&yours), HEAVY));
    // The name starts three lines down, in the middle of the star.
    let mut beside = vec![String::new(); 3];
    beside.extend(typed(&dots(NAME), HEAVY));
    beside.extend(ABOUT.map(String::from));
    beside.resize(yours.len(), String::new());
    halves
        .filter(|(you, original)| !(you.trim().is_empty() && original.trim().is_empty()))
        .zip(beside)
        .map(|((you, original), words)| {
            // In every line, all of yours is left of the cut. The first column is empty.
            let cut = you.trim_end().len().max(1);
            let (you, original, words) = (&you[1..cut], original[cut..].trim_end(), words.trim_end());
            let gap = if words.is_empty() { 0 } else { 42 - you.len() - original.len() };
            format!("{YOU}{you}{YOU:#}{ORIGINAL}{original}{ORIGINAL:#}{:gap$}{words}", "")
        })
        .collect::<Vec<_>>()
        .join("\n")
}
