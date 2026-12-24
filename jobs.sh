#!/bin/bash
# What every machine runs, on its part of the songs: the fix for what is left while someone sings.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
$B/copies exp exp 1 20
for k in longer glued pressed; do KIND=$k $B/copies exp exp 1 20; done
true
