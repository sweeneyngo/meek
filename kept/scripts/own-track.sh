#!/bin/bash
# What the report on the demo's vocal would be with the singer's own track, beside master's and mine without it.
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
W=/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95
D=$W/target/demo
export MEEK_HOME=$(mktemp -d -p $LAB)
$W/target/release/meek reference demo --full $D/original.wav --inst $D/inst.wav --stem $D/voice.wav > $LAB/reports/truth-reference.txt 2>&1
$W/target/release/meek check demo --vocal $D/vocal.wav > $LAB/reports/truth-vocal.txt 2>&1
rm -rf "$MEEK_HOME"
