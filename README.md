# meek

Get your vocal to sit on the off-vocal the way the original singer's does, without having to know what every knob does first.

![A rack with EQ, compressor, reverb, delay and level, next to the same settings laid out for REAPER](docs/page.jpg)

Give meek the original song, its off-vocal and your vocal. It hears how the original's voice sits on the music, says where yours is off ("Dull", "Dry", "Too quiet"), and sets a rack of EQ, compressor, reverb, delay and level that gets it there. Turn any knob and you hear it at once, against the original, at the same spot in the song. The panel beside the rack shows the same settings the way REAPER, FabFilter and Valhalla plug-ins, or Ableton Live ask for them.

**Try it:** <https://ifuxyl.dev/meek/> opens on a demo song with every knob live. It is rebuilt on every push to `master` (`scripts/demo.sh` makes the song from scratch; no recordings are hosted).

## Get it

meek runs on your own machine, and nothing leaves it. To build it you need Rust and pnpm, and ffmpeg on your `PATH` to read audio files.

```sh
./scripts/wasm.sh                        # what the page uses to follow your knobs
(cd ui && pnpm install && pnpm build)    # the page, built into the binary below
cargo install --path crates/cli          # installs the `meek` command
meek serve                               # then open http://127.0.0.1:7878
```

The Rust toolchain is pinned in `rust-toolchain.toml` (Rust 1.88), and pnpm in `ui/package.json`.

## Match a song

1. **Add a song.** Drop the original song and its off-vocal, both from the same release and lossless if you can. If you have the original's voice alone, drop that too: reverb and delay are much easier to hear in it.
2. **Drop your vocal,** rendered from the start of the song: only your vocal, or your whole mix.
3. **Press the big button.** It sets what is off, one unit at a time, and takes you to the next. Each unit's light turns green when that part matches. If your render already has too much of something, such as compression, it says what to change in your project. To do it yourself, turn the knobs: the small arrow at each one is where meek would put it.
4. **Switch between Original and You** while it plays, or listen to either voice on its own.
5. **Copy the settings into your DAW.** Pick yours in the panel and put them after what you already use on the vocal.
6. **Render again and press New render,** to check the real thing.

Space plays and pauses, 1 and 2 switch between the original and you, V plays the voice only, and the arrow keys skip 5 seconds.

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

4. **Apply the report top to bottom and re-check** until the rows say `ok`:
   - **Tone:** EQ bands to type into ReaEQ.
   - **Level:** the static level change, already corrected for the EQ.
   - **Sections:** per-section level against the original (verse vs chorus), then **phrase rides** for what is left, with timestamps. `timeline.html` shows both.
   - **Compression and de-essing:** set these against the original's numbers.
   - **Space:** reverb send, decay (RT60), tone (high cut) and width, then the delay: time, send level and feedback.

5. **See your baseline across songs:**

   ```sh
   meek baseline
   ```

   This prints every song's original and your latest check side by side, plus a "house" median of the originals. `check` also shows the house column, so you can see when a song's original is unusual for your catalogue.

Data lives in `~/.local/share/meek` (override with `MEEK_HOME`): per song, `reference.json` (the original's measurements), `tracks.bin` (the off-vocal's analysis, so `check` doesn't re-read it), `voice.wav` (the original's voice on its own), `check.json` (your latest check in full), `vocal.wav` and `rig.bin` (that vocal and what the page needs to change it), `checks.jsonl` (one line per check), `timeline.html`, and under `files/` what you dropped on the page. Measuring the original again clears your latest check, because its phrases may have moved.

On a 4-minute song, `reference` takes about 3 s and `check` about 1 s.

## Code layout

