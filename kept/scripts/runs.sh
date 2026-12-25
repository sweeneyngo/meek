#!/bin/bash
# runs.sh [HOW MANY]: how far the runs on my scratch branch are.
for r in $(gh api "repos/sweeneyngo/meek/actions/runs?branch=try-cleaner&per_page=${1:-4}" --jq '.workflow_runs[] | select(.conclusion != "cancelled") | .id'); do
  echo "$r $(gh api "repos/sweeneyngo/meek/actions/runs/$r" --jq '[.name,.display_title[0:60],.status] | @tsv' | tr '\t' ' ')"
  gh api "repos/sweeneyngo/meek/actions/runs/$r/jobs?per_page=40" --jq '.jobs[] | [.name,.status,.conclusion] | @tsv' | sort -t'(' -k1,1 -k2n | awk -F'\t' '{printf "%s:%s ", $1, ($3==""?$2:$3)}'; echo
done
