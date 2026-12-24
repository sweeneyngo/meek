#!/bin/bash
# voices.sh SONG FOLDER: what every version makes of one song of the real recordings.
for v in old draft new exp; do ./lab/target/release/real $v $v "$2" "$1"; done
