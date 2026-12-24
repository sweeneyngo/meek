#!/bin/bash
# What every machine runs, on its part of the songs. The times come first, from one machine that does nothing else then.
cd "$(dirname "$0")/lab" || exit 1
B=./target/release
[ "$PART" = 0 ] && $B/times 5
$B/copies old old 1 20
$B/copies draft draft 1 20
PICK=weighnocheck ROUNDS=1 $B/copies exp weigh1 1 20
PICK=weighnocheck ROUNDS=2 $B/copies exp weigh2 1 20
PICK=weighnocheck ROUNDS=3 $B/copies exp weigh3 1 20
NORM=1 PICK=weighnocheck ROUNDS=2 $B/copies exp weigh2n 1 20
$B/copies new new 1 20
rm -rf /tmp/store/songs
true
