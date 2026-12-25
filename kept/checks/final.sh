#!/bin/bash
# everything once more on the last commit: one turn in the Chrome lane for each line, well under a minute each
cd @HERE@
H=@HERE@/heavy
run() { echo "== $*" >> out/final.txt; $H node measure.mjs "$@" >> out/final.txt 2>&1; }
run path '' pixel 375x812,375x635,375x553,390x664
run path '' pixel 320x568,320x454,360x640,412x915
run path '' pixel 430x932,812x375,667x331,568x320
run path '' pixel 800x280,820x1180,1000x700
run words '' pixel 375x812,320x568,412x915,812x375
run page '' pixel 375x812,320x568,412x915,812x375
for p in terminal cockpit scanline arcade poster narrow score modern square sharp code; do
  run path '' $p 375x812,320x568,412x915,812x375
done
echo done >> out/final.txt
