#!/bin/bash
# What every machine runs, on its part of the songs: ways to hold back a band of the tone, and two mp3s from the same start.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
$B/gate copies new 1 20
for v in old draft new; do for k in "twins 320k" "twins 128k"; do KIND=$k $B/copies $v $v 1 20; done; done
true
