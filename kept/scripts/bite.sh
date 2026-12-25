#!/bin/bash
# bite.sh "break" test...: does the test pass as it is, and fail with the break? The file is put back afterwards.
cd /home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95 || exit 1
line=$(grep -F -- "$1" scripts/mutants.tsv | head -1); name=$1; shift
IFS=$'\t' read -r file old new _ <<<"$line"
cargo test -q -p meek-core "$@" 2>&1 | grep -E "^test result|panicked|error" | grep -v " 0 passed"
cp "$file" /tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/bite.keep
OLD="$old" NEW="$new" perl -0pi -e 's/\Q$ENV{OLD}\E/$ENV{NEW}/' "$file"
echo "with the break: $name"
cargo test -q -p meek-core "$@" 2>&1 | grep -E "^test result|panicked|error|left:|right:" | grep -v " 0 passed" | cut -c1-300
cp /tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/bite.keep "$file"
