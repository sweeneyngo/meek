#!/bin/bash
# What every machine runs, on its part of the songs: how well the guess of what is left does while someone sings.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
$B/gate copies new 1 20
true
