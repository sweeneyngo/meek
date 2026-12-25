#!/bin/bash
# What stays of the music in the demo song when the level is used in every frame, whether it pays or not.
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
W=/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95
cd $LAB/variants && cp $W/crates/core/src/*.rs crates/core/src/
export MEEK_HOME=$(mktemp -d -p $LAB)
for v in as-it-is always; do
  [ $v = always ] && sed -i 's/if pays { f.ride } else { 1.0 }/f.ride/' crates/core/src/dsp.rs
  CARGO_TARGET_DIR=$LAB/variants-target cargo build --release -p meek 2>&1 | grep -E "^error|Finished"
  $LAB/variants-target/release/meek reference demo --full $W/target/demo/original.wav --inst $W/target/demo/inst.wav --save-vocal $LAB/reports/$v.wav 2>&1 | grep bleed
done
rm -rf "$MEEK_HOME"
