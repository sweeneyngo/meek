# How does meek work on a phone?

Decided on 24 December 2026.

**Pick:** one pane at a time, and the chain is the way from one to the next. It runs along the bottom as you would type it, `vocal | eq | comp > verb > echo | fader = mix`, and every word is a place to go.

<img src="../style-guide/pictures/phone-path.png" alt="The picked way, on five phones: adding a vocal, the chain, one open compressor with its knobs, the readings, and the song. The chain runs along the bottom of each as one line of text, with the place you are at in white.">

These are drawings with a made-up song. The picked one is built: open [the new page](https://ifuxyl.dev/meek/new.html) on a phone or in a small window. To try the drawing, open `docs/style-guide/prototype/index.html?screen=phone` from a clone of this repo. Until meek [works without an install](order.md), a real phone can only open the demo song.

## Options

All three have the same panes and the same knobs. They differ in how you get from one pane to the next.

| Way | What it was | Why not |
|---|---|---|
| **Along the chain** | one line with your vocal, every block and the mix | Picked. |
| A word for every pane | `vocal chain block readings song DAW` along the bottom, as in most apps | You mostly go from block to block. Here that takes two presses, by way of the chain, and one word is only for getting there. |
| One long page | every pane below the one before, and a block opens in its place in the chain | With a block open it is four to six screens long. It has to scroll under your thumb, so a knob can only turn sideways. |

**A word for every pane**

<img src="../style-guide/pictures/phone-words.png" alt="The same five steps, with six words along the bottom instead of the chain: vocal, chain, block, readings, song and DAW.">

**One long page**

<img src="../style-guide/pictures/phone-page.png" alt="The same five steps on one long page. The compressor is open between the rows of the chain.">

## Why

- **It is one press from any block to any other.** That is what you do most on the way to a match.
- **It is always clear what a block is part of.** The order of the chain stays in view while you turn a knob, and a block that is off is struck through.
- **You know it already.** It is the chain as you type it, and as the [`focus` layout](../style-guide/layouts.md#focus) shows it.
- **Nothing scrolls under a thumb.** All eight knobs of a compressor fit under its picture, so a thumb on a knob can turn it either way. On the smallest phones two of them are behind `more`, or five while the browser shows its bars.

## What it costs

- A long chain is wider than a phone. From about six blocks on, you push the line sideways to get to the far end.
- `readings` and `in your DAW` have no word of their own. They are behind `mix`.
- You see one pane at a time. Turning a knob moves the score and the word beside its block, but the reading it moves is two presses away.
- The page never scrolls, so a browser never makes its bars smaller. On a phone 812 pixels high they take about 180, and that leaves 115 of 292 for the picture of a compressor.
- Routes, suggestions, the patch file, a block's own file and the table of what you end up changing have no place on a phone yet.
- There is a second way to lay out every pane. Each screen that is built from here on has to be built for both.

## Where the last line goes

To the very bottom, with `undo` beside it, because it is needed least by a thumb. On a screen lower than 600 pixels it goes away. `undo`, `redo` and `type a command` are then in the list under the title, where they always are. What you type still gets its answer there, over the lower edge of the pane until the next press.

Pressing the number of a knob opens it too, with the command filled in. It then stands right above the phone's own keyboard, and of the block only the picture and that knob stay.

## Picking another one

All three are in the prototype, and one word says which one is meant: `PICK` at the top of `docs/style-guide/prototype/phone.js`. The panes, the knobs and the sizes stay the same. After changing the word, take the `phone-` pictures again, and swap the rows above and the line about the chain in [the layouts](../style-guide/layouts.md#on-a-phone).
