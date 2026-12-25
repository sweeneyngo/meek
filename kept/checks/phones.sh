#!/bin/bash
# the phone's pictures, drawn by the last commit, against the ones that are committed: every one has to be the same
set -e
H=@HERE@/heavy
R=@TREE@
W=@HERE@/compare-phones
rm -rf $W; mkdir -p $W
git -C $R archive HEAD docs | tar -x -C $W
ln -s $R/ui $W/ui
mv $W/docs/style-guide/pictures $W/committed; mkdir $W/docs/style-guide/pictures
new=$(comm -13 <(git -C $R ls-tree --name-only fe8c3e7 docs/style-guide/pictures/ | xargs -n1 basename | sort) <(git -C $R ls-tree --name-only HEAD docs/style-guide/pictures/ | xargs -n1 basename | sort) | sed 's/.png//' | tr '\n' ' ')
echo "$new"
(cd $W && $H node docs/style-guide/prototype/take-pictures.mjs $new)
same=0; other=0
for n in $new; do
  a=$(ffmpeg -v error -i $W/committed/$n.png -f rawvideo -pix_fmt rgb24 - | md5sum); b=$(ffmpeg -v error -i $W/docs/style-guide/pictures/$n.png -f rawvideo -pix_fmt rgb24 - | md5sum)
  if [ "$a" != "$b" ]; then # taken with 14 others, one can slip by a line: once more, alone
    echo "again: $n"; (cd $W && $H node docs/style-guide/prototype/take-pictures.mjs $n > /dev/null)
    b=$(ffmpeg -v error -i $W/docs/style-guide/pictures/$n.png -f rawvideo -pix_fmt rgb24 - | md5sum)
  fi
  if [ "$a" = "$b" ]; then same=$((same+1)); else other=$((other+1)); echo "differs: $n $(ffmpeg -i $W/committed/$n.png -i $W/docs/style-guide/pictures/$n.png -lavfi psnr -f null - 2>&1 | grep -o 'average:[^ ]*')"; fi
done
echo "$same the same, $other not"
