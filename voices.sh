#!/bin/bash
# voices.sh SONG FOLDER: what every version makes of one song of the real recordings.
for r in noise min away; do REST=$r ./lab/target/release/real exp one-$r "$2" "$1"; done
