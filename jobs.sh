#!/bin/bash
# What every machine runs, on its part of the songs: what the final code still has to be measured on.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
for k in glued pressed; do for v in old draft; do KIND=$k $B/copies $v all-$v 1 20; done; done
$B/pages
$B/recipes new final 1 41
$B/rooms new final 1 24
$B/copies new final 1 40 cook
true
