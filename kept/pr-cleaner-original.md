Leave less of the music in the original's vocal

meek now takes the music out of the original much more cleanly. So it can read more of the reverb, and it gets less wrong. That helps whenever all you have is the song and its off-vocal, and most of all when both are lossless.

- **The demo song:** -98 dB of its music is left, where it was -20 dB. The report on its vocal now says the same as with the singer's own track, except for two lines about the reverb that ask for nothing. Before, 18 lines were different, and one asked for volume moves that nobody needs.
- **Real singers over a real song,** in the test from #43: from two mp3s, meek missed or made up 15 lines and read the reverb up to 8 dB wrong. Now it is 2 lines and 0.1 dB.
- **One 320k mp3 beside a lossless file** now reads right in every lamp on the demo song with strings. Before, the delay was wrong.
- **Songs you have already measured** keep their old numbers until you measure the original again.

This is the draft #61, finished. What became of its list stands below.

**Real recordings:** how far off meek is at worst, over the four mixes of the test from #43, before → after.

| | lossless | lossless, loud | mp3 and lossless | two mp3s |
|---|---|---|---|---|
| music left over, dB | -30.8 → -71.0 | -31.7 → -68.0 | -27.3 → -48.1 | -19.0 → -47.5 |
| lines missed or made up | 0 → 0 | 3 → 0 | 4 → 0 | 15 → 2 |
| lines that end elsewhere | 0 → 0 | 1 → 0 | 6 → 0 | 20 → 0 |
| swing, dB | 0.3 → 0.0 | 0.2 → 0.2 | 0.9 → 0.2 | 1.7 → 0.3 |
| evenness, dB | 0.1 → 0.0 | 0.0 → 0.0 | 0.8 → 0.0 | 1.4 → 0.0 |
| tone, dB | 0.0 → 0.0 | 0.2 → 0.1 | 0.1 → 0.1 | 0.3 → 0.1 |
| presence, dB | 0.1 → 0.0 | 0.1 → 0.1 | 0.4 → 0.2 | 0.9 → 0.6 |
| width, dB | 0.1 → 0.0 | 0.1 → 0.1 | 0.4 → 0.1 | 0.9 → 0.2 |
| reverb, dB | 0.1 → 0.0 | 0.4 → 0.0 | 2.9 → 0.0 | 8.0 → 0.1 |
| decay, s | 0.14 → 0.01 | 0.23 → 0.01 | not read → 0.20 | not read |
| reverb tone, dB | 0.3 → 0.0 | 0.1 → 0.4 | 0.4 → 0.1 | not read |
| reverb width, dB | 1.9 → 0.4 | 2.0 → 0.5 | 3.0 → 0.3 | not read |
| its repeats, dB | 0.5 → 0.0 | 0.1 → 0.0 | 0.5 → 0.2 | 1.4 → 0.0 |
| readings left out, of 48 | 2 → 2 | 6 → 2 | 10 → 8 | 14 → 15 |

Two of these numbers get worse. The reverb's tone from loud files is up to 0.4 dB off, where 2 dB is close enough, and from two mp3s one more reading is left out. Before and after come from the same kind of machine at GitHub, with the test as it was at `61f12db`.

**Made-up mixes:** 100 for each kind of file, each with a perfect copy of the original's vocal to check. Whatever meek asks for then is a mistake.

| Files | Mistakes, before → after | Readings left out, before → after |
|---|---|---|
| two lossless | 32 → 15 | 461 → 160 |
| the same, off-vocal longer than the song | 31 → 15 | 466 → 230 |
| the same, music with another EQ | 32 → 16 | 461 → 249 |
| two lossless, mastered loud | 33 → 25 | 493 → 244 |
| two lossless, mastered very loud | 152 → 144 | 495 → 254 |
| one 320k mp3 | 70 → 36 | 557 → 559 |
| two 320k mp3s | 66 → 36 | 566 → 569 |
| two 128k mp3s | 154 → 118 | 580 → 559 |
| two lossless, pressed hard in three bands | 60 → 51 | 529 → 367 |
| the same, pressed lightly | **30 → 39** | 490 → 336 |
| two 320k mp3s made from the same start | **177 → 236** | 504 → 404 |
| two 128k mp3s made from the same start | **212 → 356** | 535 → 456 |

