#!/bin/sh
# Has meek read 27 real singers over a real song, and holds its numbers to the table in tests/contracts/trust.txt.
#   ./scripts/recordings.sh          shows the new numbers beside the old limits, and fails if one is worse
#   ./scripts/recordings.sh set      makes the new numbers the limits
#   ./scripts/recordings.sh fetch    only fetches the recordings
# They are fetched once, 67 MB, from where scripts/recordings.tsv says, and stay in target/recordings.
# If you have one already, name it: SONG=<file> or VOICES=<file> in front of the command.
set -eu
cd "$(dirname "$0")/.."
case "${1:-}" in
  '' | set | fetch) ;;
  *)
    sed -n '2,7s/^# //p' scripts/recordings.sh
    exit 1
    ;;
esac
here="$PWD/target/recordings"
# Of this run only, so that two at once don't write into each other's files.
new="$here/new.$$" work="$here/mixes.$$"
trap 'rm -rf "$new" "$work"' EXIT
trap 'exit 1' HUP INT TERM
mkdir -p "$here"

# Nobody should look for a mistake in meek because a site is down. GitHub shows this beside the run.
stop() {
  [ -z "${GITHUB_ACTIONS:-}" ] || echo "::error title=Not a mistake in meek::$1"
  echo "$1" >&2
  exit 1
}
sum() { shasum -a 256 "$1" | cut -d ' ' -f 1; }

# fetch <what> <your own copy, or nothing>
fetch() {
  what=$1 own=$2
  # shellcheck disable=SC2046 # its four parts are what this wants
  set -- $(awk -v what="$what" '$1 == what' scripts/recordings.tsv)
  [ $# = 4 ] && [ ${#3} = 64 ] || stop "scripts/recordings.tsv needs one line for the $what, with a file, its checksum and an address."
  file=$2 sha=$3 from=$4
  if [ -f "$here/$file" ] && [ "$(sum "$here/$file")" = "$sha" ]; then return; fi
  if [ -n "$own" ]; then
    cp "$own" "$new"
  else
    echo "fetching the $what from $from"
    # It gives up when nothing comes for half a minute, or not all of it within ten.
    curl -fsSL --connect-timeout 20 --speed-limit 1000 --speed-time 30 --max-time 600 \
      --retry 4 --retry-all-errors --retry-max-time 300 -o "$new" "$from" ||
      stop "Can't fetch the $what from $from. The site may be down, or the file has moved. Try again later, or name a copy of your own: see scripts/recordings.sh."
  fi
  [ "$(sum "$new")" = "$sha" ] ||
    stop "${own:-$from} is not the recording this test was made with. Its checksum is not the one in scripts/recordings.tsv."
  mv "$new" "$here/$file"
}
fetch song "${SONG:-}"
fetch voices "${VOICES:-}"
[ "${1:-}" != fetch ] || exit 0

command -v unzip >/dev/null || stop "This needs unzip."
ffmpeg -v quiet -encoders | grep -q libmp3lame || stop "This needs an ffmpeg that can write mp3s, one with libmp3lame."
[ "${1:-}" != set ] || export MEEK_SET=1
MEEK_RECORDINGS="$here" MEEK_WORK="$work" cargo test --release -p meek --test recordings -- --ignored --nocapture
