#!/bin/sh
# Builds the hosted page's demo song (synthetic audio, no recordings) into ui/public/demo.
set -e
cd "$(dirname "$0")/.."
out="$PWD/ui/public/demo"
rm -rf "$out"
MEEK_DEMO_OUT="$out" cargo test --release -p meek --test serve -- --ignored write_the_demo_song
for which in original inst vocal voice; do
  ffmpeg -v error -y -i "$out/$which.wav" -c:a libmp3lame -b:a 128k "$out/$which.mp3"
  rm "$out/$which.wav"
done
