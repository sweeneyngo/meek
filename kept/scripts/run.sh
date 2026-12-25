#!/bin/bash
# run.sh "ENV=.. VERSION LABEL SETS" ...: each one takes the lock for itself
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
cd $LAB/lab
for job in "$@"; do
  start=$(date +%s)
  /tmp/claude-0/s/214367130151/scratchpad/heavy bash -c "env ${job% -- *} ./target/release/sweep ${job#* -- }" 2>&1 | tail -3
  echo "done: $job ($(( $(date +%s) - start )) s with the wait)"
done
