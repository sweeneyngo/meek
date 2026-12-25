#!/bin/bash
# The page's copy of core, the page and the program of the worktree. The queue is let go in between.
cd /home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95 || exit 1
H=/tmp/claude-0/s/214367130151/scratchpad/heavy
echo "== wasm"; $H ./scripts/wasm.sh 2>&1 | tail -3
echo "== page"; pnpm -C ui install --frozen-lockfile 2>&1 | tail -1; pnpm -C ui lint 2>&1 | tail -2; pnpm -C ui test 2>&1 | grep -E "Tests|Test Files|FAIL|failed" ; pnpm -C ui build 2>&1 | tail -2
echo "== program"; $H cargo build --release -p meek 2>&1 | tail -1
echo "== done"
