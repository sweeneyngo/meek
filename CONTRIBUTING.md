# Contributing to Meek AA

Start with the [AA decision](docs/decisions/aa.md) and the [session guide](docs/guides/prepare.md). The next question is whether an editable session saves a singer work. Protect the original exports and the ability to undo a suggestion.

## Work locally

Use Rust 1.88, FFmpeg and ffprobe. From the repository root run

```sh
cargo build --locked -p meek
cargo run --locked -p meek-core --example two_track
cargo test --locked -p meek-core --test aa
cargo test --locked -p meek --bin meek --test aa --test command
cargo fmt --all --check
cargo clippy --locked --all-targets -- -D warnings
```

These focused checks need no browser assets. Run the full checks in `./check.sh` for shared or browser changes. See the [v0 build](docs/v0.md#get-it) for pnpm and WebAssembly. Use an empty temporary MEEK_HOME for tests involving the reference library.

## Follow a change through the project

| Change | Implementation | Check |
| --- | --- | --- |
| Analysis, clock and action schema | [Core](crates/core/src/prepare.rs) | [Controls](crates/core/tests/aa.rs) and [JSON examples](crates/core/tests/plans) |
| Inputs, safe publishing and comparisons | [CLI](crates/cli/src/prepare.rs) | [Command tests](crates/cli/tests/aa.rs) |
| Session creation and readback | [Importer](crates/cli/src/open.lua) and [snapshot](crates/cli/src/snapshot.lua) | Save, move, reopen, render and compare snapshots in a blank test profile |
| Reference workflow and hosted demo | [Code map](docs/guides/map.md) | Preserve the v0 compatibility checks |

Keep file access in the CLI. Core takes decoded audio and metadata. Preserve input bytes, common zero, channel layout and unequal tails. Give every planned change a stable identity, unit and reason. Add a generated fault and an unchanged control for a new rule, then update the mutation checks. Keep the source map current.

## Before merging

Describe the user-visible result, the issues addressed, checks run and evidence still missing. Keep private audio, absolute paths, exported sessions and personal timing notes out of issues and commits. Use generated fixtures for CI. Report the REAPER version when claiming host behavior. A listening claim needs a listener.

Wait for the required test, site and breaks checks. Keep existing regression checks even when a change only needs a focused local test. Use the [legacy-v0 queue](https://github.com/sweeneyngo/meek/issues?q=is%3Aissue%20is%3Aopen%20label%3Alegacy-v0) for the reference-based interface.
