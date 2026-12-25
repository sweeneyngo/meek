#!/bin/bash
# publish-repo.sh "what": puts the worktree as it is on the branch try-cleaner, in the folder repo, where GitHub runs the
# tests, the site and the breaks on it.
set -e
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
W=/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95
cd $LAB/try
rm -rf repo
mkdir -p repo .github/workflows
(cd $W && git ls-files -z | xargs -0 ls -d 2>/dev/null | tar -c -T -) | tar -x -C repo
cp $LAB/whole.yml .github/workflows/
printf 'target/\nstore/\n' > .gitignore
git add -A -f repo .github .gitignore
git commit -q -m "Scratch: ${1:?what}" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01H9P4De3rZKtTMFYHXgvYLW"
git push -q origin try-cleaner
git log --format='%H %s' -1
