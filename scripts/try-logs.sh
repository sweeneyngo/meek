#!/bin/bash
# For the trial only. Fetches the logs of a run's finished jobs into target/logs: scripts/try-logs.sh <run>
cd "$(dirname "$0")/.." && mkdir -p "target/logs/$1" || exit 1
gh api "repos/sweeneyngo/meek/actions/runs/$1/jobs?per_page=60" --jq '.jobs[] | select(.status=="completed") | [.id,.name] | @tsv' | while IFS=$'\t' read -r id name; do
  f="target/logs/$1/$(echo "$name" | tr -d '()' | tr ' /' '-_').txt"
  [ -s "$f" ] || gh api "repos/sweeneyngo/meek/actions/jobs/$id/logs" | sed -E 's/^\xef\xbb\xbf//; s/^[0-9T:.Z-]+ //' > "$f"
done
ls "target/logs/$1"
