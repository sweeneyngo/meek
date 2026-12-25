#!/bin/bash
# everything on the last commit: each line is one turn in the Chrome lane
cd @HERE@
H=@HERE@/heavy
R=@TREE@
O=out/${ROUND:-round}; mkdir -p $O
turn() { # name, then the command
  local name=$1; shift
  local at=$(date +%s)
  { echo "== $(git -C $R rev-parse --short HEAD)$(git -C $R status --porcelain | head -1) $*"; $H "$@"; echo "exit $?"; } > $O/$name.txt 2>&1
  echo "$(date -u +%H:%M:%S) $name $(( $(date +%s) - at )) s, $(grep '^exit' $O/$name.txt | tail -1), $(grep -E '[0-9]+ ok, |findings|problems|the same|bad' $O/$name.txt | tail -1 | cut -c1-160)" >> $O/list.txt
}
for part in "$@"; do case $part in
touch)
  turn touch-01 node touch.mjs turn,press,arc,two,cancel,scroll,page,point,hand,back
  turn touch-02 node touch.mjs keyboard,safe,line,again,whole,rotate,names,blocks,many,leave
  turn touch-03 node touch.mjs gonePath
  turn touch-04 node touch.mjs goneWords
  turn touch-05 node touch.mjs gonePage
  turn touch-06 node touch.mjs goneFader,skip,named,lists
  turn touch-07 node touch.mjs bands,lastBand
  turn touch-08 node touch.mjs lift,ends,second,labels
  turn touch-09 node touch.mjs steps,turned
  turn touch-10 node touch.mjs flags320x568,flags320x454
  turn touch-11 node touch.mjs flags320x430,flags375x812,flags568x320
  turn touch-12 node touch.mjs answer375x812,answer375x600,answer375x599,answer375x553,answer320x568
  turn touch-13 node touch.mjs answer320x430,answer812x375,answer560x270,answer559x599,answer560x599 ;;
measure)
  turn path-1 node measure.mjs path '' pixel 375x812,375x635,375x553,390x664
  turn path-2 node measure.mjs path '' pixel 320x568,320x454,360x640,412x915
  turn path-3 node measure.mjs path '' pixel 430x932,812x375,667x331,568x320
  turn path-4 node measure.mjs path '' pixel 800x280,820x1180,1000x700
  turn words node measure.mjs words '' pixel 375x812,320x568,412x915,812x375
  turn page node measure.mjs page '' pixel 375x812,320x568,412x915,812x375
  for p in terminal cockpit scanline arcade poster narrow score modern square sharp code; do
    turn pair-$p node measure.mjs path '' $p 375x812,320x568,412x915,812x375
  done
  turn limits node measure.mjs path '' pixel limits ;;
hands)
  for p in pixel terminal cockpit scanline arcade poster narrow score modern square sharp code; do
    turn hands-$p node hands.mjs 320x568,375x812,568x320 $p
  done
  turn hands-least node hands.mjs 320x430,560x270 pixel ;;
edges)
  turn edges-1 node edges.mjs '' 375x812 pixel
  turn edges-2 node edges.mjs '' 320x430 pixel
  turn edges-3 node edges.mjs '' 568x320 pixel
  turn edges-4 node edges.mjs '' 320x568 arcade
  turn edges-5 node edges.mjs '' 412x915 narrow
  turn edges-6 node edges.mjs '' 560x270 poster
  turn numbers node numbers.mjs ;;
random)
  turn random-1 node monkey.mjs path 11 250 375x812
  turn random-2 node monkey.mjs path 12 250 320x568
  turn random-3 node monkey.mjs path 13 250 320x430
  turn random-4 node monkey.mjs path 14 250 812x375
  turn random-5 node monkey.mjs words 15 250 375x812
  turn random-6 node monkey.mjs page 16 250 375x812 ;;
wide)
  turn wide-mouse node review/wide.mjs mouse
  turn wide-more node review/wide.mjs more
  turn wide-settled node review/settled.mjs ;;
pictures) # these two take their own turns
  { echo "== $(git -C $R rev-parse --short HEAD)"; ./compare.sh; echo "exit $?"; } > $O/pictures-wide.txt 2>&1
  echo "$(date -u +%H:%M:%S) pictures-wide $(tail -2 $O/pictures-wide.txt | tr '\n' ' ')" >> $O/list.txt
  { echo "== $(git -C $R rev-parse --short HEAD)"; ./phones.sh; echo "exit $?"; } > $O/pictures-phones.txt 2>&1
  echo "$(date -u +%H:%M:%S) pictures-phones $(tail -2 $O/pictures-phones.txt | tr '\n' ' ')" >> $O/list.txt ;;
rest)
  turn guide node guide.mjs
  turn inrow node words.mjs pixel terminal cockpit scanline arcade poster narrow score modern square sharp code ;;
esac; done
echo "$(date -u +%H:%M:%S) end of $*" >> $O/list.txt
