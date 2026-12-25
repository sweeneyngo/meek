#!/bin/bash
# What the tests measure with the average of the levels as it is, counted without the level, and left out.
W=/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95; LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original
rm -rf $LAB/variants && mkdir -p $LAB/variants && cd $W && git ls-files -co --exclude-standard crates Cargo.toml Cargo.lock rust-toolchain.toml docs/logo ui/public ui/dist | tar c -T - | tar x -C $LAB/variants
cd $LAB/variants && mkdir -p ui/dist
for v in good unweighted none; do
  cp $LAB/dsp-good.rs crates/core/src/dsp.rs
  [ $v = unweighted ] && sed -i 's/sum::<f64>() \* weight \* ride;/sum::<f64>() * weight;/' crates/core/src/dsp.rs
  [ $v = none ] && sed -i 's/cross \* usual \/ auto/cross \/ auto/' crates/core/src/dsp.rs
  echo "== $v $(diff $LAB/dsp-good.rs crates/core/src/dsp.rs | grep -c '^>')"
  CARGO_TARGET_DIR=$LAB/variants-target cargo test -p meek-core --test behaviour -- --nocapture is_right_without an_off_vocal 2>&1 | grep -E "dB|^test |error" | grep -v "result"
done
