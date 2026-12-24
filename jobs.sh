#!/bin/bash
# What every machine runs, on its part of the songs: the loud kinds once more with ffmpeg's own limiter, whose gain moves
# smoothly, and not in steps of a millisecond.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for k in loud louder "one mp3" "two 320k" "two 128k" "twins 320k" "twins 128k"; do
  for v in old draft new; do KIND=$k $B/copies $v smooth-$v 1 20; done
  for r in noise min away; do KIND=$k REST=$r $B/copies exp smooth-$r 1 20; done
done
true
