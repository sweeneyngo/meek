#!/bin/bash
# The demo song measured and checked by the real command, as master has it and as the worktree has it.
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
W=/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95
D=$W/target/demo
for v in master mine; do
  bin=$W/target/release/meek; [ $v = master ] && bin=$LAB/master-repo/target/release/meek
  export MEEK_HOME=$(mktemp -d -p $LAB)
  $bin reference demo --full $D/original.wav --inst $D/inst.wav > $LAB/reports/$v-reference.txt 2>&1
  for f in voice vocal; do $bin check demo --vocal $D/$f.wav > $LAB/reports/$v-$f.txt 2>&1; done
  $bin check demo --mix $D/original.wav > $LAB/reports/$v-mix.txt 2>&1
  $bin check demo --vocal $D/voice.wav --json > $LAB/reports/$v-voice.json 2>/dev/null
  rm -rf "$MEEK_HOME"
done
