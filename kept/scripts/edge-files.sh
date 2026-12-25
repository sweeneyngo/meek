#!/bin/bash
# Awkward files made from the demo song, for edge.sh.
D=/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95/target/demo
E=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original/edge
f() { ffmpeg -v error -y "$@"; }
PCM="-c:a pcm_f32le"
f -i $D/original.wav -t 24 $PCM $E/verse-full.wav
f -i $D/voice.wav -t 24 $PCM $E/verse-voice.wav
f -i $D/inst.wav -t 40 $PCM $E/short-off.wav
f -i $D/original.wav -ss 10 -t 2 $PCM $E/two-full.wav
f -i $D/inst.wav -ss 10 -t 2 $PCM $E/two-off.wav
f -i $D/voice.wav -ss 10 -t 2 $PCM $E/two-voice.wav
# A voice that hardly rests: the singer and the same singer later, twice.
f -i $D/voice.wav -filter_complex "[0]asplit=3[a][b][c];[b]adelay=2300|2300[d];[c]adelay=4700|4700[e];[a][d][e]amix=inputs=3:normalize=0:duration=first" $PCM $E/busy-voice.wav
f -i $D/inst.wav -i $E/busy-voice.wav -filter_complex "[0][1]amix=inputs=2:normalize=0:duration=first" $PCM $E/busy-full.wav
# Very loud: 12 dB into a limiter.
f -i $D/original.wav -af "volume=12dB,alimiter=limit=0.89:attack=5:release=50:level=false" $PCM $E/hot-full.wav
f -i $D/inst.wav -af "volume=12dB,alimiter=limit=0.89:attack=5:release=50:level=false" $PCM $E/hot-off.wav
f -i $D/voice.wav -af "volume=12dB" $PCM $E/hot-voice.wav
for s in original inst; do f -i $D/$s.wav -ar 44100 -c:a libmp3lame -b:a 128k $E/$s-128.mp3; done
f -i $D/original.wav -ac 1 $PCM $E/mono-full.wav
f -i $D/inst.wav -ac 1 $PCM $E/mono-off.wav
f -f lavfi -i anullsrc=r=48000:cl=stereo -t 72 $PCM $E/silence.wav
f -f lavfi -i anoisesrc=r=48000:a=0.2:d=72 -ac 2 $PCM $E/noise.wav
echo "this is not sound" > $E/words.wav
: > $E/empty.wav
head -c 2000000 $D/original.wav > $E/cut-off.wav
