#!/bin/bash
# my-breaks.sh "<word>" ...: runs the breaks with these words in their names, two at a time, in one turn of the queue each.
cd /home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95 || exit 1
for w in "$@"; do JOBS=1 /tmp/claude-0/s/214367130151/scratchpad/heavy scripts/mutants.sh "$w" | grep -v "mutants caught"; done
