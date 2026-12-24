#!/bin/bash
# What every machine runs, on its part of the songs.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for set in lossless-steps lossless-wild lossless-wild2 lossless-short lossless-parts lossless-parts0 loud-few mp3-few two320-few two128-few; do
  PICK=weighnocheck ROUNDS=2 $B/sweep exp weigh2 $set
  PICK=weighnocheck ROUNDS=3 $B/sweep exp weigh3 $set
done
rm -rf /tmp/store/songs
$B/copies old old 1 20
$B/copies draft draft 1 20
PICK=power $B/copies exp power 1 20
PICK=weighnocheck $B/copies exp weigh1 1 20
PICK=weighnocheck ROUNDS=2 $B/copies exp weigh2 1 20
true
