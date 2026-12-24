#!/bin/sh
# Has meek read 27 real singers over a real song, and holds its numbers to the table in docs/guides/trust.md.
#   ./scripts/recordings.sh          shows the new numbers beside the old limits, and fails if one is worse
#   ./scripts/recordings.sh set      makes the new numbers the limits
#   ./scripts/recordings.sh fetch    only fetches the recordings
# They are fetched once, 67 MB, from where scripts/recordings.tsv says, and stay in target/recordings.
# If you have one already, name it: SONG=<file> or VOICES=<file> in front of the command.
set -eu
cd "$(dirname "$0")/.."
case "${1:-}" in '' | set | fetch) ;; *) sed -n '2,7s/^# //p' "$0" && exit 1 ;; esac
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

while read -r what file sha from; do
  case $what in song) own=${SONG:-} ;; voices) own=${VOICES:-} ;; *) continue ;; esac
  if [ -f "$here/$file" ] && [ "$(sum "$here/$file")" = "$sha" ]; then continue; fi
  if [ -n "$own" ]; then
    cp "$own" "$new"
  else
    echo "fetching the $what from $from"
    curl -fsSL --connect-timeout 20 --retry 4 --retry-all-errors -o "$new" "$from" ||
      stop "The $what is missing: $from can't be fetched. The site may be down, or the file has moved. Try again later, or name a copy of your own: see scripts/recordings.sh."
  fi
  [ "$(sum "$new")" = "$sha" ] ||
    stop "The $what is not the recording this test was made with: ${own:-$from} has another checksum than scripts/recordings.tsv."
  mv "$new" "$here/$file"
done <scripts/recordings.tsv
[ "${1:-}" != fetch ] || exit 0

command -v unzip >/dev/null || stop "This needs unzip."
ffmpeg -v quiet -encoders | grep -q libmp3lame || stop "This needs an ffmpeg that can write mp3s, one with libmp3lame."
[ "${1:-}" != set ] || export MEEK_SET=1
MEEK_RECORDINGS="$here" MEEK_WORK="$work" cargo test --release -p meek --test recordings -- --ignored --nocapture
