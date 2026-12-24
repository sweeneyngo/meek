#!/bin/bash
# What every machine runs, on its part of the songs: core as it is in the worktree now, beside master and the draft.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
$B/copies new new 1 20
$B/copies old old 1 20
$B/copies draft draft 1 20
KIND=longer $B/copies new new 1 20
KIND=longer $B/copies old old 1 20
KIND=longer $B/copies draft draft 1 20
KIND=longer PICK=weighnocheck ROUNDS=2 NORM=1 $B/copies exp unweighted 1 20
for k in glued pressed; do KIND=$k $B/copies new new 1 20; done
rm -rf /tmp/store/songs
for set in lossless-ends lossless-dust; do
  for v in new old draft; do $B/sweep $v $v $set; done
  PICK=weighnocheck ROUNDS=2 NORM=1 $B/sweep exp unweighted $set
  rm -rf /tmp/store/songs
done
for set in lossless-steps lossless-short lossless-wild lossless-wild2 lossless-parts lossless-parts0 lossless-hush loud-few mp3-few two320-few two128-few glued-wild pressed-wild; do
  $B/sweep new new $set
  rm -rf /tmp/store/songs
done
true
