#!/bin/sh
# Builds meek's own rules for the browser (crates/web) into ui/src/meek.wasm, which the page is built with.
set -e
cd "$(dirname "$0")/.."
CARGO_PROFILE_RELEASE_STRIP=symbols cargo build --release -p meek-web --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/meek_web.wasm ui/src/meek.wasm
