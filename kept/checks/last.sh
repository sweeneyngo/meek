#!/bin/bash
# the other two ways at the sizes asked for, the pick at every size, each in a turn of its own; then the touches once more
cd @HERE@
H=@HERE@/heavy
: > out/last.txt
turn() { echo "== $*" >> out/last.txt; $H node "$@" >> out/last.txt 2>&1; }
turn measure.mjs words '' '' 375x812,320x568,412x915,812x375
turn measure.mjs page '' '' 375x812,320x568,412x915,812x375
turn measure.mjs path '' '' 375x812,375x635,375x553,390x664
turn measure.mjs path '' '' 320x568,320x454,360x640,412x915
turn measure.mjs path '' '' 430x932,812x375,667x331,568x320
turn measure.mjs path '' '' 800x280,820x1180,1000x700
turn measure.mjs path typing,command pixel 375x433,375x298,320x315,320x230,812x166
turn touch.mjs
echo done >> out/last.txt
