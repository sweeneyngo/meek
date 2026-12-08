#!/usr/bin/env bash
# Break the code one way at a time (scripts/mutants.tsv: file, original, mutant, name) and require the tests to fail.
set -uo pipefail
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR=target/mutants
caught=0 total=0 survivors=()
while IFS=$'\t' read -r file old new name; do
  total=$((total + 1))
  if [ "$(grep -cF -- "$old" "$file")" != 1 ]; then
    echo "STALE  $name: pattern not found exactly once"; survivors+=("$name"); continue
  fi
  cp "$file" "$file.orig"
  trap 'mv "$file.orig" "$file"' EXIT INT TERM
  OLD="$old" NEW="$new" perl -0pi -e 's/\Q$ENV{OLD}\E/$ENV{NEW}/' "$file"
  case "$file" in
    crates/cli/*) tests=(-p meek --test serve) ;;
    *) tests=(-p meek-core) ;;
  esac
  if cargo test -q "${tests[@]}" >/dev/null 2>&1; then
    echo "MISSED $name"; survivors+=("$name")
  else
    echo "caught $name"; caught=$((caught + 1))
  fi
  mv "$file.orig" "$file"; trap - EXIT INT TERM
done < scripts/mutants.tsv
echo "$caught/$total mutants caught"
[ ${#survivors[@]} -eq 0 ]
