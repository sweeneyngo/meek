#!/bin/bash
# the desktop's pictures before and after my change, both taken here: every one has to be the same
set -e
H=@HERE@/heavy
R=@TREE@
W=@HERE@/compare
rm -rf $W; mkdir -p $W/before $W/after
git -C $R archive fe8c3e7 docs | tar -x -C $W/before
git -C $R archive HEAD docs | tar -x -C $W/after
ln -s $R/ui $W/before/ui; ln -s $R/ui $W/after/ui
rm -f $W/*/docs/style-guide/pictures/*
names=$(cd $R && git ls-tree --name-only fe8c3e7 docs/style-guide/pictures/ | xargs -n1 basename | sed 's/.png//' | tr '\n' ' ')
(cd $W/before && $H node docs/style-guide/prototype/take-pictures.mjs $names)
(cd $W/after && $H node docs/style-guide/prototype/take-pictures.mjs $names)
same=0; other=0
for f in $W/before/docs/style-guide/pictures/*.png; do
  n=$(basename $f); g=$W/after/docs/style-guide/pictures/$n
  a=$(ffmpeg -v error -i $f -f rawvideo -pix_fmt rgb24 - | md5sum); b=$(ffmpeg -v error -i $g -f rawvideo -pix_fmt rgb24 - | md5sum)
  if [ "$a" = "$b" ]; then same=$((same+1)); else other=$((other+1)); echo "differs: $n $(ffmpeg -i $f -i $g -lavfi psnr -f null - 2>&1 | grep -o 'average:[^ ]*')"; fi
done
echo "$same the same, $other not"
