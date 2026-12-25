#!/bin/bash
# A four-minute song by the real command, master and the worktree in turns.
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
W=/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95
F=$LAB/four
export MEEK_HOME=$(mktemp -d -p $LAB)
for n in 1 2 3 4 5; do
  for v in master mine; do
    bin=$W/target/release/meek; [ $v = master ] && bin=$LAB/master-repo/target/release/meek
    python3 /tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/timed.py "$v reference %e s, %U s of processor, %M kB" $bin reference four --full $F/original.wav --inst $F/inst.wav
    python3 /tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/timed.py "$v check --vocal %e s, %M kB" $bin check four --vocal $F/voice.wav
    python3 /tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/timed.py "$v check --mix %e s, %M kB" $bin check four --mix $F/original.wav
  done
done
rm -rf "$MEEK_HOME"
