#!/bin/sh
set -e
cd "$(dirname "$0")"
node docs/guides/map.mjs
node docs/guides/ears.mjs
node docs/guides/trust.mjs
node docs/logo/make.mjs --check
node --test scripts/copies.test.mjs
./scripts/wasm.sh
# From inside ui/: Corepack picks pnpm's version from the folder it starts in.
(cd ui && pnpm install --frozen-lockfile && pnpm lint && pnpm test && pnpm build)
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
node scripts/ui-mutants.mjs
./scripts/mutants.sh
