#!/bin/bash
# row.sh <name> <WxH> <query>...   the screens side by side in out/<name>.png
name=$1; size=$2; shift 2
cd @HERE@
rm -f out/$name-*.png
node shot.mjs out/$name $size "$@" || exit 1
n=$#; in=(); for ((i=0;i<n;i++)); do in+=(-i out/$name-$i.png); done
if [ $n -gt 1 ]; then ffmpeg -v error -y "${in[@]}" -filter_complex "$(for ((i=0;i<n;i++)); do printf "[$i]pad=iw+16:ih:0:0:gray[p$i];"; done)$(for ((i=0;i<n;i++)); do printf "[p$i]"; done)hstack=inputs=$n" out/$name.png; else cp out/$name-0.png out/$name.png; fi
echo "out/$name.png"
