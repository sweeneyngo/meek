<h1><a href="https://ifuxyl.dev/meek/"><img src="https://ifuxyl.dev/meek/pictures/banner.png" width="740" alt="meek"></a></h1>

## AA v1 preview · Start a two-track REAPER session

Export a dry vocal and instrumental from the same time zero, including any leading silence. With FFmpeg and ffprobe on PATH, run

```sh
meek prepare --vocal vocal.wav --inst backing.flac --out cover
```

In a blank English REAPER project, load and run `cover/Open Meek.lua` once. It saves `cover/Meek.rpp`. Open that project for subsequent edits. Use a fresh directory for every new run. Add `--neutral` for unchanged levels or `--json` for a machine-readable report.

[AA guide and test evidence](docs/guides/prepare.md) · [Private listening protocol](docs/qa/prepare-ab.md)

## v0 reference workflow

Get your vocal to sit on the off-vocal the way the original singer's does, without having to know what every knob does first.

[![The chain of blocks along the top, each with its word: the EQ and the compressor match, the reverb is dry. Below it the reverb is open with its knobs, beside twelve readings against the original. The song runs along the bottom.](https://ifuxyl.dev/meek/pictures/page.png)](https://ifuxyl.dev/meek/)

Give meek the original song, its off-vocal and your vocal. It hears how the original's voice sits on the music, says where yours is off ("Dull", "Dry", "Too quiet"), and sets an EQ, a compressor, a reverb, a delay and a fader that get it there. Turn any knob and you hear it at once, against the original, at the same spot in the song. A mixer beside them shows the same settings the way REAPER, FabFilter and Valhalla plug-ins, or Ableton Live ask for them.

**Try it:** <https://ifuxyl.dev/meek/> opens on a demo song with every knob live, also on a phone. It is rebuilt on every push to `master` (`scripts/demo.sh` makes the song from scratch, and there are no recordings on the site).

## How it works

<a href="https://ifuxyl.dev/meek/guides/#how"><img src="https://ifuxyl.dev/meek/pictures/apart.png" width="740" alt="Pictures of sound: the original song, minus its off-vocal, is the singer."></a>

[See and hear it step by step](https://ifuxyl.dev/meek/guides/#how): meek takes the music away, finds every sung line, and sets one unit at a time to bring your vocal to the original's.

## Get it

meek runs on your own machine, and nothing leaves it. To build it you need Rust and pnpm, and ffmpeg on your `PATH` to read audio files.

```sh
./scripts/wasm.sh                        # what the page uses to follow your knobs
(cd ui && pnpm install && pnpm build)    # the page, built into the binary below
cargo install --path crates/cli          # installs the `meek` command
meek serve                               # then open http://127.0.0.1:7878
```

The Rust toolchain is pinned in `rust-toolchain.toml` (Rust 1.88), and pnpm in `ui/package.json`.

## Finish a song

One command, from your vocal to a song you can listen to. Give it the original, its off-vocal, and what you sang over that off-vocal:

```sh
meek finish snow-halation --full "Snow halation.flac" --inst "Snow halation (Off Vocal).wav" --vocal my-take.wav
```

It hears how the original's voice sits, sets the EQ, compressor, reverb, delay and level for yours, puts it on the off-vocal, and brings the song to the original's loudness, with peaks at -1 dB at most by the usual meters. An original that was pressed very loud is hard to reach without hearing the limiter, so there the song ends quieter, and meek says by how much. `snow-halation finished.wav` is then beside your vocal, and nothing is ever written over. For the next take, `meek finish snow-halation --vocal take-2.wav` is enough. With `--full` and `--inst` again, a song you know stays as you set it up.

Before it makes the song, it says what it can't save: a take in another key, lines you don't sing, clipping, noise, what sounds after your lines, such as the room or a note you hold longer, and a reverb that it had to guess. At the end it says what is still not like the original. It stops when the original and the off-vocal are swapped, are the same recording or don't belong together, when your vocal has the music in it, or when it fits the song nowhere. `--anyway` goes on all the same.

**What to expect.** A clean take that is in tune and in time gets a mix that sits like the original's. meek doesn't tune, shift words that come early or late, take a room out of a recording, or add the doubles and harmonies of a stacked chorus. The level follows the original line by line, and a word that is much louder or quieter than its line goes back towards it, unless the original does the same there. meek can't tell a slip from a word that you mean to be quiet: `--no-words` leaves them all as you sang them. A chorus that has clearly more reverb or an echo in the original often gets them too, and meek says so if it does. Everything else is set once for the whole song. The EQ goes a part of the way to the original's tone, and `finish` says how far off yours still is. Some of what it takes on is the other singer's own voice, not their mix, and on a good, plain take it is [worse than no EQ](docs/guides/trust.md#another-singer). If the song makes you sound like somebody else, make it again with `--no-eq`. meek measures and can't listen, so do that before you publish.

**On the page it is one button.** Drop the original, its off-vocal and your vocal, in any order. Press `finish`, press `save`. A file that doesn't fit is named before you press anything. You get the same song as from the command. Whatever you have set yourself there stays, also a block that is off and one you keep with `keep mine`, and meek finds the rest. A knob that you turn counts all through the song, also where meek had something else for the chorus. The song has the whole screen then: play it, save it, and switch between it, the original and your take as it came, all as loud as each other. The blocks are one press away. `you` plays the finished song itself until you turn a knob. After that you hear your blocks as they are now, without what only the file has: the limiter, words evened out, the off-vocal as loud as it is in the original at each moment, silence in the long rests, a part's own reverb and echo, and the fade at the end. Press `finish` again, and it is all in there. The finished song is still there after a reload and the next day, with its knobs, until your next take.

## Match a song

1. **Drop three files, in any order:** the original song, its off-vocal, and your vocal. The first two should be from the same release, and lossless if you can. If you have the original's voice alone, drop that too: reverb and delay are much easier to hear in it. meek listens to each and says what it takes it for. One that doesn't fit is named in its own place, and the others stay. If two of them are the wrong way round, `swap` turns them.
2. **Press `mix`** to go to the blocks, or `finish` for the finished song. With `sing later` the song waits in the list until you have a vocal. Only want to know how your whole mix compares? Give it as your vocal, and press `check my mix`.
3. **Press `match`,** or `finish` for the whole song at once. `match` sets what is off, one block after another, and each block's word turns to `match` when nothing is off there. The EQ may say `set` instead: another singer has another tone, so meek only goes a part of the way and says what it leaves. That may be your voice. If your render already has too much of something, such as compression, the open block says what to change in your project. To do it yourself, turn the knobs: the blue number under each one is where meek would put it. The layout `review` goes through what meek would change, one block at a time. `undo` takes back every step, and `reset` all of them at once.
4. **Switch between `original` and `you`** while it plays, or turn the music off to hear either voice on its own.
5. **Copy the settings into your DAW.** Type `show in your DAW`, or pick it from the title of a pane, and say which one you mix in. Put them after what you already use on the vocal. [In your DAW](https://ifuxyl.dev/meek/guides/#daw) shows which track each one goes on.
6. **Render again, drop the new file on the page and press `listen to it`,** to check the real thing.

<a href="https://ifuxyl.dev/meek/guides/#daw"><img src="https://ifuxyl.dev/meek/pictures/daw.png" width="740" alt="A mixer: EQ and compressor on the vocal track, reverb and delay on tracks of their own, and beside it meek's EQ with the same settings in ReaEQ."></a>

Whatever you can press, you can type: `/` opens the last line of the page, and a list shows what fits. Space plays and stops, `a` switches between the original and you, `v` takes the music away, the arrow keys skip 5 seconds, `m` matches, `[` and `]` go from block to block, and `u` is undo. [Commands and keys](docs/style-guide/commands.md) has all of them, and says which are still to come.

Every song you add is kept with its files on your machine. Songs measured from the command line show up on the page too.

## On the command line

You can't read plugin settings out of a finished record: many EQ, compression and reverb settings produce the same sound. What you *can* measure is the relationship between the vocal and the instrumental: how loud, how steady, how bright, how wet and how wide the vocal sits against the inst. meek measures that relationship in the original release and in your mix, and tells you what to change. That gives every cover the same baseline: "sits on its inst the way the original did". The page works from these same measurements.

1. **Measure the original once per song.** Give it the full version and the off-vocal from the same release (the same off-vocal you mix on):

   ```sh
   meek reference snow-halation --full "Snow halation.flac" --inst "Snow halation (Off Vocal).wav" --save-vocal orig-vocal.wav
   ```

   This subtracts the off-vocal from the full version to recover the original vocal, including its reverb. Listen to `orig-vocal.wav`: if it's clean, the numbers are good. If you have the official vocal stem, pass `--stem` and the subtraction is skipped.

2. **Mix in REAPER as usual,** with the off-vocal starting at 0:00.

3. **Render your vocal bus with its FX returns** (solo the vocal and its reverb/delay returns, bypass master FX, render from project start), then check it:

   ```sh
   meek check snow-halation --vocal my-vocal-bus.wav
   ```

   Or render the whole pre-master mix and pass `--mix my-mix.wav`; the off-vocal is subtracted for you.

   You can run it on the dry UTAU render too: the report is then a full recipe from scratch.

   The report is about your vocal in the middle and at its place in the song. If your file had it on one side, late, clipped or with music in it, the first lines say so.

4. **Apply the report top to bottom and re-check** until the rows say `ok`:
   - **Tone:** EQ bands to type into ReaEQ, and what they leave because it may be your voice. A render with those bands in it is known, so they aren't asked for twice.
   - **Level:** the static level change, already corrected for the EQ.
   - **Sections:** per-section level against the original (verse vs chorus), then **phrase rides** for what is left, with timestamps. `timeline.html` shows both.
   - **Compression and de-essing:** set these against the original's numbers.
   - **Space:** reverb send, decay (RT60), tone (high cut) and width, then the delay: time, send level and feedback.

5. **See your baseline across songs:**

   ```sh
   meek baseline
   ```

   This prints every song's original and your latest check side by side, plus a "house" median of the originals. `check` also shows the house column, so you can see when a song's original is unusual for your catalogue.

Data lives in `~/.local/share/meek` (override with `MEEK_HOME`): per song, `reference.json` (the original's measurements), `tracks.bin` (the off-vocal's analysis), `voice.wav` (the original's voice on its own), `notes.bin` (the notes it sings), `check.json` (your latest check in full), `vocal.wav` and `rig.bin` (that vocal and what the page needs to change it), `finished.wav` and `finished.json` (the song that the page finished from it, 17 MB a minute), `made.json` (which takes became a song, and which you saved), `takes/` (every check in full, for the page to look back at), `checks.jsonl` (one line per check), `timeline.html`, and under `files/` what you dropped on the page, with `names.json` for what you call it. Measuring the original again clears your latest check, because its phrases may have moved. The finished song goes with the check it was made from.

On a 4-minute song, `reference` takes about 1.5 to 2 s and `check` about 1.3 s, or 1.5 to 2 s for a whole mix. `finish` takes about 4 s, or 3 s for a song it knows, and up to 1.4 GB of memory, which `serve` gives back after each. All of it on four cores of a laptop (M3 Pro).

## Code layout

`crates/core` does all the listening and solving. `crates/cli` is the command line and the local server, `crates/web` is core built for the browser, and `ui` is the page.

[Map of the code](docs/guides/map.md) says what every file does, what happens when you turn a knob, and where to change what. There is also [a version you can press](https://ifuxyl.dev/meek/guides/#map).

How the page should look is in the [style guide](docs/style-guide/README.md), with a working prototype of every part. The real parts are in `ui/src/parts`, and [the parts page](https://ifuxyl.dev/meek/parts/) shows each one live.

Why it should look like that, and why things are built in the order they are, is in the [decisions](docs/decisions/README.md). The star and its files are in [docs/logo](docs/logo/README.md).

## What it measures

Twelve things, read in both voices along the original's lines: seven while someone sings (level, swing, evenness, tone, presence, esses, width) and five in the rests after them (reverb, its decay, tone and width, and the delay). [What meek hears](docs/guides/ears.md) says what each one listens to, how close is close enough, which knob turns it, and when meek says nothing. You can also [see and hear each one](https://ifuxyl.dev/meek/guides/#ears) on the demo song.

The page doesn't guess what a knob will do. For each turn it works out what `check` would read from a render with those settings: the EQ's effect on every band, the compressor's gain (5 ms attack, 80 ms release, hard knee), the reverb's and delay's energy after each word, and the volume moves. The recipe starts from the report and adjusts each unit until that prediction matches the original, twice through the rack, because each unit changes what the others need. Under a delay, the reverb's length comes from how loud the sides of the tails are, because the repeats stay where the voice is. The delay itself is fitted at the time the original's has, and a check looks for yours at that time first.

## How far to trust it

meek is as good as the files it gets. On the demo song with strings added, a perfect copy of the original's vocal is a match on every block if meek gets the singer's own track, two lossless files, or one lossless file and a 320k mp3. The worse the files, the more it gets wrong or says nothing about. And what only one part has, such as a phone voice in the verse, meek names but can't set, because it sets each unit once for the whole song. Only `finish` can give a part its own reverb and echo.

[How far to trust it](docs/guides/trust.md) has it tried on seven kinds of files, ten ways of mixing and real recordings, and says what is left to your ears. You can also [hear the files and the mixes](https://ifuxyl.dev/meek/guides/#trust).

## Validation

`./check.sh` runs everything that needs no audio files: the page's lint, tests and build, `cargo fmt --check`, `cargo clippy -D warnings`, the Rust tests, and both mutation runs. GitHub runs all of it on each push to a pull request, but of the mutation runs only the breaks that the pull request could let through, such as those in the files it changes. Every Monday it runs all of them. After a merge, everything but the mutation runs is checked once more on `master`. A pull request can only be merged into `master` once its checks `test`, `site` and `breaks` have all passed. GitHub also builds the whole site, and presses everything in [the guides](docs/guides/README.md) and [the parts page](https://ifuxyl.dev/meek/parts/). An open pull request, unless it comes from a fork, has a link to its own copy of that site, to look at and listen to before it is merged.

- **Analysis tests** (about 2 s). A synthetic song with a known vocal. Known changes are applied to the vocal: gain, a single-phrase ride, a section ride, EQ, compression, reverb of known decay and tone, a delay of known time, a missing phrase, injected bleed. Each must produce exactly the matching advice, and the unchanged vocal must come back all `ok`. They also cover subtraction and alignment, pitch from C2 (65 Hz) up, the 0.1–0.3 s reverb window, section detection and the chart.
- **Recipe tests** (about 15 s). Vocals that are dull, uneven, quiet, or up against an original with a reverb or a delay get a recipe. The recipe is then really applied to the audio, the render is measured again, and nothing may be left to fix. What the page predicts for a chain must also be within 0.8 dB of what a real render of it measures. A noisy recording and an unfinished take must get the advice their clean and finished versions get.
- **Server tests** (about 3 s). They start `meek serve` on the synthetic song and go through the page's calls: upload the original and the off-vocal, measure them with named sections, upload a vocal 3 dB too loud and check it ("lower the vocal 3.0 dB"), then fetch what the page plays and changes. They also confirm the server refuses other hosts, cross-site writes, path tricks in song names and file extensions, unknown upload slots and a render with no voice in it, and that a file it can't read is named the way the page names it.
- **Finished songs.** Core's own test plays a chain and holds the sound to what `match` said it would read, and the last step to its loudness and its peaks. Another runs `meek finish` on a made-up song with a late take that misses a line: the song has to be as loud as the original, the same from a quieter off-vocal, and never written over another. A rough take has to be told what is wrong with it, by a check too, and wrong files are refused. What you have set yourself has to stay.
- **Page tests** (about 1 s). The knobs, the words, each DAW's settings, and the page's timing rules, replayed with a fake API, fake audio and the real rules from `crates/web`:
  - Picking another song stops the old one at once, before the new one loads.
  - A check that finishes after you've moved to another song doesn't replace what you're looking at. Its result is there when you come back, even if an older load of that song lands later.
  - One check runs per song at a time.
  - Switching between the original and you keeps playing, even in the moment before the sound starts, and lands on the same point of the song.
  - Only the latest of several quick turns is measured, and a knob that is moving by itself stops as soon as you take it.
  - However fast a knob turns, your voice never dips between one setting and the next.
  - A match always comes to an end, even for a vocal it can't bring all the way, and is one step for `undo`.

  The first four come from a model of the page in `docs/statechart/Page.tla`, checked with TLC: all five rules hold over 6,163 states. The first version of the page failed three of them, each confirmed in a real browser before it was fixed.
- **Mutation runs.** `scripts/mutants.sh` breaks the Rust code in each way listed in `scripts/mutants.tsv`, on copies in `target/mutants`, and `scripts/ui-mutants.mjs` breaks the page in each way in `scripts/ui-mutants.json`. Every break must fail the tests, and a Rust break that doesn't build counts as missed. The Rust run builds meek once for each break, so it takes a while. The list also names the test that caught a break last: that one runs first, and all the others if it lets the break through. GitHub splits the run into up to 16 parts that run side by side. Give it a word to run only the breaks with that word in their line.
- **Real recordings** (about two minutes, on GitHub every week and on pull requests that change core). `./scripts/recordings.sh` fetches 27 real singers and a real song, mixes them in four known ways, and has meek read each mix from lossless files and from mp3s. It fails when a reading is further off than [its table](docs/guides/trust.md#real-recordings-every-week) allows, or missing. The credits for the recordings are there too.
- **A real song** (opt-in, needs your files). `crates/cli/tests/oracle.rs` builds an "original" from a real off-vocal and a vocal of yours, through a known chain, and says how far off meek's readings of it are. [Its results on Snow Halation](docs/guides/trust.md#a-real-song), and how to run it.

### The port from Python

meek was first prototyped in Python/numpy, then ported to Rust. The port was checked against the prototype on 17 reports, covering synthetic and real audio, with and without a stem, `--mix`, user section markers and an mp3 reference. 548 of 550 report lines were byte-identical, and the other 2 differ by one in the last printed digit. Phrase spans and sections were identical, except two phrase ends 10–20 ms apart on the bleedy mp3 reference. The remaining gaps come from single-precision rounding, and the largest are in bands about 120 dB below the loudest band.

| 4-minute song | Python, when meek was ported | Rust now, on four cores |
|---|---|---|
| `reference` | 20.2 s, 1.09 GB peak | 1.5 to 2 s, 0.90 GB peak |
| `check` | 7.5 s, 0.51 GB peak | 0.5 s, 0.31 GB peak |

The speed comes from running the spectrum analysis on all cores; the arithmetic is the same. The report's "95% interval" for the level difference became an exact order-statistic interval of the median (deterministic) instead of a random bootstrap, so both versions could be compared line for line.

## Negative results

- **Delay gate by cross-phrase agreement** (share of gaps whose own best lag is within ±20 ms of the pooled best): reverb-only vocals scored 0.00, but the real wet oracle scored only 0.29–0.36 against a 0.3 threshold, too fragile. **Share of gaps where the pooled lag is in their top 10%** let reverb-only through (0.71–0.79) and missed a 300 ms delay under a 2 s reverb (0.43). **Mean correlation at the pooled lag** separates them: reverb-only 0.09–0.24, delays 0.50–0.91. The gate is 0.35.
- **Delay level** reads about 3 dB hot on synthetic delays at every delay time (cause not pinned down); advice only fires on a ≥ 4 dB difference.
- **Fitting an echo at whichever time sounds strongest in your rests** jumped between the echo's own time and twice that, from one try to the next. On a four-minute vocal it ended at −9.5 dB with 2 dB of fall, where the original has −14 and 6, and the reverb grew to 6.1 s beside it. meek now listens at the original's time.
- **Making a reverb longer until the rests are as wide as the original's** never ended beside an echo that was too loud: the echo stays in the middle, so the rests stayed narrow, and the reverb grew to 8 s. Now their sides only have to be as loud as the original's, and those are the reverb's alone. **Stopping it as soon as the rests are as wet** ended that too, but many reverbs came out too short: on 263 songs it left 267 readings to fix, as many as before, and the sides leave 203.
- **Taking an echo as it was read whenever the reverb hides it** left the reverb's share in it. **Fitting it without an end** turned some down by 8 dB and more, because under a long reverb or in short rests the reading hardly follows. Now it is fitted wherever there are rests enough, and ends at most 4 dB under what was read.
- **Hearing your echo wherever it sounds strongest** called a right one wrong: a match sets 380 ms, and the check hears 760, or none at all. meek now listens at the original's time first. **Listening there with the gate that finds an echo** took wrong ones for right: in 194 made-up mixes, 53 with an echo of half the original's time, and 136 with one 10 % longer. An echo's level in the rests follows the line best at its own time, and that tells them apart: the best time has to be the original's, and no much shorter one may come near it. **Comparing only whole steps of 10 ms** lost an echo 4 % beside the original's time, though 5 % is close enough. The best time is now read between two steps.
- **Reading the original's echo where the notes in its rests match best** gave twice its time in 146 of 501 made-up songs. A loud first repeat counts as part of its line, so the rest begins with the second one, and the voice's last note is held against that. meek now tries a half and a third of that time too, and takes the one that the whole row of repeats follows best, beginning before the line's end: 142 of the 146 come out right, and none that was right changes. **Ending each line where its voice does** lost 35 that were right and heard an echo in 5 of 69 songs without one. **Taking the shorter time where the rests alone follow it nearly as closely** did as well there, but in 210 songs that no rule had been tried on it halved 5 of the 69 that were right, all with notes at half the echo's time. The row halved none. In 13,697 echoes that were added by calculation it does shorten 191 of 13,063 right times. **Asking a shorter time for a clear lead** would save about a third of those, but leaves 3 more of the songs wrong. **Asking the whole row if there is an echo at all** lost 22 echoes, and **checking yours that way too** let 7 pass that come at half the original's time.
- **Delays of 0.75 s or longer** go undetected when the phrase gaps are shorter than two repeats.
- **Section labels** (SAME = 0.3 RMS between z-scored section means) were tuned on one real off-vocal plus synthetic songs; expect to name sections yourself with `--sections` on some songs.
- **Very wet vocals still merge phrases about 1 s apart.** With a 3 s reverb at −2 dB plus a delay, a 1.0 s gap never drops 12 dB below the phrase for 0.4 s, so those two phrases read as one; gaps of 1.2 s and longer split. Both the Python and Rust versions behave identically on this audio. The test pins the boundary rather than hiding it.
- **Wet references merged phrases**: a long reverb or delay filled the gaps, so a 20-phrase song read as 14 and decay/delay were unmeasurable. Phrases now split where the level stays ≥ 12 dB under the phrase median for ≥ 0.4 s.

- **Refitting the subtraction gain every 2 s** fits the vocal itself and cancels it: the recovered level came out at −26.7 dB instead of about −8.5 dB. Removed.
- **One gain per frequency, fitted over the whole song,** is bent by the voice where the two line up, so music stays behind even where nobody sings. meek now fits it three times. From the second time on a moment counts by how little the last gain left over in it, so the moments without the voice count the most. In 120 made-up songs whose voice rests for at most 15 % of the time, the first gain left −25 dB of the music in the middle song, and the third leaves −45 dB.
- **Fitting it again from only the quietest quarter of the song** needs a voice that rests that long. In the same songs it left −27 dB, and in 8 of them up to 5 dB more than the first gain.
- **Fitting it again from only the moments that pay** left −41 dB there, but a band that didn't play in any of them never got a gain of its own, and one song kept 7 dB more of its music than with the first gain. Picked for each third of an octave by itself, a short loop whose voice follows its chords kept its music as before (−13 dB, now −27): one band can't tell such a voice from music that was taken out well.
- **Keeping a new gain only if it holds up in moments it was not fitted on** threw out the right one in that loop.
- **Fitting it a fourth time** took another 1 to 2 dB out of lossless files and nothing out of mp3s, for as much time as each time before.
- **A gain fitted with a level for each frame, then used without one,** is off by the usual level. An encoder leaves holes in the music, so with two 128k mp3s that level was about half, and the gain came out too loud: −6.8 dB of the music left. The gain now takes the usual level on, and −8.8 dB are left. Moments when only the off-vocal plays have a level of 0. Counting them left 4 to 5 dB more in songs shorter than their off-vocal.
- **One level for each frame, all through the song,** follows the voice where there is no limiter to follow. Once the gain was close, that was most of what stayed: −21 dB of the demo song's music, and −96 dB without it. meek now keeps the level only in the seconds where one found from half of the frequencies leaves less in the other half. Each moment counts by the share of its own leftover: counted by energy, the sung moments had the level left out just where a limiter was still letting go.
- **The quietest seconds don't say how much music is left in the rests.** On the demo song with strings, mastered loud, they have −122 dB of it, and the rests have −51 dB, because the limiter is still letting go as a line ends. That was enough to make the reverb's lows read 3 dB too loud. meek now also guesses the leftover of every frame, from how far off its level may be and how much that level moves inside the frame.
- **How far two halves of the frequencies disagree on that level** is too careful a guess by itself. In a rest without treble they disagree a lot, even where no level is used. With real voices and lossless files meek then left out 5 readings of 48 that it had right. **How far off 1 they both find it** can be the voice's doing, and left out more from loud masters. In a rest the smaller of the two counts now, and 2 are left out. On five masters of the demo song, 1 to 8 dB too hot, that was 1 to 8 dB under the truth.
- **The quietest seconds don't say how much music is left under the singing** either: an encoder leaves up to 5 dB more there. Of a real voice in one 320k mp3, meek asked for 6 dB more at 16 kHz, though it had the very same voice. A band of the tone now takes 8 dB over the music left over, where it took 6. In 100 made-up mixes each with one 320k mp3, two of them, and two 128k mp3s, the ones with a wrong EQ went from 31, 30 and 46 to 1, 0 and 0. For that, one band in twenty is left out. 10 or 12 dB caught no more.
- **Copying the other singer's tone all the way** took the voice further off than no EQ at all. With the same known mix on two real singers, meek knows what each should sound like. In nine such pairs its EQ ended 5.1 dB from that, no EQ 1.9, and going 0.4 of the way 2.1. So on plain takes a careful EQ is no better than none, and in ten more covers with a plain microphone and a gentle mix it was worse: 1.6 dB and not 0.8. It pays where your vocal is duller than the original's: in four such pairs no EQ ended 4.8 dB off, 0.4 of the way 3.7, and all of it 5.7.
- **Leaving at most 4 dB of such a gap,** so that a very dull vocal gets more, ended further off with it than without: 2.22 dB instead of 2.13 in the nine pairs, and 3.93 instead of 3.52 in the four dull ones it was made for. No band of the gap counts for more than 12 dB instead, because shelves on top of each other put 14 dB of treble on an ordinary vocal.
- **Holding all bands together to what one may do,** 4.8 dB, so that a bell and a shelf in one place don't add up to 8: of thirty covers it brought two nearer, by 0.3 and 0.5 dB, and took five further off, by up to 0.7. Those five lack treble, and there both bands are needed. Over all thirty 2.0 dB either way.
- **Working the EQ out beside the compressor** came 0.1 dB nearer in five covers, all of it from one. But then a compressor that turns changes what the EQ should be, and a match has no end by itself.
- **Telling a dull microphone from a dark voice** by how far off the tone is: 63 % of vocals made 8 dB duller from 4 kHz stay under any limit that lets two voices pass. meek says that it can't tell.
- **A cut of 24 dB an octave** ended no nearer than one of 12. Of a phone voice, high cut only, it left 6.7 dB, and 12 left 6.1. **A low cut without a high one** can't be told from a whisper, a singer an octave higher or a microphone far away, so meek only asks for one beside a high cut.
- **An original whose echo joins its lines** has few rests, and in two of them any reverb could pass for an echo. What tells them apart is the width: repeats stay where the voice is, and a reverb spreads. A delay found that way isn't fitted to your vocal, because those lines end in echoes, where a dry voice has nothing: fitting put it as loud as the voice.
- **How far repeats are over the music left over** doesn't say whether a delay was read right. In ten made-up mixes the first repeat was 0 to 5 dB over it where the delay was wrong, and 0 to 6 dB where it was right. How much they fall does better: what is left of the music hardly falls at all.
- **A reverb's tone, and that there is no delay,** used to need 16 dB over the music left over. They were right from 12 dB on, in 540 made-up mixes. A delay was missed at 10.8.
- **A lower limit for the decay** didn't pay: from 14 dB on it would show 6 more that were right in 300 mixes, but one was 0.44 s off at 13.4.
- **A lower limit for the reverb's width** looked much better than it was. What is left of the music is mostly wide, so it covers the sides of a narrow reverb: one read 5 dB too wide with 16 dB of room. With the sides 6 dB over the music, 6 dB of room seemed enough: 205 of 540 were right and none wrong, where 109 are shown now. But sometimes the music is left in the middle, as when the off-vocal lacks a part, or mono music comes from an mp3. Then a reverb reads too narrow: 13 of 66 mixes made for that were 3 to 7 dB off. A rule for both the middle and the sides needed 9 dB, and got by with 0.06 dB to spare. So the width keeps its 16 dB, and the sides need their 6 as well.
- **The level of a frame** says how much is left under the singing, but only of the treble, because more than half of all frequencies are over 9 kHz. There it catches masters that are pressed in bands (20 wrong of 100, now 1). Holding every band to it left out 5 of 43 good ones with two real mp3s.
- **A master pressed lightly in three bands** still has more music in the rests than meek thinks: after a line each band lets go by itself, and the level of a frame doesn't show that. In 35 of 40 dry originals meek hears a reverb, 14 to 33 dB under the line. When more music stayed behind, it said nothing about them. None of the guesses above catches it.
- **Two mp3s made the same way from the same start** have the same mistakes while nobody sings, and those cancel out. So the quietest seconds don't show them, and the tone is wrong in all of 200 made-up mixes, as it was before.
- **Reading a reverb's lows from only the bands the music doesn't hide** was up to 5 dB off, because no reverb is even over its lows. If one of its bands is hidden, meek now says nothing about them.
- **Per-frame gain as plain least squares** works on real audio (−40 dB lossless) but is dominated by vocal-heavy frames on dense synthetic mixes (−27 dB). **Whitened least squares** fixes the synthetic case but breaks lossless real audio (−30 dB, wrong pitch). The median over bins is robust on all three.
- **Restricting that median to the inst's stronger bins** gained 1.7 dB on mp3 and nothing on lossless. Removed.
- **Using the mp3 vs a lossless full version** matters only after the limiter is tracked: before that, the limiter dominated both at about −25 dB.
