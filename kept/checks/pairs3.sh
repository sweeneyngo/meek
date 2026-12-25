#!/bin/bash
# one pair of typefaces for each turn at the browser, about 50 s
cd @HERE@
: > out/pairs3.txt
for p in scanline arcade poster narrow score modern square sharp code; do
  @HERE@/heavy bash -c "echo '== $p'; node hands.mjs 320x568,375x812,568x320 $p; node measure.mjs path '' $p 375x812,320x568,412x915,812x375" >> out/pairs3.txt 2>&1
done
echo done >> out/pairs3.txt
