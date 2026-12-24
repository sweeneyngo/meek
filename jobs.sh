#!/bin/bash
# What every machine runs, on its part of the songs.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for set in lossless-parts lossless-parts0 lossless-wild lossless-short; do
  $B/sweep old old $set
  $B/sweep draft draft $set
  for how in pay power bands bandspower; do PICK=$how $B/sweep exp $how $set; done
done
rm -rf /tmp/store/songs
for how in now sure same skip; do WIDE=$how $B/rooms exp $how 1 24; done
[ "$PART" = 0 ] && $B/guess
true
