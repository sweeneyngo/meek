#!/bin/sh
set -e
cd "$(dirname "$0")"
pnpm -C ui install --frozen-lockfile
./scripts/wasm.sh
pnpm -C ui lint
pnpm -C ui test
pnpm -C ui build
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
node scripts/ui-mutants.mjs
./scripts/mutants.sh
