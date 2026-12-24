#!/bin/bash
# What every machine runs, on its part of the songs: one share of the music for every band while someone sings, and three
# ways to guess what is left in the rests.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for r in noise min away; do
  REST=$r $B/copies exp one-$r 1 20
  for k in longer glued pressed "twins 320k" "twins 128k"; do KIND=$k REST=$r $B/copies exp one-$r 1 20; done
done
true
