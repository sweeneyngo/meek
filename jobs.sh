#!/bin/bash
# What every machine runs, on its part of the songs: every band of the tone, and how much music is really left in it.
cd "$(dirname "$0")/lab" || exit 1
./target/release/gate copies smooth-made 1 20
true
