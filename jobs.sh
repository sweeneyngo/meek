#!/bin/bash
# What every machine runs, on its part of the songs: the recipes, the page and the times of core as it is in the worktree
# now, beside master and the draft.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
$B/pages
$B/numbers
for v in new old draft; do $B/recipes $v $v 1 41; done
for v in new old draft; do $B/rooms $v $v 1 24; done
for v in new old draft; do $B/copies $v $v 1 40 cook; done
[ "${PART:-0}" -lt 3 ] && $B/times 5
true
