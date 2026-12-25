#!/bin/bash
# every pair of faces, one turn at the browser each, so others get theirs
cd @HERE@
: > out/pairs.txt
for p in ${1:-pixel terminal cockpit scanline arcade poster narrow score modern square sharp code}; do
  @HERE@/heavy bash -c "node hands.mjs 320x568,375x812,568x320 $p; node measure.mjs path '' $p 375x812,320x568,412x915,812x375" >> out/pairs.txt 2>&1
done
@HERE@/heavy node measure.mjs path typing,command pixel 375x433,375x298,320x315,320x230,812x166 >> out/pairs.txt 2>&1
grep -v "^  [a-z]" out/pairs.txt | cut -c1-220
