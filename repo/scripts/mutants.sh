#!/usr/bin/env bash
# Break the code one way at a time (scripts/mutants.tsv: file, original, mutant, name) and require the tests to
# fail. It works on copies in target/mutants, JOBS at a time, and leaves your files alone.
# Give a word to run only the mutants with that word in their name. PART=0/12 runs the first of 12 equal parts,
# counted from 0: GitHub runs all of them side by side.
set -uo pipefail
cd "$(dirname "$0")/.."
jobs=${JOBS:-3} only=${1:-} part=${PART:-0/1}
export CARGO_PROFILE_DEV_DEBUG=0 # builds faster, and nobody reads a backtrace here
work=target/mutants
mkdir -p "$work"
grep -F -- "$only" scripts/mutants.tsv |
  awk -v part="${part%/*}" -v parts="${part#*/}" 'NR % parts == part' >"$work/list"

suite() {
  case "$1" in
    crates/cli/*) echo "-p meek --test serve --test command" ;;
    crates/web/*) echo "-p meek-web" ;;
    *) echo "-p meek-core" ;;
  esac
}

# shellcheck disable=SC2046
try() { (cd "$1" && nice cargo test -q $(suite "$2") ${3:-}) >/dev/null 2>&1; }

worker() {
  local slot=$1 copy="$work/$1" n=0 file old new name crate
  mkdir -p "$copy"
  # One of the tests reads README.md and check.sh, and the logo is built into meek.
  rsync -rcR --delete Cargo.toml Cargo.lock rust-toolchain.toml README.md check.sh crates docs/logo "$copy/"
  for crate in crates/core crates/cli crates/web; do
    grep -q "^$crate/" "$work/list" || continue
    try "$copy" "$crate/" || { echo "BROKEN $crate: its tests fail before anything is changed"; return; }
  done
  while IFS=$'\t' read -r file old new name; do
    n=$((n + 1))
    [ $((n % jobs)) -eq "$slot" ] || continue
    if [ "$(grep -cF -- "$old" "$file")" != 1 ]; then
      echo "STALE  $name: pattern not found exactly once"; continue
    fi
    OLD="$old" NEW="$new" perl -0pe 's/\Q$ENV{OLD}\E/$ENV{NEW}/' "$file" >"$copy/$file"
    if ! try "$copy" "$file" --no-run; then echo "STALE  $name: it doesn't build, so no test has run"
    elif try "$copy" "$file"; then echo "MISSED $name"
    else echo "caught $name"; fi
    cp "$file" "$copy/$file"
  done <"$work/list"
}

{
  for slot in $(seq 0 $((jobs - 1))); do worker "$slot" & done
  wait
} | tee "$work/log"
caught=$(grep -c '^caught ' "$work/log") total=$(grep -c '' "$work/list")
echo "$caught/$total mutants caught"
[ "$caught" -eq "$total" ] && [ "$total" -gt 0 ]
