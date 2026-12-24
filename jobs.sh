#!/bin/bash
# What every machine runs, on its part of the songs.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for set in two128-few two320-few mp3-few; do
  SAY=1 PICK=weighnocheck ROUNDS=2 $B/sweep exp say2 $set 2>&1 | grep -E "SCALE" | sed "s/^/$set /"
  SAY=1 NORM=1 PICK=weighnocheck ROUNDS=2 $B/sweep exp say2n $set 2>&1 | grep -E "SCALE" | sed "s/^/$set normalised /"
done
for set in lossless-steps lossless-wild lossless-short lossless-parts0 loud-few mp3-few two320-few two128-few; do
  for rounds in 1 2 3; do NORM=1 PICK=weighnocheck ROUNDS=$rounds $B/sweep exp weigh${rounds}n $set; done
done
rm -rf /tmp/store/songs
for rounds in 1 2 3; do NORM=1 PICK=weighnocheck ROUNDS=$rounds $B/copies exp weigh${rounds}n 1 20; done
true
