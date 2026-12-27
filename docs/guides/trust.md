# How far to trust it

meek sets your vocal against the original's. If it hears the original wrongly, its advice is wrong too. Here it is tried where the right answer is known.

<a href="https://ifuxyl.dev/meek/guides/#trust"><img src="https://ifuxyl.dev/meek/pictures/trust.png" width="740" alt="Seven kinds of files across and twelve readings down. The four on the left are wrong nowhere. The worse the files, the more is wrong or missing."></a>

**[Press it instead](https://ifuxyl.dev/meek/guides/#trust):** both tests below, with sound.

## Files

meek gets one song as seven kinds of files: the demo song with strings added, and its singer about 4 dB under the music. Then it checks a perfect copy of that vocal. Every block should say `Match`. `By ear` means that meek can't tell, and anything else is a mistake.

| meek gets | Music left over | Wrong | Says nothing about | What the blocks say of the perfect copy |
|---|---|---|---|---|
| the singer’s own track | none | nothing | decay | all Match |
| two lossless files | -121 dB | nothing | decay | all Match |
| two lossless files, mastered loud | -122 dB | nothing | decay | all Match |
| a 320k mp3 and a lossless off-vocal | -31 dB | nothing | decay, reverb tone, reverb width | all Match |
| two 320k mp3s | -28 dB | delay | decay, reverb tone, reverb width | delay Different |
| a video’s sound and a lossless off-vocal | -17 dB | nothing | reverb, decay, reverb tone, reverb width, delay | reverb By ear, delay By ear |
| two 128k mp3s | -17 dB | nothing | reverb, decay, reverb tone, reverb width, delay | reverb By ear, delay By ear |

- **Give it the singer's own track** if you have it. Then no music has to be taken out.
- **If not, give it two lossless files** from the same release. One 320k mp3 in place of a lossless file still reads right here.
- **An off-vocal that was separated from the song itself** can make meek read the reverb wrong, and nothing warns you: in 3 of 8 made-up mixes it did.
- **A loud master is fine.** Its limiter is still at work as a line ends, so more of the music stays there, and a loud bass can hide the lows of the reverb. meek then says nothing about them. But in a master that was pressed in several bands, it can hear a faint reverb around a dry voice.
- **With two 320k mp3s the delay is wrong**, and of the reverb only its amount can be read. **With a video's sound or two 128k mp3s** meek can't tell either of them in this song. In others it can still find a delay that is wrong, or miss one.
- **With 128k mp3s** even the voice itself can read wrong. Here it doesn't, but in 100 other made-up mixes meek was wrong about how wide the voice is in 71.

`meek reference` prints the music left over as `bleed`.

### When it says nothing

Some readings need room over the music left over, and meek says nothing rather than guess. A reverb has to be at least 6 dB over the music left over. Its tone takes 12 dB, and so does saying that there is no delay. Its decay and its width take 16 dB. And because what is left of the music is mostly wide and makes a narrow reverb look wider, its sides have to be 6 dB over the music by themselves, or its width stays hidden too. Repeats that hardly fall may be the music itself, so where the reverb has less than 6 dB of room, they have to fall by at least 6 dB each. A band of the tone takes 8 dB, because an mp3 leaves more of the music under the singing than in the rests. The lows or highs of a reverb take 6 dB in every band where the music left over is louder than the noise of the voice itself.

With the singer's own track, and with two lossless files, only the decay is missing. This original has a delay, and its repeats hide how the reverb falls.

## Mixes

meek never sees how the original was mixed. It has an EQ, one compressor, a reverb, a delay and a level, and sets them until your vocal reads like the original's. Here one singer is mixed in ten ways, and meek matches the same singer's dry voice to each. It gets the original's voice on a track of its own and the names of the song's parts, so this is the best case.

| The original | Its chain | Before | After | What the blocks say then |
|---|---|---|---|---|
| textbook | `eq \| comp > verb` | 14.0 dB | 2.6 dB | all Match |
| two compressors | `eq \| comp \| comp > verb` | 14.0 dB | 2.8 dB | all Match |
| parallel compression | `eq \| dry + comp > verb` | 13.8 dB | 2.7 dB | all Match |
| four EQs, a de-esser | `eq \| eq \| comp \| eq \| eq \| deess > verb` | 13.9 dB | 2.8 dB | all Match |
| doubled chorus | `eq \| comp \| double in the chorus > verb` | 14.8 dB | 6.2 dB | reverb Not in the Chorus |
| wet chorus, dry verse | `eq \| comp > verb, louder and longer in the chorus` | 13.8 dB | 5.9 dB | reverb Not in the Verse |
| echo on last words | `eq \| comp > verb > echo on the end of a line` | 14.7 dB | 3.5 dB | compressor Uneven, reverb Too muddy |
| loud echo on last words | `eq \| comp > verb > echo on the end of a line, 3 dB louder and longer` | 15.0 dB | 4.4 dB | reverb Too wet |
| phone voice in the verse | `eq \| comp \| phone in the verse > verb` | 13.7 dB | 5.2 dB | EQ Not in the Verse |
| an amp on everything | `eq \| comp \| amp \| eq > verb` | 14.2 dB | 3.1 dB | compressor Uneven |

Before and after say how far the two mixes are apart once both are equally loud: in twelve bands, moment by moment in the middle and over a second at the sides. At 0 dB nothing would be left to measure. meek has every unit of the textbook chain, so that one is about as close as it gets. The singer is the same here, so taking on all of the original's tone would come a little closer, by 0.15 dB on average. meek can't know that, and [leaves a part](#another-singer).

- **Other tools, same sound.** A second compressor, parallel compression, more EQs or an amp end about as close as the textbook chain.
- **A phone voice all through the song** it can copy, with a low cut and a high cut, if neither of you sings low. The one above, on the whole song, ends 3.3 dB away. With bells and shelves alone it ended at 5.9.
- **A phone voice that is sung low** gets those bells and shelves, and no cut or only the high one. That is so with a middle pitch under about 150 Hz, as most men sing, and for a phone as narrow as the one above from about 190 Hz down. What the phone took from the lows then counts as a gap in the tone, and no high cut fits that.
- **A telephone that ends in a wall** gets a high cut up to 1.3 octaves under the wall, and a bell of +4.8 dB at most that makes up for a part of it. Take both or neither: the cut alone leaves you far too dull, and with both the last third under the wall was still 6 dB down in one try. `meek check` may then say that the shape is further off with these bands than before.
- **What only one part has, a match on the page can't copy.** Every unit is set once for the whole song there, so it leaves that out, or spreads a little of it over every part. `meek finish` copies one thing: more or less reverb or echo in one part, as in the wet chorus. The phone voice and the doubles stay out there too. The block on the page then names the part, and says how it differs and what would change that in your project. Of the wet chorus it names the dry verse, where meek's reverb is 15 dB too loud. Not close, although no block asks for anything: nothing.
- **An echo on last words becomes a delay on every word**, which comes fairly close. A loud one joins the lines, so meek hears it in fewer rests, and sets no compressor. If it can't read the echo's time in those, it can't tell the delay, the reverb or the compressor, and you set them by ear. What gives such an echo away is that it is narrower than the voice. A voice in plain mono, without any width, still gets a reverb about as loud as itself. If you see a reverb near 0 dB, mix that song by ear.

## Another singer

In both tests above the singer is the same as the original's. A cover isn't sung by that singer, and two voices never have the same tone: thirds of an octave are often 4 dB apart or more, and most mixes turn less than that. Nobody can hear in one song which part of the difference is the mix. So meek goes 0.4 of the way, and says what it leaves.

That was tried with real singers. Each pair is mixed the same known way, so it is known what the second singer should sound like. This is how far off the tone ended:

| Your vocal | No EQ | meek's EQ | The other singer's tone, copied all the way |
|---|---|---|---|
| nine ordinary ones | 1.9 dB | 2.1 dB | 5.1 dB |
| four dull ones | 4.8 dB | 3.7 dB | 5.7 dB |
| five covers, with everything else that meek sets | 1.7 dB | 1.6 dB | 2.9 dB |
| thirty more, by 15 pairs of singers | 2.3 dB | 2.0 dB | 4.2 dB |
| ten of those: a plain microphone, and hardly any EQ in the mix | 0.8 dB | 1.6 dB | 4.5 dB |
| five of those: a dull microphone | 4.5 dB | 2.3 dB | 2.9 dB |

- **On a good, plain vocal the EQ does harm.** Where neither the microphone nor the mix has turned the tone much, there is nothing to mend, and 0.4 of the way to another singer is 0.4 too far. Of the ten in that row it made eight worse and none better. A dry copy that fits the original already gets an EQ too.
- **It pays when yours is duller than the original's,** from a microphone or a room, or when the original's mix turns a lot. meek can't hear which of the two you have. If you know that your microphone is good, try the song without its EQ first.
- **`That is a lot` is no proof.** Of the 15 pairs, 5 were 6 dB or more apart in the lows, the middle or the highs with the very same mix on both.
- **Nobody has listened to these yet.** The numbers were read off by hand on 26 December 2026, from few voices, and nothing runs them again. If you like the song better with the EQ switched off, trust that.

The first two rows are rms over thirds of an octave from 400 Hz to 6.3 kHz, and the five covers are the mean over all 24. The last three rows are rms over all that the voice has up to 12.7 kHz, and were read by a program that shares nothing with meek.

## Where to use your ears

- **What comes and goes.** EQ, compressor, reverb and delay are one setting each for the whole song. Only the level moves with the parts and the lines, and in `meek finish` the reverb and the delay often move with the parts too, if at least two lines of a part clearly have another one. In 107 made-up mixes whose parts differ, it gave 71 a reverb or an echo by part, and 24 of the 48 with real singers. The others kept one setting. So does a song whose parts are cut a line too early or too late, or whose chorus never rests, if that would put a line much further off. A block names a part that is off by itself, but only if you sing at least two lines of it, and if it is off by twice what counts as close enough. What a single line has, no block says.
- **A second voice.** Whatever is not in the off-vocal counts as the singer: doubles, choirs, shouts. meek can't add them to yours.
- **Grit.** None of the twelve readings hears distortion, only what it does to loudness and tone.
- **Long delays.** Over 1 s meek finds none. From 0.75 s on it misses one if the rests are shorter than two repeats.
- **Very wet voices.** Lines less than about a second apart can run together under a long reverb, and then there is no rest to read it in.
- **The singer.** The tone is only compared from 1.5 times the higher of the two middle pitches. Below that you hear the singer and not the mix, and yours stays yours. Only the original's low cut reaches lower. From there up meek [goes a part of the way](#another-singer), and what is left may be your voice.

## Real recordings, every week

Both tests above are on a made-up song. This one is on real recordings: 27 singers, trained and untrained, recorded on different devices, laid over one real song and mixed in four known ways. Each mix goes to meek as four kinds of files. This is how far off it reads them at worst, against the same voice alone:

| At worst | lossless | lossless, loud | mp3 and lossless | two mp3s | room |
|---|---|---|---|---|---|
| music left over, dB | -71.0 | -68.0 | -48.1 | -47.5 | 1.2 |
| lines missed or made up | 0 | 0 | 0 | 2 | 3 |
| lines that end elsewhere | 0 | 0 | 0 | 0 | 3 |
| level, dB | 0.0 | 0.0 | 0.0 | 0.0 | 0.1 |
| swing, dB | 0.0 | 0.2 | 0.2 | 0.3 | 0.2 |
| evenness, dB | 0.0 | 0.0 | 0.0 | 0.0 | 0.8 |
| tone, dB | 0.0 | 0.1 | 0.1 | 0.1 | 0.6 |
| presence, dB | 0.0 | 0.1 | 0.2 | 0.6 | 0.3 |
| esses, dB | 0.0 | 0.0 | 0.0 | 0.0 | 0.1 |
| width, dB | 0.0 | 0.1 | 0.1 | 0.2 | 0.1 |
| reverb, dB | 0.0 | 0.0 | 0.0 | 0.1 | 2.2 |
| decay, s | 0.01 | 0.01 | 0.20 | - | 0.01 |
| reverb tone, dB | 0.0 | 0.4 | 0.1 | - | 0.7 |
| reverb width, dB | 0.4 | 0.5 | 0.3 | - | 1.6 |
| delay, ms | 0 | 0 | 10 | 0 | 10 |
| its repeats, dB | 0.0 | 0.0 | 0.2 | 0.0 | 0.5 |
| readings left out, of 48 | 2 | 2 | 9 | 15 | 0 |

A number in **bold** would be more than what counts as close enough, so meek would change a perfect copy there. Today there is none. A dash means that it says nothing. The lines and the readings left out are counted over all four mixes. A line ends elsewhere if its end is 0.3 s or more off: from there on meek reads the reverb.

- **The mixes:** low voices, middle ones, high ones, and noisy recordings, with about 140 lines in all. Each voice goes through an EQ, a 4:1 compressor and a reverb of 1 to 2.4 s, two of them also through a delay. It is at most 1 dB louder than the music, and at most 4.5 dB softer.
- **The files:** WAVs with 24 bits, and mp3s with 320k. Only the first column is as it was mixed. The other three went 6 dB hotter into a limiter, as a loud master does, so both kinds with mp3s are loud too.
- **16 bits, as on a CD, are not in the table.** On 25 December 2026 meek read the reverb up to 11 dB off from such files, and the decay up to 1.8 s. This song used to be an mp3, so its quiet parts have nothing at all in the treble, and there the rounding to 16 bits drowns out the rest. With a faint hiss in the music, as most masters have, 16 bits were as good as 24 in all but the reverb's tone, which was 2.5 dB off instead of 0.6.

GitHub runs this every Monday and Thursday, and on every pull request that changes meek's core or this test. It fails when a number gets worse by more than the room at the end of its row. It also fails when meek goes silent where a number is, or says something where a dash is. Only the worst of the four mixes counts, so one that gets worse and still isn't the worst goes unnoticed.

To run it yourself you need ffmpeg, unzip, 7 GB of free memory and about two minutes. It fetches 67 MB the first time:

```sh
./scripts/recordings.sh        # the new numbers beside these
./scripts/recordings.sh set    # puts the new ones in here, when meek is meant to read differently
```

**The room** is the most that a number came out differently between two computers, in this table or for one of the mixes alone, rounded up. It was measured on 25 December 2026 on Linux and Macs, with AMD, Intel and ARM processors and versions 4.2 to 8.0 of ffmpeg. From lossless files the numbers hardly move. Most of the room is for how each ffmpeg writes its mp3s.

`set` leaves the rooms as they are. To measure them again, run the first command on computers like these, for example on every kind that GitHub has, and compare what it prints. Do that when a dash becomes a number, because the room of its row then only comes from the other files.

A dash has no room. Instead, every mix is at least 1 dB away from where meek goes silent: at 6, 12 and 16 dB of reverb over the music left over, and at 6 dB for its sides. The first lines that the command prints say how much each mix has. When a change in meek brings one closer, change how loud it is in `SONGS` first, or its numbers will come and go with the computer.

After 60 days without a change to the repo, GitHub stops running it. [Its page](https://github.com/sweeneyngo/meek/actions/workflows/recordings.yml) then has a button to start it again.

**Whose recordings these are.** Both are free to share and to change with credit, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). For this test they are cut, mixed with each other and sent through effects. None of them is in the code or on the site.

- Music - "The Parade (Instrumental)" by Josh Woodward. Free download: <https://www.joshwoodward.com/>. The mp3 that the test uses is on the branch [`recordings`](https://github.com/sweeneyngo/meek/tree/recordings).
- The voices are from [vocadito](https://doi.org/10.5281/zenodo.5578807), 40 short recordings by Rachel Bittner, Katherine Pasalo, Juan José Bosch, Gabriel Meseguer-Brocal and David Rubinstein. The test gets them from Zenodo.

## A real song

Another test, run by hand on Snow Halation on 8 December 2026. Its off-vocal and another vocal make an "original" through a known chain: EQ, 4:1 compression, a 1.6 s reverb with its highs 4 dB down, and a 400 ms delay at -16 dB that loses 6 dB a repeat. This is how far off meek read it, line for line against the vocal by itself. How it takes the music out, and how it reads reverbs and delays, has changed since, and this test hasn't been run again.

| The original as | Music left over | Level | Evenness | Reverb | Width | Tone (rms, from 300 Hz) |
|---|---|---|---|---|---|---|
| lossless | -40 dB | -0.02 dB | -0.02 dB | +0.05 dB | +0.05 dB | 0.21 dB |
| lossless, mastered loud | -39 dB | -0.68 dB | -0.12 dB | +0.7 dB | +0.3 dB | 0.43 dB |
| a loud 320k mp3 | -31 dB | -0.64 dB | +1.3 dB | +2.7 dB | +0.7 dB | 2.2 dB |

The two loud ones went through a limiter whose gain jumped every millisecond, which is rougher than a real one. The test has had a smooth one since 24 December 2026, and these two rows have not been measured again.

The level in them is not a mistake. The voice pushes the limiter harder than the music alone does, so on the release it really is that much quieter.

What it read of the reverb and the delay in the lossless one, against the vocal by itself:

| | meek | The vocal alone |
|---|---|---|
| Decay | +0.13 s off | 3.9 s, because the delay lengthens the 1.6 s reverb |
| Reverb's highs | +0.36 dB off | -7.5 dB |
| Delay | 390 ms | 390 ms: 400 ms in the chain, and meek reads in steps of 10 |
| First repeat | -14.6 dB | -14.7 dB |
| Each repeat after it | -6.5 dB | -6.7 dB |

From the mp3 it said nothing about decay, reverb tone and delay, because the reverb was only 7 dB over the music left over.

Its advice was right too. Against the lossless original, its own vocal came back all `ok`. The same vocal 3 dB louder came back as "lower the vocal 3.0 dB", and one line pushed by 4 dB as a -4.0 dB move on exactly that line.

To try it with your own files, a lossless off-vocal and a vocal without effects:

```sh
MEEK_OFFVOCAL=off-vocal.wav MEEK_VOCAL=vocal.wav cargo test --release -p meek --test oracle -- --ignored --nocapture
```
