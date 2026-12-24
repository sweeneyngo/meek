#!/bin/sh
# Writes the hosted page's demo song from scratch (no recordings) into ui/public/demo.
# The same song as plain sound stays in target/demo, for docs/guides.
set -e
cd "$(dirname "$0")/.."
out="$PWD/ui/public/demo"
mixed="$PWD/target/demo"
tracks="$PWD/target/demo-song"
rm -rf "$out" "$mixed"
node scripts/demo-song.mjs "$tracks"
MEEK_DEMO_TRACKS="$tracks" MEEK_DEMO_OUT="$mixed" cargo test --release -p meek --test serve -- --ignored write_the_demo_song
mkdir -p "$out"
cp "$mixed"/*.json "$mixed/rig.bin" "$out"
for which in original inst vocal voice; do
  ffmpeg -v error -y -i "$mixed/$which.wav" -c:a libmp3lame -b:a 128k "$out/$which.mp3"
done
