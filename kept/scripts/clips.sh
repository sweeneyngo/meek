#!/bin/bash
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
cd $LAB/lab
for v in old draft new; do ./target/release/sweep $v $v lossless-clips > /dev/null; done
