# Guides

Start with [AA session preparation](prepare.md) for the two-file CLI. The five hosted guides below describe the v0 reference workflow.

All five are on one page, [ifuxyl.dev/meek/guides](https://ifuxyl.dev/meek/guides/), and it is rebuilt on every push to `master`.

| Guide | Answers | Made from |
|---|---|---|
| [How meek works](https://ifuxyl.dev/meek/guides/#how) | Where do the numbers come from? | the demo song, taken apart by meek itself |
| [What meek hears](ears.md) | What does it listen to when it says Dry? | the words in `ears.md`, core's own readings, and the demo song |
| [In your DAW](https://ifuxyl.dev/meek/guides/#daw) | What do I type into ReaComp? | the code of meek's own page |
| [How far to trust it](trust.md) | When is it wrong? | meek itself, given seven kinds of files and ten mixes at every build, and real recordings twice a week |
| [Map of the code](map.md) | Where do I change this? | the source, and the words in `map.md` |

No picture is drawn by hand, and the demo song's numbers and sounds come from a run of meek. The sentences are written by hand. `ears.mjs`, `trust.mjs` and `map.mjs` notice when a word on a block, a file, a name or most of the numbers in them no longer match the code, but not when the sentence around them is no longer true.

## Changing one

A guide has up to three files: `x.md` has its words, `x.mjs` holds them against the code and makes its data, and `x.js` draws it.

- **What meek hears.** Change the words in `ears.md`. `node docs/guides/ears.mjs` says where they and the code disagree: a number that core has changed, a word on a block or a tip that the page doesn't use, or a reading nobody described.
- **The map.** Change the words in `map.md`. `node docs/guides/map.mjs` says where they and the code disagree: a file nobody described, a function that is gone, a step nothing leads to, an arrow missing from the chart.
- **In your DAW.** The names and numbers are the page's own, one file for each kind of block in `ui/src/kinds`, so change them there. `daw.js` only has the tips and the pictures.
- **How far to trust it.** `try-files.mjs` has the kinds of files and `chains.mjs` the mixes. Every build tries them all. GitHub then fails the `site` check if the tables in `trust.md` no longer say what it measured, and prints the new rows to paste. The table of real recordings has a test of its own: `./scripts/recordings.sh set` writes new numbers into it.
- **How meek works.** `how.mjs` decides what it shows. If core's recipe no longer comes out like the guide's steps, `make.mjs` stops and says so.
- **The look** is the [style guide](../style-guide/README.md)'s own. `guides.css` only adds what it doesn't have.

To see it:

```sh
./scripts/demo.sh && ./scripts/wasm.sh
node docs/guides/make.mjs target/site
python3 -m http.server -d target/site    # then open http://127.0.0.1:8000/guides/
```

GitHub does the same for every pull request, and puts a link to that copy on it, unless it comes from a fork. It also opens the page in Chrome at eight widths, presses everything, and keeps pictures of it as `pictures-guides` under the run's artifacts. After a merge, the files that passed are the ones that go up. To check the page here, run `node docs/guides/check.mjs target/site target/guide-pictures`.

The pictures in meek's README, `ears.md` and `trust.md` are not in the repo. `scripts/pictures.mjs` takes them from the built site every time, and they go online with it, under `pictures/`.
