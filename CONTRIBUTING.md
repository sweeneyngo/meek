# Contributing to Meek AA

Start with the [AA decision](docs/decisions/aa.md) and the [session guide](docs/guides/prepare.md). Build toward an audible, editable mix with reproducible settings and clear listening guidance. Keep the product CLI-only. REAPER handles playback and editing. Protect the original exports and the ability to undo a suggestion.

## Work locally

Use Rust 1.88, FFmpeg and ffprobe. From the repository root run

```sh
cargo build --locked -p meek
cargo run --locked -p meek-core --example two_track
cargo test --locked -p meek-core --test aa
cargo test --locked -p meek --bin meek --test aa --test command --test records
cargo fmt --all --check
cargo clippy --locked --all-targets -- -D warnings
```

Run ./check.sh to verify the CLI and its AA engine. Run python3 scripts/check-aa.py to confirm that the AA tests reject planted faults, and python3 scripts/check-docs.py to verify the command examples and links. Use Python 3.9 or newer.

## Follow a change through the project

| Change | Implementation | Check |
| --- | --- | --- |
| Analysis, clock and action schema | [Core](crates/core/src/prepare.rs) | [Controls](crates/core/tests/aa.rs) and [JSON examples](crates/core/tests/plans) |
| Inputs, safe publishing and comparisons | [CLI](crates/cli/src/prepare.rs) | [Command tests](crates/cli/tests/aa.rs) |
| Session creation and readback | [Importer](crates/cli/src/open.lua) and [snapshot](crates/cli/src/snapshot.lua) | Save, move, reopen, render and compare snapshots in a blank test profile |


Keep file access in the CLI. Core takes decoded audio and metadata. Preserve input bytes, common zero, channel layout and unequal tails. Give every planned change a stable identity, unit and reason. Add a generated fault and an unchanged control for a new rule, then update the mutation checks.

## Before merging

For REAPER changes, use the [stock effect and snapshot check](docs/qa/stock.md) in an isolated profile with the generated fixture.

Describe the user-visible result, the issues addressed, checks run and evidence still missing. Keep private audio, absolute paths, exported sessions and personal timing notes out of issues and commits. Use generated fixtures for CI. Report the REAPER version when claiming host behavior. A listening claim needs a listener.

The required checks cover command behavior (test), the published CLI instructions (site) and fault detection (breaks). Only the static setup guide is published.

## Package the Windows download

On Windows, run `node scripts/package.cjs ../package` with a new folder. It builds `meek.exe`, adds a start page and the licences of the code inside it, and prints the SHA-256 for the release page. It stops if the program still names a local folder or your user name.

