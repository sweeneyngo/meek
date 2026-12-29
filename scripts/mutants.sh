#!/usr/bin/env bash
# Break the code one way at a time (scripts/mutants.tsv: file, original, mutant, name, test) and require the tests to
# fail. It works on copies in target/mutants, JOBS at a time, and leaves your files alone.
# The test is the one that catches the mutant, like mixer::a_wet_chorus_gets_a_reverb_of_its_own. It runs first, by
# itself, which saves minutes, and the mutant only has to build for that one. Leave it out for a new mutant: when there
# is none, or it lets the mutant through, all the others run. Never write it by hand: after a run, --names puts down
# which test caught what. It reads the last run here, or what GitHub has written:
# gh run view <id> --log | ./scripts/mutants.sh --names -
# Give a word to run only the mutants with that word in their name. SINCE=origin/master runs only those that the changes
# since then could let through, and --list says which, without running any.
# GitHub runs parts of it side by side: PART=0/12 is the first of 12 equal parts, counted from 0, and PART=sound tries
# nothing but whether the tests pass before anything is changed, which the other parts then leave out.
set -uo pipefail
cd "$(dirname "$0")/.."
jobs=${JOBS:-3} part=${PART:-} since=${SINCE:-}
work=target/mutants
mkdir -p "$work"

# The list, with the test that caught each mutant as the lines "caught <name>  by <test>" in $1 say.
names() {
  awk -F'\t' -v OFS='\t' '
    said && match($0, /caught .*  by [^ ]+$/) {
      line = substr($0, RSTART + 7)
      match(line, /  by [^ ]+$/)
      by[substr(line, 1, RSTART - 1)] = substr(line, RSTART + 5)
    }
    said { next }
    $4 in by { $5 = by[$4] }
    { print }
  ' said=1 "$1" said= scripts/mutants.tsv
}
if [ "${1:-}" = --names ]; then
  names "${2:-$work/log}" >"$work/names" && cp "$work/names" scripts/mutants.tsv
  exit
fi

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
# weakened. More tests can't let a mutant through, and neither can another test in the last column.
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
    function mutant(line,   at) { split(line, at, "\t"); return at[1] FS at[2] FS at[3] FS at[4] }
    BEGIN {
      read("FILES", files); read("WEAK", weak); read("OLD", lines)
      for (line in lines) old[mutant(line)]
    }
    { split($1, at, "/") }
    $1 in files || (at[1] "/" at[2]) in weak || !(mutant($0) in old)
  ' scripts/mutants.tsv
}
all=$(chosen) || exit 1
all=$(ONLY="$only" awk -F'\t' 'NF && (ENVIRON["ONLY"] == "" || index($1 FS $2 FS $3 FS $4, ENVIRON["ONLY"]))' <<<"$all")
if [ -n "$list" ]; then
  [ -z "$all" ] || echo "$all"
  exit
fi
if [ -z "$all" ] && [ -n "$since" ] && [ -z "$only" ]; then echo "nothing that changed since $since has a mutant"; exit; fi

case $part in
  sound) jobs=1 && echo "$all" >"$work/list" ;;
  */*) echo "$all" | awk -v part="${part%/*}" -v parts="${part#*/}" 'NF && NR % parts == part' >"$work/list" ;;
  *) echo "$all" | grep . >"$work/list" ;;
esac

suite() {
  case "$1" in
    crates/cli/*) echo "-p meek --test serve --test command --test aa" ;;
    crates/web/*) echo "-p meek-web" ;;
    *) echo "-p meek-core" ;;
  esac
}

# Only the test that the list names, like mixer::<test>, or lib::<module>::<test> for one inside src.
one() {
  local program="--test ${2%%::*}"
  [ "$program" != "--test lib" ] || program=--lib
  echo "$(suite "$1" | cut -d' ' -f1,2) $program -- --exact ${2#*::}"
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
# shellcheck disable=SC2086
passes() { (cd "$1" && nice perl -e "$first_failure" cargo test $2) >"$1.log" 2>&1; }
# The test that failed in the last run, named as in the list. Nothing if none did, because it didn't even build.
failed() {
  awk '
    $1 == "Running" { program = $2 == "unittests" ? $3 : $2; gsub(/^.*\/|\.rs$/, "", program) }
    /^test .* \.\.\. FAILED$/ { print program "::" $2; exit }
  ' "$1.log"
}

worker() {
  local slot=$1 copy="$work/$1" n=0 file old new name test by crate programs
  mkdir -p "$copy"
  # One of the tests reads README.md and check.sh, and the logo is built into meek.
  rsync -rcR --delete Cargo.toml Cargo.lock rust-toolchain.toml README.md check.sh crates docs/logo tests/contracts experiments/two_track/probe.rs "$copy/"
  if [ -z "$part" ] || [ "$part" = sound ]; then
    for crate in crates/core crates/cli crates/web; do
      grep -q "^$crate/" "$work/list" || continue
      passes "$copy" "$(suite "$crate/")" || { tail -n 40 "$copy.log"; echo "BROKEN $crate: its tests fail before anything is changed"; return; }
    done
  fi
  [ "$part" != sound ] || return 0
  while IFS=$'\t' read -r file old new name test; do
    n=$((n + 1))
    [ $((n % jobs)) -eq "$slot" ] || continue
    if [ "$(grep -cF -- "$old" "$file")" != 1 ]; then
      echo "STALE  $name: pattern not found exactly once"; continue
    fi
    OLD="$old" NEW="$new" perl -0pe 's/\Q$ENV{OLD}\E/$ENV{NEW}/' "$file" >"$copy/$file"
    by=
    # Nobody has seen a test pass whose program is never run here, so its failing says nothing.
    programs="$(suite "$file") "
    [[ $programs != *--test* || $programs == *"--test ${test%%::*} "* ]] || test=
    # Only a test that has run and failed counts here. Whatever else goes wrong with it, all of them decide.
    if [ -n "$test" ] && ! passes "$copy" "$(one "$file" "$test")"; then by=$(failed "$copy"); fi
    if [ -n "$by" ]; then echo "caught $name  by $by"
    elif ! builds "$copy" "$file"; then echo "STALE  $name: it doesn't build, so no test has run"
    elif passes "$copy" "$(suite "$file")"; then echo "MISSED $name"
    else
      by=$(failed "$copy")
      echo "caught $name${by:+  by $by}"
    fi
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
names "$work/log" | cmp -s - scripts/mutants.tsv ||
  echo "the list doesn't name the test that caught each of them: ./scripts/mutants.sh --names puts that right"
echo "$caught/$total mutants caught"
[ "$caught" -eq "$total" ] && [ "$total" -gt 0 ]
