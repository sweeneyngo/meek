#!/usr/bin/env bash
# Break the code one way at a time (scripts/mutants.tsv: file, original, mutant, name) and require the tests to
# fail. It works on copies in target/mutants, JOBS at a time, and leaves your files alone.
# Give a word to run only the mutants with that word in their name.
set -uo pipefail
cd "$(dirname "$0")/.."
jobs=${JOBS:-3} only=${1:-}
work=target/mutants
mkdir -p "$work"
grep -F -- "$only" scripts/mutants.tsv >"$work/list"

suite() {
  case "$1" in
    crates/cli/*) echo "-p meek --test serve" ;;
    crates/web/*) echo "-p meek-web" ;;
    *) echo "-p meek-core" ;;
  esac
}

# shellcheck disable=SC2046
try() { (cd "$1" && nice cargo test -q $(suite "$2")) >/dev/null 2>&1; }

worker() {
  local slot=$1 copy="$work/$1" n=0 file old new name
  mkdir -p "$copy"
  rsync -rc --delete Cargo.toml Cargo.lock rust-toolchain.toml crates "$copy/"
  for part in crates/core crates/cli crates/web; do
    try "$copy" "$part/" || { echo "BROKEN $part: its tests fail before anything is changed"; return; }
  done
  while IFS=$'\t' read -r file old new name; do
    n=$((n + 1))
    [ $((n % jobs)) -eq "$slot" ] || continue
    if [ "$(grep -cF -- "$old" "$file")" != 1 ]; then
      echo "STALE  $name: pattern not found exactly once"; continue
    fi
    OLD="$old" NEW="$new" perl -0pe 's/\Q$ENV{OLD}\E/$ENV{NEW}/' "$file" >"$copy/$file"
    if try "$copy" "$file"; then echo "MISSED $name"; else echo "caught $name"; fi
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
