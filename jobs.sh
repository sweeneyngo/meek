#!/bin/bash
# What every machine runs, on its part of the songs: masters that are pressed in three bands.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
S=pressed-wild
$B/numbers
for v in old draft new; do $B/sweep $v $v $S; done
for r in 1 3; do PICK=weighnocheck ROUNDS=$r $B/sweep exp weigh$r $S; done
BYLEVEL=1 PICK=weighnocheck ROUNDS=2 $B/sweep exp level2 $S
export KIND=pressed
for v in old draft new; do $B/copies $v $v 1 20; done
PICK=weighnocheck ROUNDS=1 $B/copies exp weigh1 1 20
BYLEVEL=1 PICK=weighnocheck ROUNDS=2 $B/copies exp level2 1 20
true