- `crates/core` (`meek-core`): all the analysis, with no file or process I/O. `dsp` (spectra, subtraction, alignment), `features` (phrases, levels, tone, pitch), `space` (reverb and delay), `sections`, `compare` (the report and EQ fit), `mixer` (what meek would measure if your vocal went through a chain of effects), `recipe` (the settings that bring it to the original's), `plot` (the timeline page).
- `crates/cli` (`meek`): the command line, ffmpeg decoding, the data directory, and `serve` (a small local HTTP server: JSON API, audio with range requests, uploads, and the built page embedded at compile time).
- `crates/web` (`meek-web`): `mixer` and `recipe` compiled for the browser by `scripts/wasm.sh` (310 KB gzipped), so the page has no rules of its own. Run it again after you change `crates/core`.
- `ui`: the page. Vue 3 + TypeScript + Vite, scoped CSS, no other runtime libraries (50 KB gzipped). `session.ts` holds the songs, `sound.ts` and `graph.ts` play them through the browser's own effects, `rack.ts` holds the knobs and what to do next, `verdict.ts` puts a report into one word per unit, and `daw.ts` puts the settings into each program's terms.

How the page should look is in the [style guide](docs/style-guide/README.md), with a working prototype of every part.

## What it measures

Everything is measured over the original's phrases (found from the recovered original vocal), so yours and the original's are compared on exactly the same moments.

| Row | Meaning |
|---|---|
| Level vs inst | Median over phrases of vocal loudness minus inst loudness (K-weighted, as in LUFS). The "diff" includes the level change the suggested EQ causes. |
| Phrase-to-phrase swing | p90 − p10 of those per-phrase offsets. Large = inconsistent; fix with rides or a slow leveler. |
| Syllable dynamics | Median within-phrase p90 − p10 of 50 ms loudness. This is what compression changes. |
| Presence, worst 10% | Vocal vs inst in 1–5 kHz at the vocal's most buried 10% of moments, after matching level. |
| Esses p99 | Vocal vs inst in 5–10 kHz at the loudest 1% of moments, after matching level. |
| Reverb level | Vocal energy 0.1–0.3 s after each phrase ends, relative to the phrase (phrases followed by ≥ 0.8 s gap). A tail has to be 6 dB over the quietest moment of its gap, so a recording's own noise isn't taken for reverb. |
| Reverb decay, RT60 | A line fitted to the tail's decay in dB, extrapolated to −60 dB. It stops where the tail reaches the bleed or the recording's noise, and needs ≥ 0.2 s and ≥ 10 dB of fall. Not judged when either vocal has a delay, because its repeats hide how the reverb fades. |
| Reverb tone | The tail's spectrum relative to the phrase's own spectrum: highs (4–13 kHz) and lows (100–400 Hz) against mids (0.8–2.6 kHz). Negative highs = a darker reverb than the dry voice: set the reverb's high cut / damping. |
| Reverb tail width | Side over mid energy in the tail. A mono reverb return reads −60. |
| Vocal width | Side over mid energy while singing. A dry centred vocal is −60 (floor). |
| Tone | The vocal's own 1/3-octave spectrum relative to its loudness, yours minus the original's. Greedy fit of up to 4 bells and shelves to the shape; overall level is left to the level row. |

**Different voices.** Your UTAU voicebank may sing an octave or more below the original singer. Below 1.5 × the higher of the two median pitches, the spectrum is the voice rather than the mix, so the EQ fit starts above that. The report prints both pitch ranges and suggests a high-pass just below your lowest note.

**Settings.** The page doesn't guess what a knob will do. For each turn it works out what `check` would read from a render with those settings: the EQ's effect on every band, the compressor's gain (5 ms attack, 80 ms release, hard knee), the reverb's and delay's energy after each word, and the volume moves. The recipe starts from the report and adjusts each unit until that prediction matches the original, twice through the rack, because each unit changes what the others need. Under a delay, the reverb's length comes from how wide the tails are, because the repeats stay where the voice is.

**Delay.** A delay repeats the phrase's last syllable onsets in the silence after it; a reverb has no onsets. meek correlates the onsets in each phrase's last second with the gap after it, at every lag from 60 ms to 1 s, and reports a delay if the mean correlation at the best lag is ≥ 0.35 across at least 3 gaps. It prints the time in ms and as a note value at the song's tempo (found from the inst), the first echo's level under the phrase, and how much each repeat drops (feedback).

**Sections.** `reference` splits the song into sections from the instrumental alone: a novelty curve over 0.5 s blocks of band shape and loudness, cuts at least 8 s apart, snapped to phrase edges. Sections that sound alike get the same letter (A, B, …), so verses and choruses usually repeat. Name them yourself with `--sections "0:00 Intro, 0:14 Verse 1, 0:45 Chorus"` if the detection is off. `check` then prints, per section, the original's vocal level against the inst and yours, so a chorus that should sit 1.5 dB hotter shows up as a section ride instead of a scatter of phrase rides.

**Timeline.** `check` writes `songs/<song>/timeline.html` in the data directory: per-phrase vocal-vs-inst level, the original's against yours, over shaded sections. Hover a phrase for its numbers; a table view is under the chart.

**Missing phrases.** If your vocal is > 20 dB quieter than the original in a phrase (a line you didn't sing, or a harmony that's in the full version but not on the off-vocal), that phrase is listed and left out of the level. If there is no voice in it at all, it is left out of everything, so an unfinished take gets advice on what is sung.

## How far to trust it

`reference` prints the **bleed**: how much of the instrumental survived the subtraction. It's measured in the quietest-vocal 10% of one-second windows, relative to the inst.

- Lossless full version and off-vocal from the same master: about −40 dB. Everything is reliable.
- Lossy full version (320k mp3): about −33 dB. Level, tone and dynamics are still fine. Reverb readings run a few dB hot, and `check` prints "reference too bleedy to judge reverb" when the tail is within 6 dB of the bleed.
- Bands where the original vocal is within 6 dB of the bleed are left out of the EQ fit.
- Reverb decay, reverb tone and delay need the original's tail to sit at least 16 dB above the bleed: the decay fit stops 6 dB above the bleed and needs 10 dB of fall, and echoes need the same room. Otherwise those rows say "reference too bleedy to judge this" and the delay line says to set it by ear.

Use lossless rips when you can.

## Validation

`./check.sh` runs everything that needs no audio files: the page's lint, tests and build, `cargo fmt --check`, `cargo clippy -D warnings`, the Rust tests, and both mutation runs. GitHub runs all of it too: the mutation runs on every pull request, the rest on every push.

- **Analysis tests** (about 2 s). A synthetic song with a known vocal. Known changes are applied to the vocal: gain, a single-phrase ride, a section ride, EQ, compression, reverb of known decay and tone, a delay of known time, a missing phrase, injected bleed. Each must produce exactly the matching advice, and the unchanged vocal must come back all `ok`. They also cover subtraction and alignment, pitch from C2 (65 Hz) up, the 0.1–0.3 s reverb window, section detection and the chart.
- **Recipe tests** (about 15 s). Vocals that are dull, uneven, quiet, or up against an original with a reverb or a delay get a recipe. The recipe is then really applied to the audio, the render is measured again, and nothing may be left to fix. What the page predicts for a chain must also be within 0.8 dB of what a real render of it measures. A noisy recording and an unfinished take must get the advice their clean and finished versions get.
- **Server tests** (about 3 s). They start `meek serve` on the synthetic song and go through the page's calls: upload the original and the off-vocal, measure them with named sections, upload a vocal 3 dB too loud and check it ("lower the vocal 3.0 dB"), then fetch what the page plays and changes. They also confirm the server refuses other hosts, cross-site writes, path tricks in song names and file extensions, unknown upload slots and a render with no voice in it, and that a file it can't read is named the way the page names it.
- **Page tests** (about 1 s). The knobs, the words, each DAW's settings, and the page's timing rules, replayed with a fake API, fake audio and the real rules from `crates/web`:
  - Picking another song stops the old one at once, before the new one loads.
  - A check that finishes after you've moved to another song doesn't replace what you're looking at. Its result is there when you come back, even if an older load of that song lands later.
  - One check runs per song at a time.
  - Switching between the original and you keeps playing, even in the moment before the sound starts, and lands on the same point of the song.
  - Only the latest of several quick turns is measured, and a knob that is moving by itself stops as soon as you take it.
  - However fast a knob turns, your voice never dips between one setting and the next.
  - The big button always comes to an end, even for a vocal it can't bring all the way, and pressing it again never starts a move over.

  The first four come from a model of the page in `docs/statechart/Page.tla`, checked with TLC: all six rules hold over 6,163 states. The first version of the page failed three of them, each confirmed in a real browser before it was fixed.
- **Mutation runs.** `scripts/mutants.sh` breaks the Rust code in each way listed in `scripts/mutants.tsv`, on copies in `target/mutants`, and `scripts/ui-mutants.mjs` breaks the page in each way in `scripts/ui-mutants.json`. Every break must fail the tests, and a Rust break that doesn't build counts as missed. The Rust run builds meek once for each break, so it takes a while: GitHub splits it into 12 parts that run side by side. Give it a word to run only the breaks with that word in their line.
- **Real-audio oracle** (opt-in, needs your files):

  ```sh
  MEEK_OFFVOCAL=off-vocal.wav MEEK_VOCAL=utau-stem.wav cargo test --release -p meek --test oracle -- --ignored --nocapture
  ```

  It builds a fake "original" from a real off-vocal plus your vocal, through a known chain: EQ, 4:1 compression, a 1.6 s reverb with highs cut 4 dB, and a 400 ms delay at −16 dB with −6 dB feedback. That "original" is optionally mastered through a limiter and encoded to mp3. The oracle then checks that meek recovers the chain. Results on Snow Halation (off-vocal + UTAU stem), errors measured on the same phrases:

| "Original" given to `reference` | Bleed | Level error | Syllable-dynamics error | Reverb-level error | Width error | Tone error (rms, ≥ 300 Hz) |
|---|---|---|---|---|---|---|
| Lossless, no limiter | −40 dB | −0.02 dB | −0.02 dB | +0.05 dB | +0.05 dB | 0.21 dB |
| Lossless, limited master | −39 dB | −0.68 dB | −0.12 dB | +0.7 dB | +0.3 dB | 0.43 dB |
| 320k mp3, limited master | −31 dB | −0.64 dB | +1.3 dB | +2.7 dB | +0.7 dB | 2.2 dB |

Space, on the lossless reference without a limiter (truth measured on the wet vocal alone):

| Reading | meek | Truth |
|---|---|---|
| Reverb decay, RT60 | +0.13 s off | 3.9 s (the delay's feedback lengthens the 1.6 s reverb's tail) |
| Reverb highs vs mids | +0.36 dB off | −7.5 dB |
| Delay time | 390 ms | 390 ms (400 ms in the chain; the analysis resolves 10 ms) |
| Delay first echo | −14.6 dB | −14.7 dB |
| Delay feedback | −6.5 dB | −6.7 dB |

On the 320k mp3 reference the tail sits only 7 dB above the bleed, so decay, tone and delay are withheld rather than guessed.

The −0.6 dB level error in limited masters is real, not separation error. The vocal pushes the limiter harder in the full version than the inst alone does in the off-vocal, so the released vocal really is a little quieter against the off-vocal.

On the lossless reference, three checks behave as intended:
- The original's own vocal comes back all `ok`.
- The vocal +3 dB comes back as "lower the vocal 3.0 dB".
- A +4 dB push on a single phrase comes back as a −4.0 dB ride on exactly that phrase.

The dry UTAU stem gets the full recipe: add reverb to −15 dB, add stereo returns, and the EQ fit takes the shape mismatch from 2.7 to 0.7 dB rms.

### The port from Python

meek was first prototyped in Python/numpy, then ported to Rust. The port was checked against the prototype on 17 reports, covering synthetic and real audio, with and without a stem, `--mix`, user section markers and an mp3 reference. 548 of 550 report lines were byte-identical, and the other 2 differ by one in the last printed digit. Phrase spans and sections were identical, except two phrase ends 10–20 ms apart on the bleedy mp3 reference. The remaining gaps come from single-precision rounding, and the largest are in bands about 120 dB below the loudest band.

| 4-minute song | Python | Rust |
|---|---|---|
| `reference` | 20.2 s, 1.09 GB peak | 2.8 s, 0.73 GB peak |
| `check` | 7.5 s, 0.51 GB peak | 1.1 s, 0.30 GB peak |

The speed comes from running the spectrum analysis on all cores; the arithmetic is the same. The report's "95% interval" for the level difference became an exact order-statistic interval of the median (deterministic) instead of a random bootstrap, so both versions could be compared line for line.

## Negative results

- **Delay gate by cross-phrase agreement** (share of gaps whose own best lag is within ±20 ms of the pooled best): reverb-only vocals scored 0.00, but the real wet oracle scored only 0.29–0.36 against a 0.3 threshold, too fragile. **Share of gaps where the pooled lag is in their top 10%** let reverb-only through (0.71–0.79) and missed a 300 ms delay under a 2 s reverb (0.43). **Mean correlation at the pooled lag** separates them: reverb-only 0.09–0.24, delays 0.50–0.91. The gate is 0.35.
- **Delay level** reads about 3 dB hot on synthetic delays at every delay time (cause not pinned down); advice only fires on a ≥ 4 dB difference.
- **Delays of 0.75 s or longer** go undetected when the phrase gaps are shorter than two repeats.
- **Section labels** (SAME = 0.3 RMS between z-scored section means) were tuned on one real off-vocal plus synthetic songs; expect to name sections yourself with `--sections` on some songs.
- **Very wet vocals still merge phrases about 1 s apart.** With a 3 s reverb at −2 dB plus a delay, a 1.0 s gap never drops 12 dB below the phrase for 0.4 s, so those two phrases read as one; gaps of 1.2 s and longer split. Both the Python and Rust versions behave identically on this audio. The test pins the boundary rather than hiding it.
- **Wet references merged phrases**: a long reverb or delay filled the gaps, so a 20-phrase song read as 14 and decay/delay were unmeasurable. Phrases now split where the level stays ≥ 12 dB under the phrase median for ≥ 0.4 s.

- **Refitting the subtraction gain every 2 s** fits the vocal itself and cancels it: the recovered level came out at −26.7 dB instead of about −8.5 dB. Removed.
- **Per-frame gain as plain least squares** works on real audio (−40 dB lossless) but is dominated by vocal-heavy frames on dense synthetic mixes (−27 dB). **Whitened least squares** fixes the synthetic case but breaks lossless real audio (−30 dB, wrong pitch). The median over bins is robust on all three.
- **Restricting that median to the inst's stronger bins** gained 1.7 dB on mp3 and nothing on lossless. Removed.
- **Using the mp3 vs a lossless full version** matters only after the limiter is tracked: before that, the limiter dominated both at about −25 dB.