In every row, 15 to 20 of the mistakes are the same one, before and after: the width of a dry voice in mono, which is read from what is left of the music. A very loud master squashes the voice too, so a copy that isn't squashed really is different there.

**What gets worse**

- **A dry voice in a master that was pressed in several bands.** After a line each band lets go by itself, and meek takes that for a reverb, 14 to 33 dB under the line, in 35 of 40 such mixes. Before, so much music was left that it said nothing about them. A hard press also leaves more music than before in 53 of 113 other songs, by up to 4 dB, though less in the middle one (-18.1 → -19.3 dB).
- **Two mp3s made the same way from the same start.** They have the same mistakes while nobody sings, and those cancel out. So meek thinks that less is left than there is, and reads more than it should. The tone is wrong in all 200 of these mixes, as it was before. If one of the two starts a little later than the other, this doesn't happen.
- **Two 128k mp3s.** The width of the voice is wrong in 71 of 100 mixes (62 before), the delay in 24 (12) and the amount of reverb in 13 (5). The level is now wrong in 1 (20) and the tone in none (6).
- **From mp3s, one band of the tone in twenty** is left out that was read before. In return a wrong EQ is rare: in 1 of the 300 mixes with one 320k mp3, with two, or with two 128k ones. Before, it was 59.
- **Recipes against an echoing original from one mp3** leave nothing to fix in 9 of 40 songs, and did in 15. Over all songs there are more of them, see below.
- **It takes about a second longer** to measure a four-minute song: 2.4 → 3.4 s on GitHub's machines, and the same for `check --mix`. `check --vocal` still takes 1 s, and a turn of a knob about 16 ms. It needs no more memory.

**For whoever reads the code**

- **The gain** (`fit` in `dsp.rs`) is fitted over the whole song as before, and then twice more. From the second time on, a moment counts by how little the last gain left over in it, so the moments without the voice count the most.
- **The level** (`rides`) follows a limiter from moment to moment, but also the voice. So it is only used in the seconds where a level found from half of the frequencies leaves less in the other half.
- **How much is left** (`Track::left`) is new. Before, the quietest seconds of the song said that for all of it, but a limiter still lets go as a line ends. Now every frame has two guesses: how unsure its level is, and how far off it is. In a rest the smaller one counts, and never less than the quietest seconds have.
- **A band of the tone** (`has_signal`) takes 8 dB over the music left over, where it took 6, because an encoder leaves more while someone sings. Over 9 kHz it takes that over what the sung frames say as well.
- **The reverb's lows and highs** aren't read if the music may hide one band of them. They used to be read from the bands that were left, up to 5 dB off.
- **The recipe** has two changes, because the cleaner voice brought out two weaknesses. Its EQ stopped exactly where the check starts to complain, so after every ninth recipe the check wanted one more band. It now aims 20 % inside that. And a reverb that can be heard, but not how it falls, always got 1.5 s. Now the width of the voice sets it, from 1.5 to 3 s.
- **The rig** is `MEEKRIG2`, with the two guesses at its end. The rig of an older meek still opens.
- What I tried and dropped is under "Negative results" in the README, with numbers.

**What became of the list in #61**

| To do | What became of it |
|---|---|
| Pick the quiet moments by how much they pay | Something better: none are picked, and each counts by how little is left in it. In 120 songs whose voice rests for at most 15 % of the time, -25 dB were left before, -27 with the quietest quarter, -41 with picked moments, and -45 now. |
| The fix for music that stops for a moment | Taken over. Beside a stop, the guess of what is left was up to 18.8 dB too high under a breathy voice, and now 2.3. In 23 such songs, meek leaves out 10 readings of the reverb instead of 91. (Measured on `74aab5e`, see the end.) |
| No reverb of up to 8 s | The longest is 3 s. Of 299 recipes for voices that are wide by themselves or not, 123 leave nothing to fix, and 65 did before. The draft had 128: it was better at a 4 s hall with a doubled voice of yours. |
| The page and `meek check --mix` agree on the reverb | In all of 55 mixes. In the draft they didn't in 9. |
| Line 82 of `mutants.tsv` | Fixed, and caught. |
| Measure again on the final code | Done, apart from the numbers named at the end. All rows of a table come from the same number of mixes. |
| Squash | The draft is one commit here. |

