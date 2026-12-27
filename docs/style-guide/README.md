# meek style guide

<img src="pictures/layout-bench.png" alt="The bench layout. The chain of blocks runs along the top. Below it one compressor is open with its knobs, beside the readings against the original. The song runs along the bottom.">

meek matches a cover vocal to the original's vocal. The screen should feel like equipment that is already running: dark, dense, every number in view, and nothing to read before you can start turning things.

It has two readers. Whoever has never mixed goes from three files to a finished song, and reads a plain word first, with the mixer's number in grey behind it. Whoever mixes works at the blocks, so there it is their terms and their units. Nobody has to say which one they are: the blocks are one press from the finished song, and `new song` is the same form for both.

> [!NOTE]
> [meek's page](https://ifuxyl.dev/meek/) has this look, on a phone too, but not yet everything that is drawn here. The drawings are from a prototype: it runs on a made-up song and makes no sound.

| Page | What is in it |
|---|---|
| [Components](components.md) | 46 parts, each with a picture and how to use it |
| [Layouts](layouts.md) | six screens to start from, the phone, and what gives way when room runs out |
| [Themes](themes.md) | 18 sets of five colors, and what a new one has to pass |
| [Faces](faces.md) | 12 pairs of typefaces, and what a new one has to pass |
| [Commands and keys](commands.md) | everything that can be typed |
| [Values](values.md) | every color, space, size and line by name |
| [Logo](../logo/README.md) | the star, its files, and where it goes |
| [Adding to meek](adding.md) | how blocks, readings, themes and the rest are meant to be added |

**Try it.** Open `docs/style-guide/prototype/index.html` in a browser, from a clone of this repo. There is nothing to build. It shows every part working, `index.html?screen=bench` is the whole program, and `index.html?screen=phone` is the same on a phone. It loads React from jsDelivr and the typefaces from Google Fonts.

<a href="https://ifuxyl.dev/meek/"><img src="https://ifuxyl.dev/meek/pictures/page.png" width="740" alt="The page as it is. The chain of blocks runs along the top, the reverb is open below it beside the readings, and the song runs along the bottom."></a>

**See the real parts.** They are in `ui/src/parts`, and [the parts page](https://ifuxyl.dev/meek/parts/) shows those that are done, in every theme and typeface. You can also type a drawing there.

## Five rules

1. **Two colors have a meaning.** `you` is the person's vocal and everything they set. `original` is the original singer, and everything meek would set to get there. Never use either for decoration, and never swap them.
2. **White means chosen.** Put a chosen word on an `ink` ground with `bg` text. Put a 2px `ink` outline, 2px away, around a chosen block, band or tile.
3. **Show the number, then the target.** Every control shows its value in its real unit. When meek would move it, the target stands under the value in `original`, as `→ 3.1:1`, with a mark on the control.
4. **Everything you can press, you can type.** A new button needs a command, and pressing it writes that command on the last line. Only what opens a help text or the rest of a list needs none: it changes nothing.
5. **meek suggests, the person decides.** Nothing changes until someone presses `finish`, `match`, `take it` or a target. A locked block is never touched, and every change can be undone.

## Words

- Write interface text in lower case. Titles turn themselves into capitals.
- Name controls the way a mixer does: threshold, ratio, pre-delay, make-up, send. Name readings with a plain word: evenness, punch, esses, tail. Leave out lab terms such as crest factor or spectral tilt.
- Say `you` and `original` for the two voices, and `meek` for the program. Never "we", never "AI".
- Write commands as a verb and a name: `add drive after comp.2`, `lock comp.1`, `match`. Number blocks when there are several of a kind: `comp.1`, `comp.2`.
- Put a unit on every number, after a space: `-24.6 dB`, `1.85 s`, `3.20 kHz`, `100 %`. Ratios are `4.0:1`. Times that follow the tempo are notes: `1/64`, `1/4D`. A gain above zero gets a plus.
- When a command is refused, say what works: `close: loose, close, exact`. No apology and no exclamation mark.
- Put a Japanese word (`圧縮`, `残響`) beside the English word for the same thing, in `dim`. Never let it stand alone.

## Color

- Put everything on `bg`. Use `low` only for a header inside a list, such as the top of a suggestion.
- Draw frames and title bars in `bar`, with `on-bar` for the text on them. Draw quiet lines in `line`.
- Set values in `ink`. Set labels, units and choices not in use in `dim`.
- Give one thing on the screen a `you` ground: `finish`, which then says `save`, or `take all` in review. Once the song is saved nothing has it, until you turn something. When there is no song, it is the one press that puts the files right. In the form for a new song it is the file that is missing, then `finish`. A question about a file has several answers, and none of them has it. Where meek can't finish songs, as in the demo, it is `match`. The only others are the small buttons in the readings that add a missing block.
- There is no color for errors or success. A refused command starts with `!`. A finished match turns the score from `you` to `ink`.
- Keep every pair of text and ground at 4.5:1 or more, in every theme. [Themes](themes.md) has the checks.

## Type

- Use two faces. The title face is for pane titles, block names and meek's own name, always in capitals. The text face is for everything else.
- Use the title face at 1, 1.5 and 2 times `title-size`, and the text face at 1 and 1.5 times `text-size`. Pixel faces blur at sizes in between. Only the match flash is larger, at 6 times.
- Keep numbers the same width (`tabular-nums`) and ligatures off, so columns line up and `->` stays two characters.
- Never add letter spacing, italics or underlines, and never use bold inside text. Use `ink` against `dim` for weight.

## Shape and space

- Draw every border, outline and rule `edge` wide. Keep corners square. Blocks, bands and tiles have one cut corner, bottom right: `cut` outside, `cut-inside` inside.
- Give a list you pick from a heavy top edge, `menu-top`.
- Leave `space-8` between panes and `space-10` inside them. Make anything you press `control` high, or `title-bar` high in a title bar. On a phone, let a press count over `thumb` both ways, and draw it no larger.
- Use no shadow, glow, blur or gradient. Frames show what is in front.
- Fill the screen. When a pane has room left, make its picture larger instead of adding padding. When it has too little, drop the Japanese words first, then the explanations, and never a number.

## Pictures and icons

- Draw everything with `Picture`: square dots, hard edges, shades woven from dots.
- In every picture, `you` is a filled shape, `original` is a line over it, `ink` is what the block does, and `line` is the grid.
- The star is [the logo](../logo/README.md). In a screen it stands once, beside meek's name, and never for anything else.
- There are three icons, on a 10-dot grid: open to the right, open below, close. For anything else, write the word. No emoji.
- Four signs come from the text face: `▼` opens a list, `→` goes from now to the target, `錠` is locked, `+` adds a block.

## Motion

- Move things only when the person or meek moves them. During a match each knob turns to its new place in about half a second, one block after another.
- Show the result of a match across the screen for 1.1 seconds, then take it away.
- Don't fade, slide or ease menus, panes or hover states. With `prefers-reduced-motion`, everything jumps and the cursor stops blinking.

## States

| State | Look |
|---|---|
| Pointer over it, or a thumb on it | 2px line inside its edge, in its own text color |
| Keyboard focus | 2px `ink` outline, 1px away. Around the outline, if it is chosen too |
| Chosen | `ink` ground with `bg` text, or a 2px `ink` outline |
| Off | Frame and picture in `line`, name in `ink`, empty square |
| No file yet, or a wrong one | The title bar on `bg` with `ink`, as on a block that is off |
| Locked | `錠` beside the name, no target marks |
| Being dragged | 35 % strength where it was, and the place it would land in `you` |
| Close enough | `ink` where it was `you` |
| Left alone on purpose | 40 % strength, 60 % for a band. A reading, and what meek leaves of the tone, in `dim` |

## Reach

- Everything works with the keyboard: arrow keys turn a knob, `[` and `]` change block, `/` opens the last line.
- Never let color carry something alone. Yours is always on the left or below, the original's on the right or above, and both have a heading.
- Give every picture a sentence that says what it shows.
- Under 1080 pixels wide, there is one pane at a time, as [on a phone](layouts.md#on-a-phone). The smallest screen is 320 by 430 pixels, or 560 by 270 lying down.

## Changing this guide

- Change the part in `prototype/`, then the words about it here.
- `node docs/style-guide/prototype/check.mjs` tells you if a text can't be read in some theme, or if `tokens.json` or `themes.md` no longer match `prototype/look.js`.
- `node docs/style-guide/prototype/take-pictures.mjs` takes the pictures in `pictures/` again. It needs `pnpm -C ui install`, Chrome and ffmpeg. The pictures of parts that are built can be [a few lines](../drawings/README.md) instead, and GitHub draws those.
