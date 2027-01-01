#!/bin/sh
set -eu
cd "$(dirname "$0")"
cargo fmt --all --check
cargo clippy --locked -p meek --bin meek --test aa --test command --test records -- -D warnings
cargo clippy --locked -p meek-core --lib --test aa -- -D warnings
cargo test --locked -p meek-core --lib --test aa
cargo test --locked -p meek --bin meek --test aa --test command --test records
