#!/bin/bash
# What every machine runs, on its part of the songs.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for set in lossless-wild lossless-short lossless-parts0 lossless-steps loud-few mp3-few two320-few two128-few; do
  $B/sweep old old $set
  $B/sweep draft draft $set
  for how in power bandspower bandspowernocheck bandspowerfree bandsweigh bandsweighsmooth bandsweighwide bandsweighsmoothwide bandsweighsmoothnocheck; do PICK=$how $B/sweep exp $how $set; done
done
rm -rf /tmp/store/songs
$B/pages
true
