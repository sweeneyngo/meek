#!/bin/bash
# Copies the worktree's core into the lab.
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
W=/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95
mkdir -p $LAB/src-new/crates
rm -rf $LAB/src-new/crates/core
sed "s/^members = .*/members = [\"crates\/core\"]/" $W/Cargo.toml > $LAB/src-new/Cargo.toml
cp -r $W/crates/core $LAB/src-new/crates/core
