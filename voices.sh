#!/bin/bash
# voices.sh SONG FOLDER: what every version makes of one song of the real recordings, with ffmpeg's own limiter.
for v in old draft new; do ./lab/target/release/real $v smooth-$v "$2" "$1"; done
for r in noise min away; do REST=$r ./lab/target/release/real exp smooth-$r "$2" "$1"; done
