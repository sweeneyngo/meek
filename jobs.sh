#!/bin/bash
# What every machine runs, on its part of the songs.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for set in lossless-hush lossless-steps lossless-short lossless-wild lossless-parts lossless-parts0 loud-few mp3-few two320-few two128-few; do
  [ $set = lossless-hush ] && for v in old draft new; do $B/sweep $v $v $set; done
  PICK=weighnocheck ROUNDS=2 $B/sweep exp weigh2 $set
  BYLEVEL=1 PICK=weighnocheck ROUNDS=2 $B/sweep exp level2 $set
done
rm -rf /tmp/store/songs
BYLEVEL=1 PICK=weighnocheck ROUNDS=2 $B/copies exp level2 1 20
true
