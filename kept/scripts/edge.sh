#!/bin/bash
# What master and the worktree say about awkward files: name, --full, --inst, the vocal to check.
W=/home/user/meek/.claude/worktrees/agent-ab53fe66ce9b61f95; D=$W/target/demo
LAB=/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original; E=$LAB/edge
try() {
  echo "=== $1"
  for v in master mine; do
    bin=$W/target/release/meek; [ $v = master ] && bin=$LAB/master-repo/target/release/meek
    export MEEK_HOME=$(mktemp -d -p $LAB)
    said=$($bin reference s --full $2 --inst $3 2>&1); code=$?
    echo "$v ($code): $(echo "$said" | cut -c1-230 | head -3)"
    if [ $code = 0 ]; then
      out=$($bin check s --vocal $4 2>&1); code=$?
      if [ $code = 0 ]; then
        echo "$out" > $E/$v-${1// /-}.txt
        echo "$out" | grep -E "^  [A-Z].*(raise|lower|swing more|compressed|pokes|buried|duller|brighter|dry:|wetter|less reverb|shorter|longer|wide|narrow|mono|EQ|tail)" | grep -vE "  ok$|bleedy|can't measure|n/a" | cut -c1-150 | sed 's/^/      /'
        echo "$out" | grep -iE "^Delay|rides to apply|^    (bell|high shelf|low shelf|high-pass)" | cut -c1-170 | sed 's/^/      /'
      else echo "    check ($code): $(echo "$out" | cut -c1-230 | head -3)"; fi
    fi
    rm -rf "$MEEK_HOME"
  done
}
try "first verse, whole off-vocal" $E/verse-full.wav $D/inst.wav $E/verse-voice.wav
try "the off-vocal stops early" $D/original.wav $E/short-off.wav $D/voice.wav
try "two seconds" $E/two-full.wav $E/two-off.wav $E/two-voice.wav
try "hardly any rests" $E/busy-full.wav $D/inst.wav $E/busy-voice.wav
try "very loud" $E/hot-full.wav $E/hot-off.wav $E/hot-voice.wav
try "two 128k mp3s" $E/original-128.mp3 $E/inst-128.mp3 $D/voice.wav
try "mono" $E/mono-full.wav $E/mono-off.wav $D/voice.wav
try "the off-vocal twice" $D/inst.wav $D/inst.wav $D/voice.wav
try "a silent off-vocal" $D/original.wav $E/silence.wav $D/voice.wav
try "a silent song" $E/silence.wav $D/inst.wav $D/voice.wav
try "another song's off-vocal" $D/original.wav $E/noise.wav $D/voice.wav
try "words" $E/words.wav $D/inst.wav $D/voice.wav
try "an empty file" $E/empty.wav $D/inst.wav $D/voice.wav
try "a file cut off" $E/cut-off.wav $D/inst.wav $D/voice.wav
