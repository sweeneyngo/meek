#!/usr/bin/env bash
# Break the code one way at a time (scripts/mutants.tsv: file, original, mutant, name) and require the tests to
# fail. It works on copies in target/mutants, JOBS at a time, and leaves your files alone.
# Give a word to run only the mutants with that word in their name. SINCE=origin/master runs only those that the changes
# since then could let through, and --list says which, without running any.
# GitHub runs parts of it side by side: PART=0/12 is the first of 12 equal parts, counted from 0, and PART=sound tries
# nothing but whether the tests pass before anything is changed, which the other parts then leave out.
set -uo pipefail
cd "$(dirname "$0")/.."
jobs=${JOBS:-3} part=${PART:-} since=${SINCE:-}
list=
if [ "${1:-}" = --list ]; then list=1; shift; fi
only=${1:-}
export CARGO_PROFILE_DEV_DEBUG=0 # builds faster, and nobody reads a backtrace here
export CARGO_INCREMENTAL=1       # one changed line at a time
# On GitHub the copies build in target itself, one at a time, where the cache has put what meek builds on. Not on your
# own machine: cargo could take what was built from broken code for meek's own.
if [ -n "${IN_TARGET:-}" ]; then
  jobs=1
  export CARGO_TARGET_DIR="$PWD/target"
fi

# Whether tests lost a line since $1, or got one that turns a test off. It reads what changed from $changed.
weakened() {
  local base=$1 folder=$2
  awk -v tests="^$folder" '$3 ~ tests && $2 != "0" { lost = 1 } END { exit !lost }' <<<"$changed" ||
    git diff -U0 "$base" -- "$folder" | grep -E '^\+.*#\[(ignore|cfg)' >/dev/null
}

# With SINCE: the mutants of every file that changed, those that are new in the list, and all of a crate whose tests are
# weakened. More tests can't let a mutant through.
chosen() {
  if [ -z "$since" ]; then cat scripts/mutants.tsv; return; fi
  local base changed files weak='' crate old
  base=$(git merge-base "$since" HEAD) && changed=$(git -c core.quotePath=false diff --no-renames --numstat "$base") || return
  files=$(cut -f3 <<<"$changed")
  # These change how every mutant is built or tried.
  if grep -qE '(^|/)Cargo\.(toml|lock)$|^\.cargo/|^rust-toolchain|^scripts/mutants\.sh$|^\.github/workflows/breaks\.yml$' <<<"$files"; then
    cat scripts/mutants.tsv
    return
  fi
  for crate in crates/core crates/cli crates/web; do
    if weakened "$base" "$crate/tests/"; then weak+="$crate"$'\n'; fi
  done
  # The tests of all three crates share these.
  if weakened "$base" crates/core/tests/common/; then weak+=$'crates/core\ncrates/cli\ncrates/web\n'; fi
  # The logo is built into these two.
  if grep -q '^docs/logo/' <<<"$files"; then files+=$'\ncrates/core/src/plot.rs\ncrates/cli/src/logo.rs'; fi
  old=$(git show "$base:scripts/mutants.tsv") || return
  FILES="$files" WEAK="$weak" OLD="$old" awk -F'\t' '
    function read(name, into,   lines, n, i) { n = split(ENVIRON[name], lines, "\n"); for (i = 1; i <= n; i++) into[lines[i]] }
    BEGIN { read("FILES", files); read("WEAK", weak); read("OLD", old) }
    { split($1, at, "/") }
    $1 in files || (at[1] "/" at[2]) in weak || !($0 in old)
  ' scripts/mutants.tsv
}
all=$(chosen) || exit 1
all=$(grep -F -- "$only" <<<"$all" | grep .)
if [ -n "$list" ]; then
  [ -z "$all" ] || echo "$all"
  exit
fi
if [ -z "$all" ] && [ -n "$since" ] && [ -z "$only" ]; then echo "nothing that changed since $since has a mutant"; exit; fi

work=target/mutants
mkdir -p "$work"
case $part in
  sound) jobs=1 && echo "$all" >"$work/list" ;;
  */*) echo "$all" | awk -v part="${part%/*}" -v parts="${part#*/}" 'NF && NR % parts == part' >"$work/list" ;;
  *) echo "$all" | grep . >"$work/list" ;;
esac

suite() {
  case "$1" in
    crates/cli/*) echo "-p meek --test serve --test command" ;;
    crates/web/*) echo "-p meek-web" ;;
    *) echo "-p meek-core" ;;
  esac
}

# Runs the tests and stops at the first that fails: one is enough, and the slow ones need not finish.
# shellcheck disable=SC2016
first_failure='
  my $pid = open(my $out, "-|") // die "$!";
  if (!$pid) { setpgrp; open STDERR, ">&", \*STDOUT; exec @ARGV; die "$!" }
  $SIG{INT} = $SIG{TERM} = sub { kill "KILL", -$pid; exit 130 };
  while (<$out>) { print; if (/^test .* \.\.\. FAILED$/) { kill "KILL", -$pid; exit 1 } }
  close $out; exit($? ? 1 : 0)'

# shellcheck disable=SC2046
builds() { (cd "$1" && nice cargo test -q $(suite "$2") --no-run) >/dev/null 2>&1; }
# shellcheck disable=SC2046
passes() { (cd "$1" && nice perl -e "$first_failure" cargo test $(suite "$2")) >"$1.log" 2>&1; }

worker() {
  local slot=$1 copy="$work/$1" n=0 file old new name crate
  mkdir -p "$copy"
  # One of the tests reads README.md and check.sh, and the logo is built into meek.
  rsync -rcR --delete Cargo.toml Cargo.lock rust-toolchain.toml README.md check.sh crates docs/logo "$copy/"
  if [ -z "$part" ] || [ "$part" = sound ]; then
    for crate in crates/core crates/cli crates/web; do
      grep -q "^$crate/" "$work/list" || continue
      passes "$copy" "$crate/" || { tail -n 40 "$copy.log"; echo "BROKEN $crate: its tests fail before anything is changed"; return; }
    done
  fi
  [ "$part" != sound ] || return 0
  while IFS=$'\t' read -r file old new name; do
    n=$((n + 1))
    [ $((n % jobs)) -eq "$slot" ] || continue
    if [ "$(grep -cF -- "$old" "$file")" != 1 ]; then
      echo "STALE  $name: pattern not found exactly once"; continue
    fi
    OLD="$old" NEW="$new" perl -0pe 's/\Q$ENV{OLD}\E/$ENV{NEW}/' "$file" >"$copy/$file"
    if ! builds "$copy" "$file"; then echo "STALE  $name: it doesn't build, so no test has run"
    elif passes "$copy" "$file"; then echo "MISSED $name"
    else echo "caught $name"; fi
    cp "$file" "$copy/$file"
  done <"$work/list"
}

{
  for slot in $(seq 0 $((jobs - 1))); do worker "$slot" & done
  wait
} | tee "$work/log"
if [ "$part" = sound ]; then
  if grep -q '^BROKEN' "$work/log"; then exit 1; fi
  echo "the tests pass before anything is changed"
  exit
fi
caught=$(grep -c '^caught ' "$work/log") total=$(grep -c '' "$work/list")
echo "$caught/$total mutants caught"
[ "$caught" -eq "$total" ] && [ "$total" -gt 0 ]
