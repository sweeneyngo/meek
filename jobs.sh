#!/bin/bash
# What every machine runs, on its part of the songs: core as it is in the worktree now.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
$B/numbers
$B/copies new new 1 20
$B/copies ideal ideal 1 20
for k in glued pressed; do KIND=$k $B/copies new new 1 20; done
rm -rf /tmp/store/songs
for set in lossless-steps lossless-short lossless-wild lossless-wild2 lossless-parts lossless-parts0 lossless-hush loud-few mp3-few two320-few two128-few glued-wild pressed-wild; do
  $B/sweep new new $set
  rm -rf /tmp/store/songs
done
true
