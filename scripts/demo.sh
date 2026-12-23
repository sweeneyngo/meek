#!/bin/sh
# Writes the hosted page's demo song from scratch (no recordings) into ui/public/demo.
set -e
cd "$(dirname "$0")/.."
out="$PWD/ui/public/demo"
tracks="$PWD/target/demo-song"
rm -rf "$out"
node scripts/demo-song.mjs "$tracks"
MEEK_DEMO_TRACKS="$tracks" MEEK_DEMO_OUT="$out" cargo test --release -p meek --test serve -- --ignored write_the_demo_song
for which in original inst vocal voice; do
  ffmpeg -v error -y -i "$out/$which.wav" -c:a libmp3lame -b:a 128k "$out/$which.mp3"
  rm "$out/$which.wav"
done
