# Guides

Both are on one page, [ifuxyl.dev/meek/guides](https://ifuxyl.dev/meek/guides/), and it is rebuilt on every push to `master`.

| Guide | Answers | Made from |
|---|---|---|
| [How meek works](https://ifuxyl.dev/meek/guides/#how) | Where do the numbers come from? | the demo song, taken apart by meek itself |
| [Map of the code](map.md) | Where do I change this? | the source, and the words in `map.md` |

No picture is drawn by hand and no number is typed in, so a guide can't fall behind the code without someone noticing.

## Changing one

- **The map.** Change the words in `map.md`. `node docs/guides/code.mjs` says where they and the code disagree: a file nobody described, a function that is gone, a step nothing leads to, an arrow missing from the chart.
- **How meek works.** `song.mjs` decides what it shows, and `how.js` draws it. If core starts to set its units in another order, `make.mjs` stops and says so.
- **The look** is the [style guide](../style-guide/README.md)'s own. `guides.css` only adds what it doesn't have.

To see it:

```sh
./scripts/demo.sh && ./scripts/wasm.sh
node docs/guides/make.mjs target/site
python3 -m http.server -d target/site    # then open http://127.0.0.1:8000/guides/
```

GitHub does the same for every pull request. It then opens the page in Chrome at three widths, presses everything, and keeps the page and pictures of it as `guides` under the run's artifacts. To do that here, run `node docs/guides/check.mjs target/site target/guide-pictures`.

`apart.png` is the picture in meek's README. Copy the new one from `target/guide-pictures` when the demo song changes.
