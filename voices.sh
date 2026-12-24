#!/bin/bash
# voices.sh SONG FOLDER: what one song (again) of the real recordings makes of the new rules: both, only 8 dB of room, only one
# share for the treble, and with the limiter of the older trials.
B=./lab/target/release/real
$B new both-new "$2" "$1"
SHARE=off $B exp both-room "$2" "$1"
ROOM=6 $B exp both-share "$2" "$1"
LIMITER=steps $B new both-steps "$2" "$1"
