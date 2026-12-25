#!/bin/bash
# the knobs in hand again for the typefaces measured before the row counted its room; about 20 s for each turn
cd @HERE@
for p in pixel terminal cockpit scanline arcade poster score; do
  @HERE@/heavy bash -c "echo '== $p'; node hands.mjs 320x568,375x812,568x320 $p" >> out/hands.txt 2>&1
done
@HERE@/heavy node measure.mjs path '' narrow 375x812,320x568,412x915,812x375 >> out/hands.txt 2>&1
@HERE@/heavy node measure.mjs page typing,command pixel 375x812,320x568,412x915,812x375 >> out/hands.txt 2>&1
echo done >> out/hands.txt
