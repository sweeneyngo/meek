#!/bin/bash
# every pair of typefaces: the knobs in hand at three sizes, then every screen at four. Three pairs for each turn at the lock
cd @HERE@
: > out/pairs2.txt
for g in "pixel terminal cockpit" "scanline arcade poster" "narrow score modern" "square sharp code"; do
  @HERE@/heavy bash -c "for p in $g; do echo \"== \$p\"; node hands.mjs 320x568,375x812,568x320 \$p; node measure.mjs path '' \$p 375x812,320x568,412x915,812x375; done" >> out/pairs2.txt 2>&1
done
@HERE@/heavy node measure.mjs path typing,command pixel 375x433,375x298,320x315,320x230,812x166 >> out/pairs2.txt 2>&1
echo done >> out/pairs2.txt
