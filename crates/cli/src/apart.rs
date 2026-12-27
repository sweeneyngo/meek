//! The heavy work of the server, each piece in a process of its own, because only its end gives all of its memory back. On a Mac a
//! program keeps what it has freed: a server that had finished one song of four minutes went on sitting there with 1.4 GB.

use std::io::{Read, Write};
use std::process::{Command, Stdio};

use meek_core::sort::Laid;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::Parts;
use crate::door::{self, Refused};
use crate::store::Source;
use crate::tray::{self, Tray};

#[derive(Serialize, Deserialize)]
pub enum Job {
    Reference {
        song: String,
        full: String,
        inst: String,
        stem: Option<String>,
        parts: Option<Parts>,
        laid: Option<Laid>,
    },
    Check {
        song: String,
        input: String,
        source: Source,
    },
    Finish {
        song: String,
        ask: door::Ask,
    },
    Listen {
        tray: Tray,
    },
}

/// How a job broke off.
pub enum Broke {
    /// By itself, over numbers that don't fit together.
    Itself,
    /// The system ended it, or a person did. That says nothing about the song.
    Stopped,
}

/// What came of it, if it didn't break off.
pub type Outcome = Result<Result<Value, Refused>, Broke>;

/// What a Rust program that panics ends with.
const PANICKED: i32 = 101;

impl Job {
    /// Has another meek do it, and waits.
    pub fn run(&self) -> Result<Outcome, String> {
        let cant = |e: &dyn std::fmt::Display| format!("meek can't start itself a second time ({e}). stop it and open it again");
        let job = serde_json::to_vec(self).map_err(|e| cant(&e))?;
        let meek = std::env::current_exe().map_err(|e| cant(&e))?;
        let mut child = Command::new(meek)
            .arg("work")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| cant(&e))?;
        // One that has broken off already doesn't listen, and its end says so.
        let _ = child.stdin.take().map(|mut to| to.write_all(&job));
        let out = child.wait_with_output().map_err(|e| cant(&e))?;
        Ok(match out.status.code() {
            Some(0) => serde_json::from_slice(&out.stdout).map_err(|_| Broke::Stopped),
            Some(PANICKED) => Err(Broke::Itself),
            _ => Err(Broke::Stopped),
        })
    }

    fn work(self) -> Result<Value, Refused> {
        let failed = |why| Refused::Cant(422, why);
        match self {
            Job::Reference {
                song,
                full,
                inst,
                stem,
                parts,
                laid,
            } => crate::reference(&song, &full, &inst, stem.as_deref(), None, parts, laid)
                .map(Value::from)
                .map_err(failed),
            Job::Check { song, input, source } => {
                let (vocal, mix) = match source {
                    Source::Vocal => (Some(input.as_str()), None),
                    Source::Mix => (None, Some(input.as_str())),
                };
                crate::check(&song, vocal, mix, None).map(Value::from).map_err(failed)
            }
            Job::Finish { song, ask } => door::finish(&song, ask),
            Job::Listen { tray } => serde_json::to_value(tray::listen(tray)).map_err(|e| failed(e.to_string())),
        }
    }
}

/// Does the job that comes in, and says what came of it.
pub fn work() -> Result<String, String> {
    let mut job = String::new();
    std::io::stdin().read_to_string(&mut job).map_err(|e| e.to_string())?;
    let job: Job = serde_json::from_str(&job).map_err(|e| e.to_string())?;
    serde_json::to_string(&job.work()).map_err(|e| e.to_string())
}
