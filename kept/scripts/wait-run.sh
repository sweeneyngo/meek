#!/bin/bash
# wait-run.sh RUN: returns when a run on GitHub is over.
while true; do
  s=$(gh api "repos/sweeneyngo/meek/actions/runs/$1" --jq '[.status,.conclusion] | @tsv' 2>/dev/null)
  case "$s" in completed*) echo "run $1: $s"; exit 0;; esac
  sleep 30
done
