#!/bin/bash
# What every machine runs, on its part of the songs: how many EQ bands the recipes have.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for v in new old; do $B/recipes $v $v 1 41; done
for v in new old; do $B/copies $v $v 1 40 cook; done
true
