# Drawings

Pictures of meek's new look, each written as a few lines. GitHub draws them with the real parts, for every pull request and after every merge, so they can't go out of date.

```
row
  pane against the original
    picture words
    words hear original [you] dry
  pane add a block
    menu blocks: comp evens out words, [deess] softens s and t
```

**To make one**

1. Draw it on [the parts page](https://ifuxyl.dev/meek/parts/). Type the lines, or change the drawing by hand and the lines follow.
2. Press **copy lines**. On GitHub, open this folder, choose **Add file**, then **Create new file**, and paste them. Call it `<name>.txt`, without spaces.
3. Show it anywhere with `![what it shows](https://ifuxyl.dev/meek/pictures/<name>.png)`.

The picture is there a few minutes after the pull request is merged. Until then it is in the pull request's own copy, at `https://ifuxyl.dev/meek/try/<number>/pictures/<name>.png`. If a line can't be drawn, the check called `site` fails and says which one.

[pictures.mjs](../../scripts/pictures.mjs) also takes the pictures of the site itself: `page`, `new`, `apart`, `ears`, `daw` and `trust`. And it takes `banner` and `link`, which are [the logo](../logo/README.md) on red.

## Still taken by hand

These stay in [the style guide's pictures](../style-guide/pictures), because only [its prototype](../style-guide/prototype/index.html) can draw all of what they show. `take-pictures.mjs` beside it takes them. One moves here once what it waits for is built.

| Pictures | Wait for |
|---|---|
| `layout-bench`, `layout-focus`, `layout-review`, `layout-console` | [those layouts](https://github.com/sweeneyngo/meek/issues/39) |
| `layout-library`, `layout-look` | those two layouts |
| `phone-path`, `phone-words`, `phone-page`, `phone-mix`, `phone-block`, `phone-add`, `phone-small`, `phone-lying`, `phone-typing` | a phone in `pictures.mjs`. [The new page](https://ifuxyl.dev/meek/new.html) has one now |
| `Top`, `OpenBlock`, `InHand`, `Path`, `Deck` | a few lines each. The parts are there now |
| `ColorRow`, `Lamps`, `Layout`, `LayoutMap`, `Flash`, `Stepper`, `Meter`, `Split`, `Pipe`, `BlockTile`, `Suggestion`, `Rows`, `Listing`, `Pairs`, `Heat`, `Log` | these parts |
| `Pane` | its list of kinds and its buttons, with [the layouts](https://github.com/sweeneyngo/meek/issues/39) |
| `Menu` | actions in two columns. `Top` has a list of its own for that |
| `Words` | several words chosen at once |
| `Chain` | adding a block with `+` and dragging one, in [the work on your own chain](https://github.com/sweeneyngo/meek/milestone/10) |
| `Steps` | lanes, a split and adding a block, in that work |
| `Block`, `BlockInfo` | locking a block, and a drive, in that work |
| `Editor` | the knobs and kinds meek doesn't have yet, and more to do with a block, in that work |
| `Song` | a level for each part of a song, in that work |
| `Knob` | a value that follows the tempo |
| `Band` | a band you can remove, switch off or make dynamic |
| `Button` | a `button` line that can draw a bare one |
| `Plot` | a `plot` line that can draw points and flags |