**How it was checked**

- `test`, `site` and all 96 breaks are green on GitHub, on a copy of this branch at `f4e75c5`, before the newest `master` was merged in. 29 of the breaks and 14 tests are new.
- **943 made-up songs, lossless:** -25.5 dB of the music was left in the middle one, and now -48.1 dB. In none is it more than 0.2 dB more than before. In the draft, 16 had more than 0.5 dB more. In 120 pieces of 2 to 12 s it goes from -19.3 to -36.6 dB, with 2 pieces that get up to 1.8 dB worse.
- **Recipes that leave nothing to fix:** 147 → 175 of 240 songs like the test's, and 308 → 356 of 600 others. They have 0.4 and 0.1 bands more. The test's mix with the hidden reverb has another song now, because in the old one the voice's breath was the same noise as its backing. Over 40 songs that mix holds in 33, and in 15 before.
- **The page and the command:** on four pairs of files of the demo song, all 44 readings of `check --mix` are the same on the page.
- **Tried to break it:** with only the first verse, a voice with hardly any rests, a very loud master or a mono file, meek now finds more and gets less wrong. Two seconds, silence, another song's off-vocal and files that aren't sound end as before. The plain demo song as two 128k mp3s from the same start gets worse: a wrong width of the reverb and weaker repeats, where meek said nothing.

<details>
<summary>The songs in the tests, one by one</summary>

A song is a whole made-up song, and a loop is a short one whose voice follows its chords. Two of the songs are a little further off than before, by 0.2 and 0.6 dB.

| | How far the voice is off, dB | Music left where nobody sings, dB |
|---|---|---|
| Loop, lossless | -7.5 → -22.6 | -15.6 → -35.7 |
| Loop, other EQ | -7.6 → -21.8 | -15.6 → -35.6 |
| Loop, gain ride | -7.6 → -14.7 | -16.6 → -36.3 |
| Loop, mastered loud | -7.6 → -13.0 | -10.1 → -27.4 |
| Loop, 320k mp3 | -6.3 → -10.2 | -15.9 → -29.0 |
| Loop, two 128k mp3s | -1.8 → -5.1 | -10.3 → -20.8 |
| Loop, hardly any rests | -6.3 → -6.4 | no rests |
| Loop, long reverb | -8.5 → -25.5 | no rests |
| Song, lossless | -34.8 → -137.2 | -38.7 → -162.1 |
| Song, other EQ | -34.8 → -69.4 | -38.7 → -72.8 |
| Song, gain ride | -32.8 → -38.0 | -38.1 → -46.0 |
| Song, mastered loud | -29.7 → -32.2 | -28.0 → -30.8 |
| Song, 320k mp3 | -18.2 → -18.4 | -22.5 → -22.7 |
| Song, two 128k mp3s | -8.7 → -8.5 | -20.4 → -23.0 |
| Song, hardly any rests | -33.3 → -32.7 | no rests |
| Song, long reverb | -34.3 → -105.3 | -37.2 → -108.3 |

</details>

**Not checked**

- A release as it is sold. In the test from #43 the singers and the song are real, but the mix and the master are its own.
- "A real song" in `trust.md` hasn't been run again. It needs files that aren't in the repo, and the page says so.

**Still to be measured again** (take this part out when it is done)

- The table in `trust.md` from #43, once that test is on `master`: `./scripts/recordings.sh set`. Until then the test is red with this branch, because it now reads the decay from an mp3 and a lossless file, where the table has a dash.
- The numbers about music that stops for a moment (18.8 → 2.3 dB, and 91 → 10 readings). They are from `74aab5e`, before the last two rules. The part of the last trial that measures them again was still running.

Closes #44
