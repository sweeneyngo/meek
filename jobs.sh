#!/bin/bash
# What every machine runs, on its part of the songs: the trials of the audio itself once more, on the final code.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
$B/numbers
for set in lossless-clips lossless-dust lossless-ends lossless-hush lossless-parts lossless-parts0 lossless-short lossless-steps lossless-wild lossless-wild2 loud-few mp3-few two320-few two128-few glued-wild pressed-wild; do
  $B/sweep new final $set
  rm -rf /tmp/store/songs
done
[ "${PART:-0}" = 0 ] && $B/stops
true
