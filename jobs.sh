#!/bin/bash
# What the tests of the subtraction measure with other versions of the code: every machine takes one.
cd "$(dirname "$0")/repo" || exit 1
D=crates/core/src/dsp.rs
T=crates/core/tests/behaviour.rs
case "$PART" in
  0) what="as it is";;
  1) what="one round"; sed -i 's/const AGAIN: usize = 2;/const AGAIN: usize = 1;/' $D;;
  2) what="three rounds"; sed -i 's/const AGAIN: usize = 2;/const AGAIN: usize = 3;/' $D;;
  3) what="no level in the fit"; sed -i 's/let ic = wide(i\[c\]\[k\]) \* ride;/let ic = wide(i[c][k]);/' $D;;
  4) what="no weights"; sed -i 's/(ride, 1.0 \/ left.max(1e-20))/(ride, 1.0)/' $D;;
  5) what="fitted once"; sed -i 's/const AGAIN: usize = 2;/const AGAIN: usize = 0;/' $D;;
  6) what="four rounds"; sed -i 's/const AGAIN: usize = 2;/const AGAIN: usize = 4;/' $D;;
  7) what="the draft"; cp ../src-draft/crates/core/src/*.rs crates/core/src/;;
  8) what="weights by level"; sed -i 's/(ride, 1.0 \/ left.max(1e-20))/(ride, i.iter().flatten().map(|v| f64::from(v.norm_sqr())).sum::<f64>().max(1e-20) \/ left.max(1e-20))/' $D;;
  *) exit 0;;
esac
[ "$PART" = 0 ] || git -C .. diff --stat | tail -1
# Every assertion about dB fails, so that it says its number.
sed -i -E 's/assert!\((left|error|off|error_db\([^;]*\)) < -[0-9.]+/assert!(\1 < -999.0/; s/assert!\(off\.abs\(\) < 4\.0/assert!(off.abs() < 0.0/' $T
for t in a_voice_that_follows_the_music_leaves a_voice_that_follows_the_music_and a_gain_fitted_again noise_for_a_voice a_ride_that_only a_voice_says subtract_; do
  cargo test -p meek-core --test behaviour -- --test-threads 1 "$t" 2>&1 | grep -E " dB |assertion failed|error(\[|:) " | cut -c1-200 | sed "s/^/TESTS $what | $t: /"
done
true
