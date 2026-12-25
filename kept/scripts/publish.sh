#!/bin/bash
# publish.sh "what to run": puts the lab on the branch try-cleaner, which runs jobs.sh in parts on GitHub.
set -e
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
$LAB/sync.sh
cd $LAB/try
rm -rf lab src-* jobs.sh README.md
mkdir -p .github/workflows lab
cp -r $LAB/lab/src $LAB/lab/Cargo.toml $LAB/lab/Cargo.lock $LAB/lab/rust-toolchain.toml lab/
for v in master draft exp left new; do
  mkdir -p src-$v/crates/core src-$v/docs/logo
  cp $LAB/src-$v/docs/logo/icon.svg src-$v/docs/logo/
  cp $LAB/src-$v/Cargo.toml src-$v/
  cp -r $LAB/src-$v/crates/core/Cargo.toml $LAB/src-$v/crates/core/src src-$v/crates/core/
done
cp $LAB/jobs.sh $LAB/voices.sh $LAB/README.md .
cp $LAB/try.yml $LAB/whole.yml $LAB/voices.yml $LAB/real.yml .github/workflows/
printf 'target/\nstore/\n' > .gitignore
git add -A
git commit -q -m "Scratch: ${1:?what}" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01H9P4De3rZKtTMFYHXgvYLW"
git push -q -u origin try-cleaner
git log --format='%H %s' -1
