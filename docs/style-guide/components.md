# Components

Everything on this page works in `prototype/index.html`. What each part takes is in [`prototype/meek.d.ts`](prototype/meek.d.ts).

[Screens](#screens) · [Look](#look) · [Frames](#frames) · [Small controls](#small-controls) · [Chain](#chain) · [One block](#one-block) · [Against the original](#against-the-original) · [A new song](#a-new-song) · [Song and commands](#song-and-commands) · [On a phone](#on-a-phone)

## Screens

### Workbench

<img src="pictures/layout-bench.png" alt="The whole program on a made-up song. Everything works: turn, drag, type, press m to match.">

Meek itself, put together from every other component here and running on a made-up song, without sound.

Use it to try an idea in the real screen before drawing it anywhere else, and to check that a change to one component still sits right beside the others.

- `layout` is `bench`, `focus`, `review`, `console`, `library` or `look`. `route` is the kind of chain it opens with: `simple`, `serial`, `parallel` or `vintage`.
- `look` sets how it opens: `{ scheme: 'amber', pair: 'terminal', dither: 'dots', cell: 2, scan: false }`. Leave it out and it follows the page's theme.
- `run` is a list of commands to run first, such as `['match', 'lock comp.1']`.
- It needs at least 1080 by 640 pixels. Where there is less, use `Phone`.
- To show one live part on its own, use `Meek.useMeek()` for the data and `Meek.content` for the pane, as most examples in `prototype/examples.js` do.

### Phone

<img src="pictures/phone-block.png" alt="Three phones, each with one block open: an EQ, a reverb, and a compressor with the list of what can be done with it.">

Meek on a phone, on the same made-up song. It shows one pane at a time.

Use it as you use `Workbench`, for ideas that have to work with a thumb. [On a phone](layouts.md#on-a-phone) says what goes where.

- `place` is what it opens with: `vocal`, `chain`, `block`, `readings`, `daw`, `song`, `songs`, `add`, `new` or `look`. `vocal` is `none`, `busy`, `wrong` or `there`.
- `route`, `sel`, `run` and `look` are the same as in `Workbench`. `open` begins with the list under the title, and `type` with a command in the last line.
- `way` is how you get from one pane to the next: `path`, `words` or `page`. meek goes by [`path`](../decisions/phone.md).
- It fills the window. `size` makes a small one, such as `[375, 812]`, and `safe` is what the phone keeps for itself at its top, sides and bottom.

## Look

### Look

<img src="https://ifuxyl.dev/meek/pictures/Look.png" width="740" alt="The same pane in six themes and six pairs of faces.">

Sets the colors, the faces and the texture of pictures for everything inside it.

Wrap every screen in one. All other components read their colors and faces from the nearest `Look`, or from the page if there is none.

- `theme` is a name from `Meek.THEMES`, or a list of four or five colors: screen, text, you, original and, if you like, frames. The other four colors are worked out from those.
- `faces` is a pair from `Meek.PAIRS`, such as `terminal`, or two face names: `['silkscreen', 'vt323']`.
- `dither` is what pictures are woven from: `bayer`, `dots`, `lines` or `noise`. `dots` is the size of a dot in pixels, 2 to 5. `scan` lays thin dark lines over everything.
- Put one `Look` inside another to show two themes side by side. Don't set token values on single components.

### ThemeTile

<img src="https://ifuxyl.dev/meek/pictures/ThemeTile.png" width="740" alt="A theme, painted in its own colors. Press one to see it here.">

A theme shown in its own screen, text, frame, you and original colors, so nobody has to guess from a name.

- `name` is enough for a theme in `Meek.THEMES`. For a new one, pass `colors` from `Meek.theme(screen, text, you, original, frames)`.
- Use `onOver` and `onOut` to try a theme on the whole screen while the pointer rests on it, and `onPick` to keep it.
- Set them in a grid with 6px gaps. Don't sort them by color: the order in `Meek.THEMES` puts unlike themes next to each other.

### TypeTile

<img src="https://ifuxyl.dev/meek/pictures/TypeTile.png" width="740" alt="A pair of faces, shown on a title bar and a reading.">

A title face and a text face shown the way they will be used: on a title bar, and on a reading with a minus, a point and a colon.

- `name` is enough for a pair in `Meek.PAIRS`. For another, pass `faces` with two names from `Meek.FACES`.
- Keep the sample `-24.6 dB` and `4:1`. Those are the characters weak faces get wrong.

### ColorRow

<img src="pictures/ColorRow.png" width="740" alt="One color of a theme: pick it, type it, see if it can be read.">

One of the five colors of a theme, with its value and how well it reads.

- `note` is the contrast with what the color sits on, as `5.8:1`. Get it from `Meek.contrast(a, b)`.
- Set `dim` when that is under 4.5. The note turns into a `fix` button: move the color with `Meek.readable(color, on)`, which keeps the hue.
- Set `alike` on the original's color when `Meek.apart(you, original)` is under 0.12: the two voices would look the same.

### Lamps

<img src="pictures/Lamps.png" width="740" alt="Pick a color from a board of small lamps.">

A color picker made of lamps: hue from left to right, light to dark downwards, and a strip below for how strong the color is.

- `color` is `{ h, s, l }`. Convert with `Meek.toHsl('#ff4a14')` and `Meek.fromHsl(color)`.
- `onPick` runs while the pointer moves, so the screen can change along with it. The arrow keys work on both parts.
- Keep it at least 96px high, beside the `ColorRow`s it changes.

### Picture

<img src="https://ifuxyl.dev/meek/pictures/Picture.png" width="740" alt="A drawing made of square dots. Everything meek draws goes through this.">

A drawing made of square dots, for every curve, meter and waveform.

Give it `paint`, a function that gets a small screen to draw on. The screen is `s.w` by `s.h` dots, and colors are token names: `you`, `original`, `ink`, `dim`, `line`.

- `s.dot(x, y, 'ink')` lights one dot. `s.tone(x, y, 0.4, 'you')` lights it if 0.4 is enough at that spot, which is how shades are woven.
- `s.box(x, y, w, h, 'you', 0.6)` fills a box. `s.line(heights, 'original', 1)` draws a line from one height per column. `s.row(y, 'line', 6)` and `s.dots(x, 'line', 3)` draw dotted lines across and down.
- Ready-made ones are in `Meek.paint`: `tone`, `words`, `time`, `song`, `stamp` and `takes`.
- Give it a height with CSS and a `label` that says what it shows. Leave the label out only when the same thing is written next to it.
- In every picture, `you` is a filled shape, `original` is a line over it, `ink` is what the block does and `line` is the grid. Don't draw text in it, and don't use smooth SVG or CSS shapes beside it.

## Frames

### Pane

<img src="pictures/Pane.png" width="740" alt="A frame with a title bar. Everything on a screen lives in one.">

A 2px frame with a title bar, holding one thing.

- With `kinds`, the title is a list and the pane can become any other kind. `onRight`, `onDown` and `onClose` add the three buttons.
- What a pick from that list does can be typed too: `show console for close up`. `block` goes by the open block's name, and `close up` says which part it shows.
- What goes inside fills the pane and scrolls by itself. Give the pane a `height`, or let `Layout` size it.
- `bare` hides the frame and the bar. Use it only when one thing has the whole screen, as in the focus layout.
- Name a pane by what it shows, in one to three words, lower case: `chain`, `against the original`. Never put a pane inside a pane.

### Layout

<img src="pictures/Layout.png" width="740" alt="Rows of columns of panes, with edges you can drag.">

Places panes in rows and columns, 8px apart, with an edge between each two that can be dragged.

- `rows` is a list of `{ flex, cols }`, each column `{ flex, panes, pull }`, each pane `{ id, flex, pull }`. The child is a function that gets a pane and returns what to draw.
- Give the chain and the song a fixed height and let the row between them take the rest.
- An edge can be reached with the keyboard, and the arrow keys move it. No pane gets lower than 84px or narrower than 180px.
- A layout is written as one line: `chain; block | against the original, close up; song`. A number in front of a column or behind a pane is its share: `1.2: suggestions | 1.75: block`.
- Start from one of the six in `Meek.LAYOUTS`. The section "Layouts" says what each is for.

### LayoutMap

<img src="pictures/LayoutMap.png" width="740" alt="The six layouts, drawn small.">

A layout drawn small, with the name of each pane in its place and at its share of the screen.

- `name` is one of `Meek.LAYOUTS`. Use it in guides and in a list of layouts to choose from. For the working screen, use `Workbench`.

### Menu

<img src="pictures/Menu.png" width="740" alt="A boxed list. The heavy top edge says: pick one.">

A boxed list with a heavy top edge, for choices, for actions and for anything that opens over the screen.

- `items` are `{ label, on, accent, about, jp, onPick }`. Items with `on` set are choices, and the chosen one gets an `ink` ground.
- Items with `about` get a line of explanation. Set `first` to the width of the first column, such as `8ch`.
- `columns: 2` is for actions on the thing beside it. Put the main one first with `accent`.
- Rows are 25 to 28px high. Use 25 inside an editor and 28 for a list that opens over the screen. On a phone, use `thumb`.
- Don't nest menus. A second question is a second command.

### CommandLine

<img src="https://ifuxyl.dev/meek/pictures/CommandLine.png" width="740" alt="The last line of the screen, three times. Open, with a list of what fits. Closed, with what just happened and a few keys. And after a command that was refused, with what works instead.">

The strip along the bottom. Closed, it shows the last thing that happened as a command, with keys worth knowing. Open, it takes a command and lists what fits.

- Every press on the screen writes its command here, so people learn the commands by pressing.
- `line` comes from `createLine`, which is given everything the page can do. Its buttons, lists and keys run the same commands.
- The list opens above the line. Moving through a list of looks shows each one before it is kept.
- When a command was refused, it starts with `!` and says what would work: `close: loose, close, exact`.
- One per screen, always at the bottom: set `is-docked`. Leave room above it, because the list is up to eight lines tall.

### KeyHint

<img src="https://ifuxyl.dev/meek/pictures/KeyHint.png" width="740" alt="A key and what it does.">

A key and what it does, which can also be pressed with the pointer.

- Show the few that help right now, in the last line. The full list is in "Commands and keys".
- Leave them out where there is no keyboard.
- Single letters, no Ctrl or Cmd, so they never fight with the browser.

### Flash

<img src="pictures/Flash.png" width="740" alt="The result of a match, across the whole screen for a second.">

A band across the screen with one word and the score, for the moment a match is done.

- Show it for 1.1 seconds, then take it away. Nothing has to be pressed, and nothing under it is blocked.
- The word is `一致` (match) from 95 %, `接近` (close) from 75 %, else `不一致` (off). The number carries the meaning.
- Only `match` earns one. Don't use it for messages, errors or saving.

## Small controls

### Button

<img src="pictures/Button.png" width="740" alt="Four kinds. One main button on a screen.">

A word you press.

- `main` has a `you` ground: the one thing this screen is for, which is `finish` and then `save`, or `take all` in review. `save again` is `plain`: nothing is left to do. Where meek can't finish songs, as in the demo, it is `match`. `chosen` has an `ink` ground and is for play and stop. `plain` has a border. `bare` has nothing and sits among others like it.
- Label it with one or two words, a verb first, lower case, that are also a command.
- `wide` keeps the width when the word changes, as from `match` to `stop`.
- While what it does is on its way, it is `plain` and `dim`, keeps the focus and takes no press.

### Words

<img src="pictures/Words.png" width="740" alt="Words you pick between.">

A row of words, with the ones in use on an `ink` ground.

- `value` is one word, or a list when several can be on at once.
- `label` stands in front. When what they choose is plain to see, pass `name` instead and it is only read aloud.
- Use it for two to six short choices that are always in view. For more, use `Select` or a command.

### Stepper

<img src="pictures/Stepper.png" width="740" alt="A number with one step down and one step up.">

A number that people nudge by one, such as the tempo.

- Pressing the number itself should open the last line with the command filled in: `bpm 128`.
- For anything with a target or a wide range, use `Knob`.

### Select

<img src="https://ifuxyl.dev/meek/pictures/Select.png" width="740" alt="A list that opens, for more than six choices.">

The browser's own list with meek's border and arrow, for more than six choices.

- `options` are words, or `{ v, label }`.
- It is as wide as the choice in use. Don't stretch it.

### Meter

<img src="pictures/Meter.png" width="740" alt="How close you are to the original.">

One number for how close your vocal sits to the original's, with a bar.

- `value` is 0 to 1. Up to 95 % it is in `you`. From 95 % it turns `ink`: there is nothing left to fix.
- One per screen, beside `match`. `bar: false` leaves only the number.

## Chain

### Chain

<img src="pictures/Chain.png" width="740" alt="The whole signal path. Drag a block to move it, press + to add one.">

The signal path from left to right: blocks in a row, then what runs beside it after `>`, then the fader after `=`.

- `blocks` and `sends` are lists of `Block` props, each with a `slot` for the place in front of it. A block with `lanes` is drawn as a `Split`. `end` and `sendEnd` are the last places.
- The order on the screen is the order the sound takes. Reverb and delay are sends, so the voice itself stays dry.
- It scrolls sideways when blocks would get narrower than 104px. Give its pane 144 to 168px of height.
- Never hide a block to save room, and never fix how many there can be of one kind.

### Block

<img src="pictures/Block.png" width="740" alt="Four blocks. An EQ that is dull, in the color of your voice. A reverb that matches, in white. A drive that says nothing. An echo that is off.">

One step of the chain, small: its name on a `bar` title, a picture of what it does, a word for how it compares, and the one setting people ask about first.

- `value` is that setting in a few characters: `4.0:1`, `3 bands`, `1/4`.
- `word` says how the block compares with the original. It has a line of its own under the picture, over the value, as in [`Steps`](#steps), where the tables of all words and their colors are. A block without a word leaves that line empty, so the pictures stay equally high. A word that is too long for one line takes two, and the picture gives up the room.
- `paint` draws the picture. `Meek.paint.stamp` has one for every kind of block, and shows its real settings.
- States: `chosen` adds an `ink` outline. `on: false` turns the frame to `line` and the picture with it. `locked` adds `錠`. `dragging` fades it.
- `jp` is the Japanese word for the same thing. It goes away first when the block gets narrow.
- It is 104 to 164px wide and fills the height it is given.

### Split

<img src="pictures/Split.png" width="740" alt="Two lanes side by side, each with its own level.">

A block that holds two lanes, for parallel compression and anything else that runs beside the dry voice.

- `lanes` is a list of `{ level, blocks, end }`. An empty lane says `dry voice, untouched`.
- Drag a lane's level up or down. Blocks inside a lane show only their name and setting.
- Lanes don't hold another split.

### Pipe

<img src="pictures/Pipe.png" width="740" alt="The chain as one line of text.">

The chain written the way you would type it: `|` between steps, `>` in front of what runs beside it.

- `words` is a list of `{ mark, name, note, chosen, on, onPick, slot }`. The mark in front of a word is a button that adds a block there.
- A block that is off is struck through.
- Use it where one block has the whole screen. The line can be copied, pasted and typed back with `p`.

### BlockTile

<img src="pictures/BlockTile.png" width="740" alt="A kind of block on the shelf.">

A kind of block you can add, with its short name, its full name and what it is for.

- `name` is the word you type. `title` is what a mixer calls it. `about` is up to eight plain words.
- `count` says how much there is to set: `9 knobs`, `bands`.
- Pressing it adds the block after the open one.

## One block

### Editor

<img src="pictures/Editor.png" width="740" alt="Everything about one block. This one is live.">

The open block: its picture, its name and actions, then every control it has.

- `plot`, `info`, `styles`, `knobs`, `addBand` and `bands` are the props of the parts inside. Pass `bands` and `addBand` for an EQ, `knobs` for anything else.
- Show every control. A short pane scrolls the controls, a narrow one drops the name and actions first.
- It needs a pane of at least 250px in height. The picture takes all the room the controls leave.

### Plot

<img src="pictures/Plot.png" width="740" alt="The big picture of a block, with points and flags to drag.">

The big picture of a block, with everything on it that can be dragged.

- `points` are numbered squares, one per EQ band, at `x` and `y` from 0 to 1. Double-click an empty spot to add one, turn the wheel over one to make it wider or narrower.
- `levels` are flags on the left edge that move up and down, such as a threshold. `times` are flags on a line that move left and right, such as a pre-delay.
- `legend` names the original, you, and what the white line is. `axis` puts a few numbers along the bottom.
- `scale` puts numbers up the right side, each on a line of the picture.
- When it shows time, the playhead runs through it, and pressing or dragging goes there.
- For a finger, a point or a flag is `thumb` large and drawn as before. At the edge it stays [inside the picture](layouts.md#for-a-thumb). It keeps its distance to the finger instead of jumping under it. While the finger covers the numbers, `tip` shows them in place of the legend.
- `label` says in one sentence what the picture shows, for people who can't see it.

### BlockInfo

<img src="pictures/BlockInfo.png" width="740" alt="What a block is, and what you can do with it.">

The column beside a picture: the block's name, what kind it is, its job in this chain, and its actions.

- `about` starts with the job this one has, such as `peaks` or `glue`. Two compressors in a row need it to be told apart.
- `actions` are `Menu` items in two columns, `match` first.
- It is 188px wide. The text goes away when it is under 158px high, the actions never.

### Knob

<img src="pictures/Knob.png" width="740" alt="A dial with its value, and where meek would put it.">

A dial with its name above and its value below, in the unit a mixer expects.

- `value` runs from 0 to 1 and `text` is what people read. `onTurn` gets the new value while dragging, on the wheel and with the arrow keys. Shift drags four times finer.
- `target` and `targetText` are where meek would set it: a blue mark outside the ring, and `→ 3.1:1` under the value. Pressing that, or a double-click, takes it. Leave them out when the value is already there.
- `note` is a third line for a value that follows the tempo: `= 29 ms`, or `sync` to make it follow.
- Pressing the value should open the last line with the command filled in, so it can be typed.
- Use one for every number that can be set. Never a bare slider, and never a knob without its number.

For a thumb, pass `onHold`:

- All of it turns, from its name down to its target. Nothing in it is pressed on its own, because [`InHand`](#inhand) has room for that.
- A thumb that moves less than 8px only takes it in hand. From there, 300px are the whole range, up or to the right. The way it sets off counts, so a thumb that drifts in an arc turns no less.
- A second finger turns nothing and takes nothing in hand. If the phone takes the finger away, for a call or to scroll, the old value comes back. Both hold for everything that is dragged.
- Give it `touch-action: none`, so that turning never scrolls. On a page that has to scroll under it, use `pan-y`: then only sideways turns it.

### Band

<img src="pictures/Band.png" width="740" alt="One band of an EQ. Drag a number sideways to change it.">

One band of an EQ: its number, its kind, then frequency, width and gain.

- Drag `freq`, `q` or `gain` sideways to change it. The number matches the square on the `Plot`.
- Its kinds are bell, low shelf, high shelf, low cut, high cut and notch. A shelf shows `-` for its width, a notch for its gain, and a cut for both. The square of a cut stays at 0 dB, so it only moves sideways.
- `dynamic` makes it work only when that range gets loud.
- There is no limit to how many there can be. They wrap onto the next line.

## Against the original

### Readings

<img src="https://ifuxyl.dev/meek/pictures/Readings.png" width="740" alt="Twelve readings of the demo song in rows: yours on the left, the original's on the right, and between them a bar for how far apart they are.">

Everything meek hears in a vocal, yours on the left and the original's on the right, with how far apart they are between them. [What meek hears](../guides/ears.md) says how each one is taken.

- `rows` are `{ label, yours, theirs, unit, lean, status }`, and `readings(report)` makes all twelve. `lean` runs from -1 to 1: which way you are off, and how far. A bar reaches its end at six times what is close enough for the two numbers, and `tone` and an echo have ends of their own.
- A reading that is close enough is `ink` (`ok`), else `you`. Core says which, and `swing` goes by what the fader's word goes by, so no limit is written down twice.
- `swing` is off when a line or a part sticks out, and its two numbers can be the same then. So the row says `a line sticks out` or `a part sticks out` where the bar was, or `a line` where there is less room.
- One that meek can't tell says `by ear`, and shows no number.
- One that still differs and that meek leaves on purpose has its number and its bar in `dim`, and doesn't count. That can be `tone`, `presence` and `esses`.
- Yours is as meek compares it: for `presence` and `esses` with your voice as loud as the original's, and for `level` with the suggested EQ on.
- `tone` is a whole curve, so it has one number: how far yours is from the original's.
- `reverb highs` and `reverb lows` are one reading. The one further off shows.
- `delay` shows its time. When core says that the echo's level or feedback is what is off, the row shows its `delay level` or its `feedback` instead.
- A voice with no reverb, or with nothing at the sides, says `none`.
- In a wide, low pane the rows run in two columns. In a tall one, as on a phone, they spread out.
- A screen reader hears each row as one sentence.
- In a drawing, a row is `decay 1.20 1.90 s`, `tone 3.0 dB` or `decay by ear`, with commas between them, `[level]` in brackets when it is close enough, `(esses)` when meek leaves it, and `a line sticks out` after the numbers of `swing`. `readings demo` is the demo song.
- Not built yet: a button in place of the bar when no block in the chain could move a reading, and a faded row for one meek is asked to leave alone.

### Suggestion

<img src="pictures/Suggestion.png" width="740" alt="One block of advice: was, now, and what it buys you.">

What meek would change in one block, with each value before and after, and how much closer that gets you.

- `lines` are `{ k, was, now }`. Leave out `was` for something new and `now` for something removed.
- `gain` says how many readings fewer are off once only this is done: `4 fewer off`. If the number stays, say `fine-tuning`. One block alone can also move a reading that another puts right later: then it says `1 more off for now`, and comes last.
- Order them by gain, best first. `take it` is `match` and that block, and changes only this one. `keep mine` hides it until you turn that block.

### Rows

<img src="pictures/Rows.png" width="740" alt="Rows to pick from: a name, a line about it, a number.">

A short table where every row is a button: a name, a line about it, and one number at the end.

- Used for the four routes and for past takes. `first` is the width of the name, `tight` is for a list under a picture.
- The line in the middle goes on below when there is no room. Put what matters in the name and the number.
- What goes inside stands right under the chosen row, like the table of what was off in a take. A press on that row closes it.

### Listing

<img src="pictures/Listing.png" width="740" alt="A small text file: marks, names, values.">

A file shown as text: a mark, a name, and the rest of the line in `dim`.

- Use it for a patch (`|` a step, `>` a send, `=` the fader) and for a block's own file (`◆` meek may set it, `◇` only you do).
- Set `first` to line the names up in a column.
- What it shows should be the file itself, so that copying it out and reading it back give the same chain.

### Mixer

<img src="https://ifuxyl.dev/meek/pictures/Mixer.png" width="740" alt="The same settings as a mixer: the vocal, reverb, delay and music tracks with their faders, and under them the plug-in that is open.">

The person's settings in their own DAW: every plug-in on its track, and every number the way that plug-in asks for it.

- Every name and number of a plug-in comes from the file of its kind of block, in `ui/src/kinds`. Never write one down a second time.
- Each strip is a track: its plug-ins, what it sends and its fader. Press one to see its numbers beside the strips, or under them where there is less room.
- Narrower than 560px it is one list, track by track, as [on a phone](layouts.md#on-a-phone), and every number is in it.
- A unit that does nothing shows the numbers it rests at, such as `−inf dB`. One that meek has no use for has no plug-in, and no track of its own.
- The volume moves stand under it. Pressing one goes there in the song.

### Pairs

<img src="pictures/Pairs.png" width="740" alt="Names on the left, values on the right.">

A plain list of settings, as they are called somewhere else: the plug-in and the names used in the person's own DAW.

- `rows` are `{ label, value }`. Use the plug-in's own words and its own units, such as an EQ width in octaves for REAPER.

### Heat

<img src="pictures/Heat.png" width="740" alt="What you end up changing, song by song.">

A table of five shades, woven like the pictures, for a habit that shows over many songs.

- `cells` are 0 (nothing) to 4 (a lot), one per column.
- Use it to compare many songs at a glance. For one song, use `Readings`.

## A new song

### Lane

<img src="https://ifuxyl.dev/meek/pictures/Lane.png" width="740" alt="Three lanes. The first has no file and says what belongs there. The second has a voice and its outline. The third has a file that is wrong, and says why.">

One file of a new song: what belongs there, or what meek takes it for and why.

- Without a file, `about` is large and the outline is a made-up one in `line`. With one, the outline is the file's own: music in `dim`, and a voice over it in the color of whoever sings.
- `wrong` stands under the file's name and starts with `!`. The other lanes stay as they are.
- `notes` are a few rows of help. They take the place of the outline, by a press, or with `isHelp` by themselves.
- What can be done with the file goes inside, and what comes of going on with a wrong one at the bottom.
- Put it in a pane that fills. A narrow one has the outline under the words, and there the notes only open by a press.

## Song and commands

### Song

<img src="pictures/Song.png" width="740" alt="The whole song: the original above the line, you below.">

The whole song on one strip, with its sections along the top, the original above the middle line and you below it.

- Pressing a section repeats it, and pressing it again lets the song go on. Pressing or dragging across the wave moves the playhead. In the prototype, a section also picks what you match.
- Number sections of a kind, as blocks are: `chorus.1`, `chorus.2`.
- The voice you don't hear steps back, and so does everything outside the section that repeats.
- `lifts` are levels written over a section, such as how much reverb the chorus gets. Drag them up or down.
- Positions run from 0 to 1 over the length of the song.
- Keep it across the full width, 86 to 112px high, at the bottom of a layout.
- On a phone, many sections are narrower than a thumb. Leave out their `onPick`, and put them in `Words` below the wave.

### Log

<img src="pictures/Log.png" width="740" alt="Everything you and meek did, as commands you can type.">

A running record of commands and what came of each, with a line to type the next one.

- `lines` are `{ text, kind }`. A command has `>` in front, a refused one has `!`, a result is `dim` and stands under its command.
- A result says what changed and what is left: `match  54 % → 100 %, nothing left to fix`.
- It always shows the latest line. A drag is one line, however far it went.
- Not built yet: a line of its own to type in, where the arrow keys bring back what was typed before. Until then, that is the last line of the screen.

## On a phone

### Top

<img src="pictures/Top.png" width="740" alt="The first line of a phone, twice. Once for a compressor that is uneven, with its switch, the score and match. Once for the song, with a cross.">

The first line of a phone: what is open, how it compares, and how close you are.

- `title` is what is open. Pressing it opens `list`, a `Menu` of everything that can be done with it, the main thing first.
- Whether the list is `open` is kept outside, so that [the way back](layouts.md#the-way-back) can close it. `onOpen` asks for either.
- `word` is how the block compares, as in [`Steps`](#steps). It steps aside when the title needs the room.
- `power` is the switch of the block.
- With `onClose` it has a cross and no list. Use that for what lies over the rest, such as the song.

### Steps

<img src="pictures/Steps.png" width="740" alt="Two chains as rows. Each row has a name, a small picture, a word for how the block compares, its main setting and its switch. Words for what is off are in the color of your voice. An echo that says by ear is dim.">

The chain from top to bottom, in the order the sound takes.

- `steps` are `{ id, name, value, word, paint, on, inLane }`. Blocks in a lane come after their split and are moved in.
- `word` says how the block compares. The two tables below have all of them.
- A locked block has `錠` after its name.
- Pressing a row opens its block, and pressing the square switches it off.
- Rows are 56 to 96px high. They share the room there is, then they scroll.

Each kind of block has its own words for what is off. [What meek hears](../guides/ears.md) says how each reading is taken. When several are off, the first one from the top counts. For an EQ it is a range that is 6 dB or more off, and of several the one that makes up most of the difference. Two voices often differ by less.

| Block | Under the original | Over it | From the reading |
|---|---|---|---|
| `eq` | `dull` | `harsh` | tone, from 4 kHz |
| | `hollow` | `honky` | tone, from 900 Hz to 4 kHz |
| | `thin` | `muddy` | tone, below 900 Hz |
| `comp` | `squashed` | `uneven` | evenness |
| `verb` | `too dry` | `too wet` | reverb |
| | `too short` | `too long` | decay |
| | `too dark` | `too bright` | reverb tone, its highs |
| | `too thin` | `too muddy` | reverb tone, its lows |
| | `too narrow` | `too wide` | reverb width, then width |
| `echo` | `missing` | `not in the original` | delay. If both have one, `different` |
| `fader` | `too quiet` | `too loud` | level |
| | `jumps around` | `jumps around` | swing |
| `deess` | `too soft` | `too sharp` | esses. Today there is only a tip, and only for `too sharp`, so **the words are new** |
| `double` | `too narrow` | `too wide` | width. Today only `verb` has these words |
| `drive` | `too clean` | `too rough` | **none yet.** Until meek hears this, a drive says as little as a gate |
| `gate`, `split` | | | none, so their place stays empty. They only ever say `off` |

When your voice has no reverb at all, every word under the original is `dry` for `verb`, whatever the reading.

What else a block can say, and the color of each word:

| Word | When | Color |
|---|---|---|
| any of the above | something is off | `you` |
| `match` | nothing is off. `fader` also says it when meek can't tell | `ink` |
| `not in the verse` | the song as a whole is close enough, and one part is clearly off. It has the name you gave that part, with a `the` only before plain words: `not in verse 1`, `not in サビ`. A name that takes more than two lines ends in `…`. While a match can still bring the whole song closer, the block has its word from the table above | `you` |
| `close` | it is off by little, and a match brings it no closer. Too much of what your file already has keeps its word. An `eq` says it earlier: there is an EQ to set, for a difference that two voices can have | `dim` |
| `set` | only for `eq`: it is as far as meek goes. The tone still differs, and that may be your voice, so nothing is left to do | `ink` |
| `by ear` | meek can't tell, because music, noise or an echo hides what it would go by. Today that can happen to `eq`, `comp`, `verb` and `echo`. The knobs have no targets then | `dim` |
| `off` | it is switched off | `ink` |

When nothing here can put a block right, because your vocal already has too much of it or only one part of the song is off, a line above the open block says what to change in your project, in `you`. `suggestions` says it too, and so does `match` when it is refused for that block.

What meek leaves of the tone has a line there as well, in `dim`: how far off it still is, where, and why. Nothing in it is for the person to do. In the EQ's picture that part is woven in `dim`, between the original's line and where your tone comes to with meek's bands. So before a match, the bare gap below it is what those bands turn.

### OpenBlock

<img src="pictures/OpenBlock.png" width="740" alt="A compressor and an EQ, each with its picture, the knob in hand and the other knobs.">

One block with everything it has: its picture, the knob in hand, and all its knobs.

- It takes what `Editor` takes. The chosen band of an EQ comes as knobs, in `dials`.
- Nothing in it scrolls. It measures its room and puts the knobs that don't fit behind `more`. The picture takes the rest, and never less than 64px.
- When the phone [lies down](layouts.md#what-goes-away-first), the knobs stand beside the picture.

### InHand

<img src="pictures/InHand.png" width="740" alt="Two knobs in hand, each as a row: less, the name over a large number, more, and the target.">

The knob a thumb has hold of, in a row above all of them, so its number can be read while the thumb covers it.

- `text` is 1.5 times `text-size`. Pressing it opens the last line with the command filled in and this number selected. A band of an EQ has three in one command: `eq 2 3.2k +2 q1.1`.
- `-` and `+` go one step: a hundredth of the range, or one note. Where that would not change the number, as with the `voices` of a doubler, they go as far as it takes.
- Pressing the target takes it. With nothing to take, leave `targetText` empty. Its place stays, or `+` would slide under the thumb. The `note` keeps its width for the same reason, whether it says `sync` or `= 469 ms`.
- When the row is narrow, its `note` goes first, then the number gets as small as the rest. The knob below still shows both.

### Path

<img src="pictures/Path.png" width="740" alt="Two chains as one line of text. The open block is on a white ground.">

Every place there is, on one line along the bottom. For meek that is the chain, from `vocal` to `mix`.

- `words` are `{ mark, name, here, on, waits }`. The mark is what stands before a block when you type the chain: `|`, `>` or `=`, and brackets around lanes.
- The word you are at has an `ink` ground. When the line is wider than the phone, it is pushed so that word stays in view, also after the phone is turned.
- A block that is off is struck through. `waits` is for places that need a vocal first.

### Deck

<img src="pictures/Deck.png" width="740" alt="Play, a small picture of the song with the time, and the two voices to hear. In the second one the song is open and the original is heard.">

Play, the whole song, and whose voice you hear. It is there in every pane, so every change can be heard.

- Pressing the song opens it, and pressing it again goes back.
- The voice you hear has an `ink` ground. Pressing either word changes to the other.
