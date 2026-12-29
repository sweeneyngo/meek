# Map of the code

Where everything is, what happens when you use meek, and where to change it.

**[Press it instead](https://ifuxyl.dev/meek/guides/#map):** the same map drawn, with every path lit up.

```mermaid
flowchart LR
  see["<b>The page: what you see and do</b><br>ui/src"]
  parts["<b>Its parts</b><br>ui/src/parts"]
  knows["<b>The page: what it knows</b><br>ui/src"]
  cli["<b>Your computer</b><br>crates/cli"]
  web["<b>Core, in the browser</b><br>crates/web"]
  core["<b>Core: listens and solves</b><br>crates/core"]
  see --> knows
  see --> parts
  parts --> knows
  knows --> parts
  knows -- "files, checks" --> cli
  knows -- "every turn of a knob" --> web
  cli --> core
  web --> core
```

All listening and solving is in core. The command line and the page both ask it, so they get the same numbers. The page adds the words, and what it still calls close. Core never touches a file or the network. The page is Vue 3 and TypeScript, built with Vite, and nothing else runs in it.

The page is put together from parts, and [the parts page](https://ifuxyl.dev/meek/parts/) shows every one of them by itself. On a wide screen its panes come in five layouts, and a phone shows one of them at a time. Everything you can press can be typed too.

## What each file does

### The page: what you see and do

| File | What it does |
|---|---|
| [Workbench](../../ui/src/Workbench.vue) | the page itself: the header, the panes of a wide screen, the last line, and the keys |
| [SongCare](../../ui/src/SongCare.vue) | under the list of songs: the open one’s name and parts, delete, and what was deleted |
| [PhonePane](../../ui/src/PhonePane.vue) | on a narrow screen: the one pane that is open |
| [AddPane](../../ui/src/AddPane.vue) | the songs, a new one and your vocal, and where a dropped file goes |
| [CoverPane](../../ui/src/CoverPane.vue) | the form for a new song: three lanes for its files, and one thing to press at a time |
| [FinishedPane](../../ui/src/FinishedPane.vue) | the finished song on the whole screen: play it, save it, hear it beside the original and your take as it came, and what meek can’t change. Or why there is none |
| [MixerPane](../../ui/src/MixerPane.vue) | your settings as a mixer, in the DAW you mix in |
| [LookPane](../../ui/src/LookPane.vue) | every theme and pair of typefaces as tiles, the weave and the size of the dots |
| [ReviewPane](../../ui/src/ReviewPane.vue) | what meek would change as cards, with take it or keep mine, and what only you can change |
| [TakesPane](../../ui/src/TakesPane.vue) | those checks as rows, and what was off in the one you open, right under its row |
| [commands](../../ui/src/commands.ts) | everything you can do on the page: to press, to type, and by key |
| [playing](../../ui/src/playing.ts) | the commands for the song and for what you hear |
| [mixing](../../ui/src/mixing.ts) | the commands for the blocks, `match`, the way back and `reset` |
| [page](../../ui/src/page.ts) | what all of these are given, and what they say when something has to be done first |
| [adding](../../ui/src/adding.ts) | where meek is with a new song and a vocal, what puts wrong files right, and the commands for them |
| [cover-words](../../ui/src/cover-words.ts) | what the form for a new song says, and what is the next thing to press |
| [making](../../ui/src/making.ts) | has a song made of the files in that form, and opens it |
| [covering](../../ui/src/covering.ts) | one press from that form to the finished cover or to the blocks, and what can be typed for its files |
| [finishing](../../ui/src/finishing.ts) | has meek make the finished song, knows whether it still fits your blocks, and the commands `finish`, `finished` and `save` |
| [opening](../../ui/src/opening.ts) | when the finished song opens by itself, and when you are left where you are |
| [away](../../ui/src/away.ts) | has the finished song made of a new take whose form you have left |
| [saving](../../ui/src/saving.ts) | hands the finished song to the browser, and tells meek that you have it |
| [reopening](../../ui/src/reopening.ts) | opens a finished song as it was left: its blocks, its file to play and to save, and one step back to your take |
| [care](../../ui/src/care.ts) | renaming a song, its parts, deleting it and bringing it back |
| [takes](../../ui/src/takes.ts) | the checks there have been of a song: what was off in each, whether that came closer, and the command to look at one |
| [phone](../../ui/src/phone.ts) | the page on a narrow screen: where you are, how you get to every other place, and what can be done there |

### Its parts

| File | What it does |
|---|---|
| [Look](../../ui/src/parts/Look.vue) | colors, typefaces and the weave of pictures for what is inside |
| [Picture](../../ui/src/parts/Picture.vue) | a drawing made of square dots |
| [ThemeTile](../../ui/src/parts/ThemeTile.vue) | a theme in its own colors |
| [TypeTile](../../ui/src/parts/TypeTile.vue) | a pair of typefaces at work |
| [Pane](../../ui/src/parts/Pane.vue) | a frame with a title bar, which can be a list of what else it could show |
| [Layout](../../ui/src/parts/Layout.vue) | rows of columns of panes, with edges you can drag |
| [Chain](../../ui/src/parts/Chain.vue) | every block in the order the sound takes |
| [Steps](../../ui/src/parts/Steps.vue) | the same from top to bottom, for a narrow screen |
| [Pipe](../../ui/src/parts/Pipe.vue) | the chain as one line of text |
| [Top](../../ui/src/parts/Top.vue) | the first line of a phone: what is open, and a list of what can be done with it |
| [Path](../../ui/src/parts/Path.vue) | the chain as places to go, along the bottom of a phone |
| [Deck](../../ui/src/parts/Deck.vue) | play, the song in small, and whose voice you hear |
| [Block](../../ui/src/parts/Block.vue) | one block: its picture, its word, its main setting and its switch |
| [Song](../../ui/src/parts/Song.vue) | the whole song on one strip, with its parts |
| [Plot](../../ui/src/parts/Plot.vue) | the big picture on a screen, with numbers and a playhead |
| [Mixer](../../ui/src/parts/Mixer.vue) | your settings as the mixer of your DAW |
| [Button](../../ui/src/parts/Button.vue) | a word you press |
| [Words](../../ui/src/parts/Words.vue) | words you pick between |
| [Select](../../ui/src/parts/Select.vue) | the same for a long list |
| [Menu](../../ui/src/parts/Menu.vue) | a boxed list with a line about each |
| [FileDrop](../../ui/src/parts/FileDrop.vue) | a place to drop or pick one file, which says what is wrong with it |
| [Lane](../../ui/src/parts/Lane.vue) | one file of a new song: what belongs there, or what meek takes it for and why, beside its outline |
| [NewSong](../../ui/src/parts/NewSong.vue) | other files for a song there is, its name and its parts, and which file is the wrong one |
| [YourVocal](../../ui/src/parts/YourVocal.vue) | where your vocal or your whole mix goes in |
| [SongList](../../ui/src/parts/SongList.vue) | the songs there are, and which one is damaged or has wrong files |
| [Knob](../../ui/src/parts/Knob.vue) | a dial with its value, and where meek would put it |
| [Band](../../ui/src/parts/Band.vue) | one band of an EQ: its kind and its three numbers |
| [BlockInfo](../../ui/src/parts/BlockInfo.vue) | what a block is, and what you can do with it |
| [Editor](../../ui/src/parts/Editor.vue) | a block, open: its picture, and under it every knob it has |
| [OpenBlock](../../ui/src/parts/OpenBlock.vue) | a block, open on a phone: all of it fits, and nothing in it scrolls |
| [InHand](../../ui/src/parts/InHand.vue) | the knob a thumb has hold of, with its number above the thumb |
| [CommandLine](../../ui/src/parts/CommandLine.vue) | the last line of the screen: what was done, and where you type |
| [KeyHint](../../ui/src/parts/KeyHint.vue) | a key and what it does |
| [Readings](../../ui/src/parts/Readings.vue) | the twelve readings in rows, yours beside the original's |
| [Rows](../../ui/src/parts/Rows.vue) | rows to pick from: a name, a line about it, a number |
| [Suggestion](../../ui/src/parts/Suggestion.vue) | what meek would change in one block |
| [Log](../../ui/src/parts/Log.vue) | every command and what came of it |
| [Logo](../../ui/src/parts/Logo.vue) | the star, with or without meek's name |
| [themes](../../ui/src/parts/themes.ts) | 18 sets of five colors, and how well they read |
| [typefaces](../../ui/src/parts/typefaces.ts) | 12 pairs of typefaces and their sizes |
| [wear](../../ui/src/parts/wear.ts) | hands a look to everything inside |
| [screen](../../ui/src/parts/screen.ts) | the dots that pictures are made of |
| [paints](../../ui/src/parts/paints.ts) | three pictures that are ready to use |
| [voices](../../ui/src/parts/voices.ts) | the two voices as pictures: the whole song, a part of it up close, or what is in a file |
| [stamps](../../ui/src/parts/stamps.ts) | each block as it stands on the screen, with a small picture of what it does |
| [drawn-blocks](../../ui/src/parts/drawn-blocks.ts) | blocks for the parts page, from a typed line |
| [seek](../../ui/src/parts/seek.ts) | a press or a drag in a picture of time |
| [drag](../../ui/src/parts/drag.ts) | follows the mouse or one finger on anything that is dragged |
| [curves](../../ui/src/parts/curves.ts) | what the picture of each block shows |
| [drawnRack](../../ui/src/parts/drawnRack.ts) | a made-up rack to try a block on the parts page |
| [kept](../../ui/src/parts/kept.ts) | a choice that is still there after a reload, such as the look, and a look you only try on |
| [part](../../ui/src/parts/part.ts) | what a part says about itself, and how its line is read |
| [library](../../ui/src/parts/library.ts) | finds every part |
| [drawing](../../ui/src/parts/drawing.ts) | typed lines to parts, and a pick by hand back to lines |
| [PartsPage](../../ui/src/parts/page/PartsPage.vue) | the parts page |
| [DrawingBoard](../../ui/src/parts/page/DrawingBoard.vue) | lines on one side, the drawing on the other |
| [DrawnLines](../../ui/src/parts/page/DrawnLines.vue) | what the lines draw |
| [main](../../ui/src/parts/page/main.ts) | starts the parts page |

### The page: what it knows

| File | What it does |
|---|---|
| [main](../../ui/src/main.ts) | starts the page |
| [address](../../ui/src/address.ts) | the song in the address, for links and reloads |
| [session](../../ui/src/session.ts) | which song is open, and which check is running |
| [tray](../../ui/src/tray.ts) | the files of a new song: what meek takes each for, what the song is called, and what is still missing |
| [landing](../../ui/src/landing.ts) | those files on their way in: one after another, each into its lane, and which one stays where two want the same |
| [rack](../../ui/src/rack.ts) | the chain as it is set, what of it your hand turned last, what a match does next, and what it can't do |
| [goal](../../ui/src/goal.ts) | what meek finds out about a vocal before anyone turns a knob, and where it would take every unit |
| [wanted](../../ui/src/wanted.ts) | your blocks on their way to a finished song and back: which are yours, which you keep, and how the song left them |
| [left](../../ui/src/left.ts) | the takes you left with something turned that is in no song, also after a reload, whether you were at the blocks before it, and what the form for a new song was at |
| [racks](../../ui/src/racks.ts) | opens the rack of the song that is open, with its own way back |
| [undo](../../ui/src/undo.ts) | the way back through every change, and on again |
| [blocks](../../ui/src/blocks.ts) | what can be typed for a block, what changed in one, and what only you can put right |
| [open-page](../../ui/src/open-page.ts) | the open block: what is done in it is typed into the line, and a drag is one step |
| [daw-page](../../ui/src/daw-page.ts) | which DAW you mix in |
| [layouts](../../ui/src/layouts.ts) | which pane stands where: the layouts, what was dragged or turned in them, the way to `look` and back, and the one pane of a narrow screen |
| [trail](../../ui/src/trail.ts) | the way back on a phone, through the places you came by |
| [review](../../ui/src/review.ts) | what meek would change, best first, and what you keep |
| [record](../../ui/src/record.ts) | every command and what came of it |
| [open](../../ui/src/open.ts) | the rack as one open block shows it |
| [open-hands](../../ui/src/open-hands.ts) | the knobs and flags every open block turns the same way |
| [open-eq](../../ui/src/open-eq.ts) | an open EQ: its bands, on the picture and in their cards |
| [open-time](../../ui/src/open-time.ts) | the other open blocks: compressor, reverb, delay and level |
| [chain](../../ui/src/chain.ts) | the blocks of a chain: how each is set, what of that can be heard, and the same in settings and for core |
| [desk](../../ui/src/desk.ts) | the knobs of a song's five blocks side by side, as the views show and turn them |
| [knobs](../../ui/src/knobs.ts) | every knob, and how it turns on the desk |
| [all](../../ui/src/kinds/all.ts) | the list of every kind of block, and how a table is made from it |
| [kind](../../ui/src/kinds/kind.ts) | what a kind of block says about itself |
| [the EQ](../../ui/src/kinds/eq.ts) | the EQ: its names, its knobs, what can be typed for it, its small picture, its words and its plug-in in each DAW |
| [bands](../../ui/src/kinds/bands.ts) | one band of an EQ: what each kind of band can have, and how a band is typed |
| [comp](../../ui/src/kinds/comp.ts) | all of that for the compressor |
| [room](../../ui/src/kinds/room.ts) | for the reverb |
| [delay](../../ui/src/kinds/delay.ts) | for the delay |
| [level](../../ui/src/kinds/level.ts) | for the fader, with the volume moves |
| [scale](../../ui/src/kinds/scale.ts) | where a value sits on its knob |
| [typing](../../ui/src/kinds/typing.ts) | a knob as something to type |
| [judging](../../ui/src/kinds/judging.ts) | what every kind reads a report with |
| [panel](../../ui/src/kinds/panel.ts) | what the plug-ins of a DAW are put together from |
| [glide](../../ui/src/glide.ts) | turns knobs by itself |
| [verdict](../../ui/src/verdict.ts) | one word per unit, or the one part of the song that is off, and what to change in your project |
| [readings](../../ui/src/readings.ts) | what core measured, as twelve rows and as sentences |
| [sound](../../ui/src/sound.ts) | plays the original and you side by side |
| [loudness](../../ui/src/loudness.ts) | how loud a sound is to an ear, so that what you compare is as loud |
| [timeline](../../ui/src/timeline.ts) | a song's parts by name, and which one the close-up shows |
| [graph](../../ui/src/graph.ts) | the browser's own EQ, gain, reverb and echo |
| [fade](../../ui/src/fade.ts) | swaps a sound without a click |
| [brain](../../ui/src/brain.ts) | questions for core about a chain, asked without holding up the page |
| [rig.worker](../../ui/src/rig.worker.ts) | the thread those questions run on |
| [rig](../../ui/src/rig.ts) | the door to core in the browser |
| [api](../../ui/src/api.ts) | questions for the server, or for the hosted demo's files |
| [daw](../../ui/src/daw.ts) | the DAWs, and which track each unit sits on |
| [pictures](../../ui/src/pictures.ts) | what an EQ does to each frequency, and other curves to draw |
| [size](../../ui/src/size.ts) | how big a screen is |
| [line](../../ui/src/line.ts) | what a typed line means, what fits it, and what a command did last |
| [keys](../../ui/src/keys.ts) | whether a key is for the song or for the control you are on |
| [format](../../ui/src/format.ts) | numbers as text, and a typed time as a number |
| [types](../../ui/src/types.ts) | the shapes of the data that core and the server send |

### Your computer

| File | What it does |
|---|---|
| [main](../../crates/cli/src/main.rs) | the command line: `prepare`, `retained`, `finish`, `reference`, `check`, `baseline`, `serve` |
| [prepare](../../crates/cli/src/prepare.rs) | checks two local audio files, writes an editable REAPER folder and compares snapshots |
| [finish](../../crates/cli/src/finish.rs) | takes your vocal in, for a check too, says which files are wrong, and writes the finished song |
| [serve](../../crates/cli/src/serve.rs) | a small web server that only answers this computer |
| [tray](../../crates/cli/src/tray.rs) | holds the files of a new song before it has a name, says what each one is, and makes a song and a take of them |
| [apart](../../crates/cli/src/apart.rs) | does the server's heavy work in a second meek, which gives its memory back when it ends |
| [door](../../crates/cli/src/door.rs) | makes the finished song that the page asks for, keeps it beside its take, and says why when it can't |
| [store](../../crates/cli/src/store.rs) | keeps each song in a folder of its own, and what you call its files |
| [care](../../crates/cli/src/care.rs) | renames a song, gives it other parts, deletes it and brings it back |
| [logo](../../crates/cli/src/logo.rs) | the star in plain characters, above the help |

### Core, in the browser

| File | What it does |
|---|---|
| [lib](../../crates/web/src/lib.rs) | the page's questions: a recipe, one unit's settings, what a setting would do |

### Core: listens and solves

| File | What it does |
|---|---|
| [align](../../crates/core/src/align.rs) | lays two recordings on top of each other |
| [dsp](../../crates/core/src/dsp.rs) | spectra, taking one recording out of another, finding a shift |
| [features](../../crates/core/src/features.rs) | finds the sung lines, and measures a voice in them |
| [space](../../crates/core/src/space.rs) | reverb and delay, heard in the rests |
| [sections](../../crates/core/src/sections.rs) | verse, chorus, verse |
| [compare](../../crates/core/src/compare.rs) | yours against the original, in numbers and words |
| [parts](../../crates/core/src/parts.rs) | what is off in only one part of the song, and which parts get a reverb or an echo of their own |
| [tone](../../crates/core/src/tone.rs) | how much of another singer’s tone the EQ takes on, and what it leaves |
| [chain](../../crates/core/src/chain.rs) | the blocks of a chain: their order, how each is set, and which of them a match may set |
| [places](../../crates/core/src/places.rs) | which values of a chain hold in which part of the song |
| [mixer](../../crates/core/src/mixer.rs) | what a check would read if your vocal went through some settings |
| [recipe](../../crates/core/src/recipe.rs) | finds the settings that close the gaps, for the song and for a part |
| [finish](../../crates/core/src/finish.rs) | a finished song from one take, what you have set yourself left as it is, and what it says it can't do |
| [careful](../../crates/core/src/careful.rs) | the match for a finished song: no reverb that is far off, volume moves that hold until the next phrase, and how much louder your voice is than the original's at a usual moment |
| [by_part](../../crates/core/src/by_part.rs) | the same with a reverb and an echo of its own for a part, if that brings the song nearer to the original |
| [files](../../crates/core/src/files.rs) | whether an original, its off-vocal and a vocal are what they are given as |
| [sort](../../crates/core/src/sort.rs) | which of some files is the original, its off-vocal and your voice, in any order, and what to ask where nobody can tell |
| [take](../../crates/core/src/take.rs) | what a recording needs before it is mixed: the voice in the middle, silence where nobody sings, a fade where it is cut off, where it is clipped, and what lies in the rests |
| [notes](../../crates/core/src/notes.rs) | which notes a voice sings, and by how much yours are in another key than the original's |
| [words](../../crates/core/src/words.rs) | which of your words jump out of their line, and what brings them back |
| [sound](../../crates/core/src/sound.rs) | your vocal through a chain, as sound, with what a part has of its own |
| [music](../../crates/core/src/music.rs) | how loud the off-vocal is inside the original, and how it goes down while somebody sings |
| [last](../../crates/core/src/last.rs) | voice and off-vocal as one finished song, as loud as the original |
| [plot](../../crates/core/src/plot.rs) | the timeline page |
| [prepare](../../crates/core/src/prepare.rs) | measures dry phrases, suggests faders and plans short pre-FX cuts |
| [unheard](../../crates/core/src/unheard.rs) | what the original's files keep from meek, and which would not |
| [stats](../../crates/core/src/stats.rs) | medians and decibels |
| [fmt](../../crates/core/src/fmt.rs) | numbers as text |

## What happens when you

### add a song

1. [AddPane](../../ui/src/AddPane.vue) `take` you drop its files, all at once or one by one
2. [CoverPane](../../ui/src/CoverPane.vue) `land` writes it down as a command
3. [landing](../../ui/src/landing.ts) `hear` `settle` one file after another, each into its lane
4. [api](../../ui/src/api.ts) `hold` sends it
5. [serve](../../crates/cli/src/serve.rs) `route` only for this computer
6. [tray](../../crates/cli/src/tray.rs) `put` `listen` has it heard, and lays it on the others
7. [sort](../../crates/core/src/sort.rs) `sort` says which is the original, its off-vocal and your voice, or asks
8. [cover-words](../../ui/src/cover-words.ts) `stepOf` puts that in words, with one thing to press next
9. [covering](../../ui/src/covering.ts) `finishNew` you press `finish`
10. [making](../../ui/src/making.ts) `make` asks for the song and opens it
11. [tray](../../crates/cli/src/tray.rs) `make` a song of two files, and a take of your voice
12. [main](../../crates/cli/src/main.rs) `reference` reads the files with ffmpeg
13. [dsp](../../crates/core/src/dsp.rs) `subtract` original minus off-vocal: the voice is left
14. [features](../../crates/core/src/features.rs) `profile` finds the lines and measures each
15. [space](../../crates/core/src/space.rs) `reverb` `echo` listens to the rests
16. [sections](../../crates/core/src/sections.rs) `detect` finds where the music changes
17. [store](../../crates/cli/src/store.rs) `save_reference` one folder per song

Then your take is heard, as below, and the song is finished, as after that. If you drop the singer's own track too, `align_to` lines it up, and there is nothing to take out.

A song that is there gets other files in [NewSong](../../ui/src/parts/NewSong.vue), each on a row of its own. They go by `listen` in adding.ts to `run_reference` in serve.rs. Whether the two belong together is then worked out in `reference` (`wrong` in files.rs). The answer says it in the words of `doubt_of_song` in door.rs, and so does the song each time it opens. `swap` and another off-vocal go through `reference` once more, and what isn't sent stays, your vocal too. `go on anyway` is written down with the song, and `finish` doesn't ask again. If the two are swapped or the same recording, the finished song still says so (`gone_on`), and `swap` still works.

### drop your vocal

1. [YourVocal](../../ui/src/parts/YourVocal.vue) `pick` only your vocal, or your whole mix
2. [AddPane](../../ui/src/AddPane.vue) `vocal` writes it down as a command
3. [adding](../../ui/src/adding.ts) `start` has it checked
4. [session](../../ui/src/session.ts) `runCheck` one check per song at a time
5. [api](../../ui/src/api.ts) `upload` `check` sends it
6. [serve](../../crates/cli/src/serve.rs) `run_check` hands it over, and [apart](../../crates/cli/src/apart.rs) `run` to a second meek
7. [main](../../crates/cli/src/main.rs) `check` and [finish](../../crates/cli/src/finish.rs) `taken_in` put it in the middle and at its place in the song, and keep what only the file tells
8. [features](../../crates/core/src/features.rs) `profile` measures it at the same moments as the original
9. [compare](../../crates/core/src/compare.rs) `analyse` eleven readings, each with its own room for error
10. [mixer](../../crates/core/src/mixer.rs) `Rig` packs what the page needs to try settings on it
11. [store](../../crates/cli/src/store.rs) `save_check` keeps the check
12. [racks](../../ui/src/racks.ts) `load` fetches the pack and opens the rack
13. [rack](../../ui/src/rack.ts) `openRack` asks for a recipe and sets the marks

From your whole mix, the off-vocal is taken out first, the way it is when you add a song.

If the vocal has the music in it, or fits the song nowhere, the answer says so (`doubt_of_take` in door.rs), and the line stands over the blocks until you drop another one or finish it anyway.

### turn a knob

1. [Knob](../../ui/src/parts/Knob.vue) `drag` you turn it
2. [Editor](../../ui/src/parts/Editor.vue) `knobs` it is one of the open block's
3. [open-hands](../../ui/src/open-hands.ts) `write` what you turned, as it reads
4. [open-page](../../ui/src/open-page.ts) `act` typed into the line. A drag is one step
5. [line](../../ui/src/line.ts) `act` runs what was typed, and notes where undo goes back to
6. [mixing](../../ui/src/mixing.ts) `block` reads it, and sets that knob
7. [rack](../../ui/src/rack.ts) `change` tells your ears first, then your eyes
8. [sound](../../ui/src/sound.ts) `set` hands the new settings to the player
9. [graph](../../ui/src/graph.ts) `set` EQ, level, send amounts and delay glide there: you hear it at once
10. [brain](../../ui/src/brain.ts) `play` asks core, without holding up the page
11. [rig.worker](../../ui/src/rig.worker.ts) `message` on a thread of its own
12. [rig](../../ui/src/rig.ts) `ask` through the door to core
13. [lib](../../crates/web/src/lib.rs) `play` the question is in Rust now
14. [mixer](../../crates/core/src/mixer.rs) `play` your voice through the settings, as numbers
15. [features](../../crates/core/src/features.rs) `measure` what a check would read
16. [compare](../../crates/core/src/compare.rs) `analyse` against the original
17. [rack](../../ui/src/rack.ts) `measure` hands the player what core worked out: the compressor's gain, and a new room
18. [verdict](../../ui/src/verdict.ts) `judge` one word for the block: you see it

### press match

1. [Workbench](../../ui/src/Workbench.vue) `act` the button, or its key
2. [line](../../ui/src/line.ts) `act` runs it as a command
3. [mixing](../../ui/src/mixing.ts) `match` every block, or the one you name
4. [rack](../../ui/src/rack.ts) `match` `fits` `fix` one unit after another, until none gets closer
5. [brain](../../ui/src/brain.ts) `solve` asks core to set that unit
6. [rig.worker](../../ui/src/rig.worker.ts) `message` on a thread of its own
7. [rig](../../ui/src/rig.ts) `ask` through the door to core
8. [lib](../../crates/web/src/lib.rs) `Solve` the question is in Rust now
9. [recipe](../../crates/core/src/recipe.rs) `solve` looks for the settings that close the gap
10. [compare](../../crates/core/src/compare.rs) `analyse` how far off your vocal is without this unit
11. [mixer](../../crates/core/src/mixer.rs) `play` what each setting it tries would do, as numbers
12. [glide](../../ui/src/glide.ts) `animate` the knobs turn by themselves
13. [sound](../../ui/src/sound.ts) `set` and you hear them turn

### press finish

1. [Workbench](../../ui/src/Workbench.vue) `act` the button, which says `save` once there is a song
2. [line](../../ui/src/line.ts) `act` runs it as a command. A match that runs ends first
3. [finishing](../../ui/src/finishing.ts) `finish` and [wanted](../../ui/src/wanted.ts) `wantedOf` your blocks and those you keep go out locked, so meek only sets the others
4. [api](../../ui/src/api.ts) `finish` asks for the song
5. [serve](../../crates/cli/src/serve.rs) `finish` one at a time, and [apart](../../crates/cli/src/apart.rs) `run` in a second meek
6. [door](../../crates/cli/src/door.rs) `asked_for` `look_right` the same take as on the page, and files that are what they are given as
7. [finish](../../crates/core/src/finish.rs) `find` `finish_as` the match, the sound and the last step, as for `meek finish`
8. [door](../../crates/cli/src/door.rs) `keep` the song beside its take, one for each song
9. [api](../../ui/src/api.ts) `finished` reads the file, once
10. [finishing](../../ui/src/finishing.ts) `isStill` drops an answer for other knobs or another take
11. [rack](../../ui/src/rack.ts) `go` every block goes where the song has it. It is one step to undo
12. [sound](../../ui/src/sound.ts) `finished` `you` is the file, until a knob turns
13. [graph](../../ui/src/graph.ts) `standIn` the file takes the place of your vocal and the music, at the same moment
14. [opening](../../ui/src/opening.ts) `show` the finished song has the screen, unless you were at the blocks, and [FinishedPane](../../ui/src/FinishedPane.vue) `hear` holds it against the original and your take as it came
15. [saving](../../ui/src/saving.ts) `download` hands the same file to the browser, and tells meek so, for the list of songs

A take that an older meek heard is listened to once more on the way (`listen_again` in main.rs). Then the page has its sound and its numbers anew (`hear` in finishing.ts).

Opened again, also after a reload, the song is still there: `openAgain` in reopening.ts sets the blocks as they were and fetches the file.

## Where to change

### a part

1. [part](../../ui/src/parts/part.ts) `Part` what every part says about itself
2. [Words](../../ui/src/parts/Words.vue) `about` `read` `write` one to copy: its words, the line that draws it, and the part
3. [library](../../ui/src/parts/library.ts) `PARTS` finds the new file by itself, and so do the parts page and the tests

Then give it a row under "Its parts" above. This map's check asks for one.

### a theme or a pair of typefaces

1. [themes](../../ui/src/parts/themes.ts) `THEMES` a name, a mood and five colors
2. [typefaces](../../ui/src/parts/typefaces.ts) `FACES` `PAIRS` a typeface with its sizes, and which two go together

Until the style guide's prototype is gone, `docs/style-guide/prototype/look.js` has to say the same. The file of a new typeface goes into [fonts.css](../../ui/src/parts/fonts.css). The tests say what is missing, and whether a new theme can be read.

### how close is close enough

1. [compare](../../crates/core/src/compare.rs) `tol` each reading's room for error
2. [compare](../../crates/core/src/compare.rs) `SECTION_MIN` `RIDE_MIN` the same for a part and for a line
3. [compare](../../crates/core/src/compare.rs) `delay` `DELAY_LEVEL_TOL` the same for an echo: its time, its level and how fast it fades
4. [compare](../../crates/core/src/compare.rs) `gone` how much has to be missing before meek asks for a cut
5. [recipe](../../crates/core/src/recipe.rs) `UNEVEN` `RIDE_MIN` when meek starts to compress, or to move the volume. Keep these in step with compare.
6. [judging](../../ui/src/kinds/judging.ts) `near` what still counts as Close
7. [the EQ](../../ui/src/kinds/eq.ts) `judge` `lacking` the same for an EQ: Close, Set or Match, and what a missing cut is called
8. [delay](../../ui/src/kinds/delay.ts) `alike` the same for an echo
9. [level](../../ui/src/kinds/level.ts) `judge` the same for lines that stick out
10. [tone](../../crates/core/src/tone.rs) `SHARE` `VOICES` how much of a gap in tone the EQ mends, and from where on a voice alone doesn't explain it
11. [parts](../../crates/core/src/parts.rs) `CLEARLY` when a part is off by itself: twice as far, and past Close. A tone has to be `VOICES` off

### the word on a block

1. [the EQ](../../ui/src/kinds/eq.ts) `REGIONS` Dull, Harsh and the rest of a tone
2. [room](../../ui/src/kinds/room.ts) `TAILS` Too dry and the rest of a reverb
3. [comp](../../ui/src/kinds/comp.ts) `judge` Uneven and Squashed. The delay's and the level's are in the same place in [delay](../../ui/src/kinds/delay.ts) and [level](../../ui/src/kinds/level.ts)
4. [kind](../../ui/src/kinds/kind.ts) `redo` `tips` `differs` what each of these files tells you to do in your project, and how one part differs
5. [compare](../../crates/core/src/compare.rs) `advise` the longer advice on the command line
6. [tone](../../crates/core/src/tone.rs) `why` what the EQ leaves of the tone, and why
7. [parts](../../crates/core/src/parts.rs) `odd` what only one part has
8. [verdict](../../ui/src/verdict.ts) `called` `judge` how a block names that part

### a knob

1. [comp](../../ui/src/kinds/comp.ts) `knobs` its name, its range, how it reads and how it is typed. Each kind of block has its own file, and this is the compressor's
2. [comp](../../ui/src/kinds/comp.ts) `rest` where it rests when meek has no use for its unit. An EQ's band is `FLAT` in [bands](../../ui/src/kinds/bands.ts)
3. [recipe](../../crates/core/src/recipe.rs) `solve_comp` `solve_room` `solve_delay` how far meek goes when it turns it
4. [tone](../../crates/core/src/tone.rs) `Aim` the same for the EQ, once and from the untouched vocal. [compare](../../crates/core/src/compare.rs) `fit_eq` `high_cut` `low_cut` has its knobs, and where it cuts

### what a match does next

1. [rack](../../ui/src/rack.ts) `match` `fits` one unit after another, and which one is next
2. [rack](../../ui/src/rack.ts) `helps` `TRIES` when a unit can still get closer, and when to give up
3. [rack](../../ui/src/rack.ts) `taken` `given` what is yours once you turn it, and meek's again once a match does
4. [rack](../../ui/src/rack.ts) `stuck` what only you can put right, in your project
5. [blocks](../../ui/src/blocks.ts) `forYou` `whyNot` `cameOf` how the line says all of that

### the words for a DAW

1. [daw](../../ui/src/daw.ts) `DAWS` `PANELS` its name, and a line for a new one
2. [kind](../../ui/src/kinds/kind.ts) `Daw` a new one goes here too, and then every kind of block asks for its plug-in there
3. [room](../../ui/src/kinds/room.ts) `panels` the reverb's plug-in in each DAW, and what each control is called. Every kind of block has the same in its own file
4. [the EQ](../../ui/src/kinds/eq.ts) `eqPanel` `SHAPE` the names for EQ shapes, and how steep a cut is
5. [bands](../../ui/src/kinds/bands.ts) `q` `widthOf` how each DAW counts a width
6. [daw](../../ui/src/daw.ts) `TRACKS` which track each unit sits on

### when a line counts as sung

1. [features](../../crates/core/src/features.rs) `phrases` `split_tails` how loud, how long, and where one line ends
2. [features](../../crates/core/src/features.rs) `sung` whether you sing it too
3. [compare](../../crates/core/src/compare.rs) `MISSING` how quiet a line is before it is left out

### how meek compresses

1. [recipe](../../crates/core/src/recipe.rs) `RATIOS` `DEEPEST_DIP` which ratios it tries, and how hard it may push
2. [mixer](../../crates/core/src/mixer.rs) `ATTACK_MS` `RELEASE_MS` how fast the compressor is, for the readings and for your ears
3. [comp](../../ui/src/kinds/comp.ts) `compPanel` the same two times, written out for your DAW

### how the reverb sounds

1. [mixer](../../crates/core/src/mixer.rs) `impulse` the room you hear
2. [mixer](../../crates/core/src/mixer.rs) `wash` `high_cut` `low_cut` the same room for the readings. Change both together.
3. [mixer](../../crates/core/src/mixer.rs) `PREDELAY` the gap before it, for both
4. [recipe](../../crates/core/src/recipe.rs) `USUAL` `solve_room` where meek starts, and how it gets closer
5. [room](../../ui/src/kinds/room.ts) `panels` the pre-delay, written out for your DAW

### which file is what

1. [sort](../../crates/core/src/sort.rs) `cost` `between` `is_hollow` `is_their_music` what has to be true of an original, an off-vocal and a voice, and how much it counts against a file
2. [sort](../../crates/core/src/sort.rs) `like` `over` `stands` `has_all` what is heard for that: rests and bass, whether one file has a singer that the other hasn't, and whether it is only a piece of it
3. [sort](../../crates/core/src/sort.rs) `WITHOUT` `WITH` the words in a name that count where the sound leaves it open
4. [sort](../../crates/core/src/sort.rs) `words` `question` `needs` what is said about each file, what is asked, and what is missing
5. [tray](../../crates/cli/src/tray.rs) `LARGEST` `LONGEST` `KEPT` how large and how long a file may be, and when it goes

### how a finished song ends up

1. [finish](../../crates/core/src/finish.rs) `finish` the steps, and their order. `Yours` is what you have set of the fader
2. [finish](../../crates/cli/src/finish.rs) `taken_in` and [take](../../crates/core/src/take.rs) `centred` `faded` `hush` what is done to the recording first, `Pauses` which of it no reading hears, `Found` what only its file tells, and [notes](../../crates/core/src/notes.rs) `moved` `ANOTHER` when you sing in another key
3. [by_part](../../crates/core/src/by_part.rs) `careful` `NEARER` `goes_astray` whether a part gets its own reverb and echo, and [parts](../../crates/core/src/parts.rs) `wetter` which could. [careful](../../crates/core/src/careful.rs) `in_one` `LENGTHS` `SOONER` when the original's reverb is a guess, and what your voice gets then
4. [words](../../crates/core/src/words.rs) `USUAL` `FREE` `NEAR` which words are turned, and `MOST` how far
5. [music](../../crates/core/src/music.rs) `read` how loud the off-vocal is under the voice, and `HIDDEN` `FITS` when that is a guess. `moves` `under` how it goes down while you sing
6. [last](../../crates/core/src/last.rs) `CEILING` `DEEPEST` `AT_ONCE` its highest peak, and how hard the limiter may work before the song ends quieter
7. [last](../../crates/core/src/last.rs) `AHEAD` `RELEASE_MS` how fast that limiter is
8. [finish](../../crates/core/src/finish.rs) `cant_save` `still_off` what it says it can't do, `About` in which order, and `NOISY` from when on. What it says about the tone is [tone](../../crates/core/src/tone.rs) `why`
9. [files](../../crates/core/src/files.rs) `wrong` and [finish](../../crates/core/src/finish.rs) `refused` which files it refuses
10. [door](../../crates/cli/src/door.rs) `finish` `Refused` the same for the page, and what it answers when it can't
11. [main](../../crates/cli/src/main.rs) `listen_again` a take that an older meek heard, listened to once more

### what a song keeps

1. [store](../../crates/cli/src/store.rs) `save_reference` `save_check` `song_file` `is_of` what meek measured, and the sound it made, which has to be of the same take
2. [store](../../crates/cli/src/store.rs) `MAGIC` `layout` the music, already measured. Change the mark when you change what is in it.
3. [features](../../crates/core/src/features.rs) `Profile` the numbers about a voice
4. [mixer](../../crates/core/src/mixer.rs) `MAGIC` `to_bytes` `from_bytes` the pack the page opens. The same goes for its mark, but not for one more name in `Kept`: an older meek passes over that.
5. [serve](../../crates/cli/src/serve.rs) `upload` `tidy` the files you dropped, and when they go
6. [store](../../crates/cli/src/store.rs) `save_finished` `unfinished` the song that the page finished last, and when it goes
7. [store](../../crates/cli/src/store.rs) `Made` `number` which takes became a song, which is their number, and which of them were saved

Songs measured by an older meek have to keep opening, or say what to do instead.

### a key

1. [mixing](../../ui/src/mixing.ts) `keys` beside the command it stands for. Those for the song are in [playing](../../ui/src/playing.ts)
2. [Workbench](../../ui/src/Workbench.vue) `HINTED` the few that the last line shows
3. [keys](../../ui/src/keys.ts) `taken` when the control you are on needs that key itself

### a command

1. [commands](../../ui/src/commands.ts) `commandsOf` its verb, what there is to pick from, its key, and what it says when it can't. Those for the song are in [playing](../../ui/src/playing.ts), and those for the blocks in [mixing](../../ui/src/mixing.ts)
2. [Workbench](../../ui/src/Workbench.vue) `control` `act` the button or the list that runs it
3. [line](../../ui/src/line.ts) `hintsFor` `answerOf` `press` how every line is read. A new command needs nothing here.

Then give it a row in [Commands and keys](../style-guide/commands.md). A test asks for one.

### a pane or a layout

1. [layouts](../../ui/src/layouts.ts) `PANES` `STRIPS` its name and what it shows, and its height if it is a strip
2. [layouts](../../ui/src/layouts.ts) `LAYOUTS` `LAYOUT_ABOUTS` where it stands. Its number key goes by its place. `look` has the 6 in `lookCommand`
3. [Workbench](../../ui/src/Workbench.vue) `titleOf` what is drawn in it, under the name of the pane

### the look

1. [themes](../../ui/src/parts/themes.ts) `THEMES` the five colors of each theme
2. [typefaces](../../ui/src/parts/typefaces.ts) `PAIRS` the two typefaces that go together
3. [the EQ](../../ui/src/kinds/eq.ts) `stamp` the small picture on a block, in the file of its kind
4. [curves](../../ui/src/parts/curves.ts) `compPaint` `tailPaint` `echoPaint` `linesPaint` the large ones

Sizes and spaces that every part shares are in `ui/src/parts/base.css`. Each part keeps its own styles at its end. What all of it should look like is in the [style guide](../style-guide/README.md).

### add a reading

1. [features](../../crates/core/src/features.rs) `Profile` `SCALARS` `measure` measure it
2. [compare](../../crates/core/src/compare.rs) `tol` `advise` `analyse` give it room for error, words and a row
3. [mixer](../../crates/core/src/mixer.rs) `play` what each setting does to it
4. [recipe](../../crates/core/src/recipe.rs) `solve` which unit should bring it closer
5. [comp](../../ui/src/kinds/comp.ts) `judge` `hears` the kind of block whose word should say so, in its own file

### add a unit

1. [mixer](../../crates/core/src/mixer.rs) `Settings` `play` what it does to the readings
2. [recipe](../../crates/core/src/recipe.rs) `Unit` `UNITS` `targets` `solve` how meek sets it, and when
3. [kind](../../ui/src/kinds/kind.ts) `Kind` what the page has to know about it, in a file of its own beside this one
4. [all](../../ui/src/kinds/all.ts) `LIST` a line for that file. Its names, its knobs, what can be typed, its small picture, its words and its plug-ins come from there
5. [types](../../ui/src/types.ts) `Settings` how core gets it
6. [chain](../../ui/src/chain.ts) `UNITS` `BYPASS` `ID` `fromSettings` `toCoreBlock` `fromCore` its place in the chain, and in those settings
7. [desk](../../ui/src/desk.ts) `Desk` `deskFor` `uses` `without` its knobs on the desk
8. [goal](../../ui/src/goal.ts) `each` `firstWords` its place among the others
9. [graph](../../ui/src/graph.ts) `chain` how it sounds on the page
10. [sound](../../crates/core/src/sound.rs) `beside` `add_to` `dry` how it sounds in a finished song
11. [open](../../ui/src/open.ts) `openBlock` the block when it is open

## After a change

- Changed `crates/core` or `crates/web`? Run `./scripts/wasm.sh`, because the page has its own copy.
- A changed rule needs a test that fails without it. For readings and advice that is [behaviour.rs](../../crates/core/tests/behaviour.rs), for settings [mixer.rs](../../crates/core/tests/mixer.rs), for the server [serve.rs](../../crates/cli/tests/serve.rs), and for the page the `.test.ts` beside the file.
- `./check.sh` runs every check. GitHub runs the same ones, but on a pull request only those breaks that it could let through.
- A new, moved or renamed source file belongs in this map. `node docs/guides/map.mjs` says what is missing, and GitHub's check fails until it is there.

## Everything else

| File | What it does |
|---|---|
| [demo-song.mjs](../../scripts/demo-song.mjs) | writes the hosted page's song from scratch |
| [demo.sh](../../scripts/demo.sh) | mixes that song, and has meek measure it |
| [wasm.sh](../../scripts/wasm.sh) | builds core for the browser |
| [copies.mjs](../../scripts/copies.mjs) | gives every open pull request a copy of the site to try |
| [pictures.mjs](../../scripts/pictures.mjs) | takes the pictures that go online with the site, some of them from [drawings](../drawings/README.md) |
| [chrome.mjs](../../scripts/chrome.mjs) | opens a built site in Chrome, for those pictures and for the checks |
| [mutants.sh](../../scripts/mutants.sh), [mutants.tsv](../../scripts/mutants.tsv) | break the Rust code on purpose, one way at a time: the tests must notice |
| [ui-mutants.mjs](../../scripts/ui-mutants.mjs), [ui-mutants.json](../../scripts/ui-mutants.json) | the same for the page |
| [recordings.sh](../../scripts/recordings.sh), [recordings.tsv](../../scripts/recordings.tsv) | fetches real singers and a real song, and shows how well meek reads them |
| [recordings.rs](../../crates/cli/tests/recordings.rs) | mixes them in known ways, and holds meek to the table in [trust.md](trust.md#real-recordings-every-week) |
| [command.rs](../../crates/cli/tests/command.rs) | runs `meek finish` on a made-up song, and looks at what it prints |
| [oracle.rs](../../crates/cli/tests/oracle.rs) | checks meek on a real song with a known answer. It needs your files. |
| [mixing](../../crates/cli/tests/mixing/mod.rs) | the chain that makes an original out of a dry voice, for all three |
| [page.rs](../../crates/web/tests/page.rs) | asks core the way the page does |
| [heard.test.ts](../../ui/src/heard.test.ts), [fake-song.ts](../../ui/src/fake-song.ts) | types lines into the page with the real core behind it, and holds what is heard after each. The second one makes up its song. |
| [Page.tla](../statechart/Page.tla) | a model of the page: picking songs, checking and playing, in every order |
| [build.rs](../../crates/cli/build.rs) | puts the built page inside the `meek` program |
| [two-track probe](../../experiments/two_track/README.md) · [probe.rs](../../experiments/two_track/probe.rs) · [run.py](../../experiments/two_track/run.py) | checks how vocal gain responds to two inputs without a reference song |
