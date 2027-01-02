# Contributing to Meek

Start with the [roadmap](docs/decisions/aa.md). It has the five rules for a claim. Meek diagnoses and never changes audio.

## Work locally

Use Rust 1.88, Node 22, FFmpeg and ffprobe. From the repository root run

```sh
./check.sh
node --test scripts/*.test.cjs
python3 scripts/check-aa.py
python3 scripts/check-docs.py
```

`check.sh` runs formatting, lints and the Rust tests. `check-aa.py` confirms that the tests catch planted faults. `check-docs.py` checks the commands and links in the docs. Use Python 3.9 or newer.

## Follow a change through the project

| Change | Code | Tests |
| --- | --- | --- |
| What is measured in a voice | [voice.rs](crates/core/src/voice.rs) | [Planted faults](crates/core/tests/voice.rs) |
| Ranges, trust and added records | [records.rs](crates/core/src/records.rs) | [Record tests](crates/core/tests/records.rs) |
| The report | [diagnose.rs](crates/cli/src/diagnose.rs) | [Command tests](crates/cli/tests/records.rs) |
| Comparing with the original singer | [compare.rs](crates/core/src/compare.rs) | [Comparison tests](crates/core/tests/behaviour.rs) |

Keep file access in the CLI. Core takes decoded audio.

## Add or change a measure

1. Find a published measure first. Use your own formula only if none can be reproduced.
2. Plant the fault it stands for and show that the number moves by as much. Show that it ignores the others.
3. Measure finished records with the same formula. Say how many excerpts there are and what separating the voice did to the number.
4. Give it a trust rating with the reason, and add it to [the evidence](docs/decisions/mixing-evidence.md).
5. Add a planted fault to `scripts/mutants.tsv`.

## Before merging

Describe the result a user sees, the checks you ran and the evidence still missing. Keep private audio, absolute paths and personal notes out of issues and commits. A claim about how something sounds needs a listener.

[What the checks prove](docs/qa/ci.md)

## Package the Windows download

On Windows, run `node scripts/package.cjs ../package` with a new folder. It builds `meek.exe`, adds a start page and the licences of the code inside it, and prints the SHA-256 for the release page. It stops if the program still names a local folder or your user name.
