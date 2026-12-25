#!/bin/bash
# one-test.sh NAME: a few of the behaviour tests, on the worktree.
cd /home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95
exec /tmp/claude-0/s/214367130151/scratchpad/heavy cargo test -p meek-core --test behaviour -- "$@"
