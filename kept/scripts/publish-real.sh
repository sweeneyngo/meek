#!/bin/bash
# publish-real.sh "what": the test for real recordings on GitHub, for its own branch and for that merged with mine.
set -e
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
W=/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95
cd $LAB/try
rm -rf real-before real-after && mkdir -p real-before real-after
tree=$(git -C $W merge-tree --write-tree cleaner-original origin/real-recording | head -1)
git -C $W archive $tree | tar -x -C real-after
git -C $W archive origin/real-recording | tar -x -C real-before
cp $LAB/real.yml .github/workflows/
git add -A -f real-before real-after .github
git commit -q -m "Scratch: ${1:?what}" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01H9P4De3rZKtTMFYHXgvYLW"
git push -q origin try-cleaner
git log --format='%H %s' -1
