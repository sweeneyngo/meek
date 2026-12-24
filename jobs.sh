#!/bin/bash
# What every machine runs, on its part of the songs: masters that are pressed lightly in three bands.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
export KIND=glued
for v in old draft new; do $B/copies $v $v 1 20; done
PICK=weighnocheck ROUNDS=1 $B/copies exp weigh1 1 20
S=glued-wild
for v in old draft new; do $B/sweep $v $v $S; done
PICK=weighnocheck ROUNDS=1 $B/sweep exp weigh1 $S
true
