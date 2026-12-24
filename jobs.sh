#!/bin/bash
# What every machine runs, on its part of the songs.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for how in now sure half most cap; do WIDE=$how $B/rooms exp $how 1 24; done
true
