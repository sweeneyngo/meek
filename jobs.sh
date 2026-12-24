#!/bin/bash
# What every machine runs, on its part of the songs: both new rules, and each of them alone.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for k in lossless longer "other eq" loud louder glued pressed "one mp3" "two 320k" "two 128k" "twins 320k" "twins 128k"; do
  KIND=$k $B/copies new both-new 1 20
  KIND=$k SHARE=off $B/copies exp both-room 1 20
  KIND=$k ROOM=6 $B/copies exp both-share 1 20
done
true
