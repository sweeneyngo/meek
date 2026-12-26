---
name: verify
description: "Prove that a change to meek works: run the tests for what it touches, then use the real thing (the command, the server or the page in Chrome) and try to break it. Use before committing a change to code, not for words alone."
---

# Check a change to meek

Run everything from the top of the repo. Do the first part for every change, then the parts for what you touched. If something doesn't build or start, stop there and give the error.

## Every change

About three minutes once meek has been built, most of it `cargo test`.

```sh
node docs/guides/map.mjs && node docs/guides/ears.mjs && node docs/guides/trust.mjs
node docs/logo/make.mjs --check && node --test scripts/copies.test.mjs
./scripts/wasm.sh
pnpm -C ui install --frozen-lockfile && pnpm -C ui lint && pnpm -C ui test && pnpm -C ui build
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

If you changed a rule, take it out again for a moment: a test has to fail. Then add that break to `scripts/mutants.tsv` or `scripts/ui-mutants.json`. `./scripts/mutants.sh "<its name>"` runs only that one. GitHub runs those that your pull request could let through, and all of them every Monday.

## Listening and solving: `crates/core`, `crates/web`

```sh
./scripts/demo.sh                     # the demo song, measured by your version. About two minutes
cargo build --release -p meek
export MEEK_HOME=$(mktemp -d)         # never the person's own songs
target/release/meek reference demo --full target/demo/original.wav --inst target/demo/inst.wav
target/release/meek check demo --vocal target/demo/voice.wav
target/release/meek check demo --vocal target/demo/vocal.wav
target/release/meek finish demo --vocal target/demo/vocal.wav --out $MEEK_HOME/song.wav
```

`voice.wav` is the original's own voice, so no line of its report may ask for a change. `vocal.wav` is too quiet, dry, mono and without the original's delay, and its report has to say all four. The finished song has to be as loud as the original, or say that it isn't, with no peak over -1 dB, says ffmpeg's `ebur128=peak=true`. Compare both reports with the ones from `master`. Every difference has to be one you meant.

`./scripts/recordings.sh` has 27 singers over a real song, and holds meek to the table in `trust.md`. GitHub runs it by itself for a change in core, so you only need it here when that run is red. It takes about two minutes and 7 GB of memory, needs `unzip` and an ffmpeg that can write mp3s, and fetches 67 MB the first time. `./scripts/recordings.sh set` makes the new numbers the limits, so it is only for a change that is meant to move them.

## The command and the server: `crates/cli`

With the same `MEEK_HOME` and its demo song:

```sh
target/release/meek serve --port 7979 &
curl -s http://127.0.0.1:7979/api/songs                                              # lists demo
curl -s -H 'Host: evil.example' http://127.0.0.1:7979/api/songs                      # refused
curl -s -X POST -H 'Origin: http://evil.example' -d '{}' http://127.0.0.1:7979/api/songs/demo/check   # refused
curl -s http://127.0.0.1:7979/api/songs/..%2Fetc                                     # not a usable name
```

Then go through what you changed the way the page does. Stop the server when you are done.

## The page: `ui`

```sh
[ -d ui/public/demo ] || ./scripts/demo.sh
VITE_DEMO=1 pnpm -C ui build && node scripts/page-check.mjs ui/dist target/pictures/page
pnpm -C ui build:parts && node scripts/parts-check.mjs ui/dist-parts target/pictures/parts
pnpm -C ui build                      # the real page again: the program has ui/dist inside
```

Both checks open Chrome at five widths and press everything. Under 1080px, `page-check.mjs` goes around with real touches. `thumb.mjs`, which it uses for that, also walks from an empty meek to a match: its first lines say how. They notice what is broken, not what is ugly, so look at the pictures they leave in `target/pictures`.

## The guides: `docs/guides`

```sh
[ -d target/demo ] || ./scripts/demo.sh
node docs/guides/make.mjs target/site && node docs/guides/check.mjs target/site target/guide-pictures
```

## Try to break it

Pick the ones your change could reach:

- a file that isn't sound, an upload that stops halfway, a render without a voice in it
- a take of only the first verse, a voice with hardly any rests, a very loud master, a 128k mp3
- a song name with a space, `/`, `..` or Japanese in it
- another song picked while one is still being checked, the same button twice, a reload while it plays
- only the keyboard, 320 px wide, reduced motion

## Say what you did

Name what you ran and what it showed, with numbers. Then name what you didn't check. A pull request has both, under **How it was checked** and **Not checked**.
