#!/bin/bash
# Sets the checks of the phone's drawing up on a new machine:
#   unpack.sh <empty folder> <worktree>
# The worktree has the branch `phone-sketch` checked out, and `pnpm -C ui install` has run in it. ffmpeg compares the pictures.
# Then, in that folder: ./round.sh pictures touch measure hands edges random wide rest
# What each turn found is in out/round/list.txt, and all of its words are beside that.
set -e
from=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"
[ -z "$(ls -A "$1")" ] || { echo "$1 isn't empty"; exit 1; }
here=$(cd "$1" && pwd)
tree=$(git -C "$2" rev-parse --show-toplevel)
cp -r "$from/checks/." "$here"
grep -rlE '@(TREE|HERE)@' "$here" | xargs sed -i -e "s#@TREE@#$tree#g" -e "s#@HERE@#$here#g"
mkdir -p "$here/out" "$here/review/out" "$here/review/base"
# review/ compares the page as it was before the branch with the page as it is.
git -C "$tree" archive fe8c3e7 docs | tar -x -C "$here/review/base"
ln -s "$tree/ui" "$here/review/base/ui"
ln -s "$tree" "$here/review/branch"
echo "set up in $here"
