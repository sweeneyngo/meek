#!/bin/bash
# unpack.sh FOLDER WORKTREE: sets the lab up again in an empty FOLDER, beside a WORKTREE of the branch cleaner-original.
# Run it from a clone that has the branch try-cleaner checked out.
set -e
here=$(cd "$(dirname "$0")" && pwd); L=$(mkdir -p "$1" && cd "$1" && pwd); W=$(cd "$2" && pwd)
cp -r "$here"/scripts/. "$here"/logs/. "$L"/
tar xJf "$here"/results.tar.xz -C "$L"
cp -r "$here"/../lab "$here"/../src-* "$L"/
git clone -q -b try-cleaner "$(git -C "$here" remote get-url origin)" "$L"/try
grep -rlE '/tmp/claude-0/s/214367130151|/home/user/meek/.claude' "$L" --include='*.sh' --include='*.py' --include='*.mjs' --include='*.rs' |
  grep -v "^$L/try/" | xargs sed -i \
  -e "s#/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original#$L#g" \
  -e "s#/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95#$W#g" \
  -e "s#/tmp/claude-0/s/214367130151/scratchpad/heavy#nice#g"
echo "The lab is in $L. Try: cd $L && python3 view/copies.py all-old,all-draft,both-new"
