use std::path::PathBuf;

#[derive(clap::Args)]
pub struct Options {
    #[command(flatten)]
    pub(super) session: Session,
    /// Leave both faders at unity, omit automation and warn about full-scale peaks
    #[arg(long)]
    neutral: bool,
    /// Level and headroom only, without EQ, compression, room or echo
    #[arg(long, conflicts_with_all = ["neutral", "foundation", "responsive", "tone", "space", "bpm"])]
    light: bool,
    /// Basic stock vocal effects, also included with --responsive, --tone or --space
    #[arg(long, conflicts_with = "neutral")]
    foundation: bool,
    /// Foundation with adaptive EQ depth, compression and de-essing ratios
    #[arg(long, conflicts_with = "neutral")]
    responsive: bool,
    /// Foundation plus a tone EQ when the voice needs it
    #[arg(long, conflicts_with = "neutral")]
    tone: bool,
    /// Foundation plus wet-only room and echo returns when supported
    #[arg(long, conflicts_with = "neutral")]
    space: bool,
    /// Reproduce the original fixed sends instead of estimating levels
    #[arg(long, requires = "space")]
    fixed_space: bool,
    /// Eighth-note delay tempo, otherwise use a short 120 ms reflection
    #[arg(long, conflicts_with = "neutral", value_parser=clap::value_parser!(u16).range(40..=240))]
    bpm: Option<u16>,
}

#[derive(clap::Args)]
pub(super) struct Session {
    /// Dry voice, WAV or FLAC. Keep leading rests.
    #[arg(long)]
    pub(super) vocal: PathBuf,
    /// Backing exported from the same time zero
    #[arg(long)]
    pub(super) inst: PathBuf,
    /// New directory under an existing parent
    #[arg(long, required_unless_present = "inspect", conflicts_with = "inspect")]
    pub(super) out: Option<PathBuf>,
    /// Show planned decisions without writing a session or opening REAPER
    #[arg(long)]
    pub(super) inspect: bool,
    /// Have each Open script take one initial snapshot after saving the project
    #[arg(long, requires = "out", conflicts_with_all = ["inspect", "neutral"])]
    pub(super) capture_import: bool,
    /// Aim at the built-in records only, not the ones added with `meek records add`
    #[arg(long)]
    pub(super) no_records: bool,
    /// Print every setting, measurement and reason instead of the short report
    #[arg(long)]
    pub(super) details: bool,
    /// Emit a single JSON object, including on runtime failure
    #[arg(long)]
    pub(super) json: bool,
}

// Only clap sees the independent switches. Analysis, export and reporting
// all consume the same choice, with tempo and send policy attached to space.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Mix {
    Neutral,
    Light,
    Foundation {
        responsive: bool,
        tone: bool,
        space: Option<Space>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Space {
    pub(super) fixed: bool,
    pub(super) bpm: Option<u16>,
}

pub(super) struct Resolved {
    pub(super) session: Session,
    mix: Mix,
}

impl Options {
    pub(super) fn resolve(self) -> std::result::Result<Resolved, String> {
        let mix = if self.neutral {
            Mix::Neutral
        } else if self.light {
            Mix::Light
        } else {
            let all = !(self.foundation || self.responsive || self.tone || self.space);
            if self.bpm.is_some() && !(all || self.space) {
                return Err("--bpm needs --space when you choose individual switches".into());
            }
            Mix::Foundation {
                responsive: all || self.responsive,
                tone: all || self.tone,
                space: (all || self.space).then_some(Space {
                    fixed: self.fixed_space,
                    bpm: self.bpm,
                }),
            }
        };
        Ok(Resolved {
            session: self.session,
            mix,
        })
    }
}

impl Resolved {
    pub(super) fn neutral(&self) -> bool {
        self.mix == Mix::Neutral
    }
    pub(super) fn inserts(&self) -> bool {
        matches!(self.mix, Mix::Foundation { .. })
    }
    pub(super) fn responsive(&self) -> bool {
        matches!(self.mix, Mix::Foundation { responsive: true, .. })
    }
    pub(super) fn tone(&self) -> bool {
        matches!(self.mix, Mix::Foundation { tone: true, .. })
    }
    pub(super) fn space(&self) -> Option<Space> {
        match self.mix {
            Mix::Foundation { space, .. } => space,
            Mix::Neutral | Mix::Light => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;

    fn mode(flags: &[&str]) -> Mix {
        let args = ["meek", "prepare", "--inspect", "--vocal", "v.wav", "--inst", "b.wav"];
        let cli = crate::Cli::try_parse_from(args.iter().chain(flags)).unwrap();
        let crate::Cmd::Prepare(o) = cli.cmd else { unreachable!() };
        o.resolve().unwrap().mix
    }

    #[test]
    fn processing_defaults_and_named_effects() {
        assert_eq!(mode(&["--neutral"]), Mix::Neutral);
        assert_eq!(mode(&["--light"]), Mix::Light);
        assert_eq!(mode(&[]), mode(&["--responsive", "--tone", "--space"]));
        assert_eq!(
            mode(&["--bpm", "140"]),
            mode(&["--responsive", "--tone", "--space", "--bpm", "140"])
        );
        assert_eq!(
            mode(&["--space", "--fixed-space", "--bpm", "120"]),
            Mix::Foundation {
                responsive: false,
                tone: false,
                space: Some(Space {
                    fixed: true,
                    bpm: Some(120)
                })
            }
        );
        for mask in 1..16 {
            let switches = ["--foundation", "--responsive", "--tone", "--space"];
            let flags: Vec<_> = switches
                .into_iter()
                .enumerate()
                .filter_map(|(i, flag)| (mask & (1 << i) != 0).then_some(flag))
                .collect();
            assert_eq!(
                mode(&flags),
                Mix::Foundation {
                    responsive: flags.contains(&"--responsive"),
                    tone: flags.contains(&"--tone"),
                    space: flags.contains(&"--space").then_some(Space { fixed: false, bpm: None })
                },
                "{flags:?}"
            );
        }
    }
}
