# How far to trust it

meek sets your vocal against the original's. If it hears the original wrongly, its advice is wrong too. Here it is tried where the right answer is known.

<a href="https://ifuxyl.dev/meek/guides/#trust"><img src="https://ifuxyl.dev/meek/pictures/trust.png" width="740" alt="Seven kinds of files across and twelve readings down. The four on the left are wrong nowhere. The worse the files, the more is wrong or missing."></a>

**[Press it instead](https://ifuxyl.dev/meek/guides/#trust):** both tests below, with sound.

## Files

meek gets one song as seven kinds of files: the demo song with strings added, and its singer about 4 dB under the music. Then it checks a perfect copy of that vocal. Every lamp should say `Match`. `By ear` means that meek can't tell, and anything else is a mistake.

| meek gets | Music left over | Wrong | Says nothing about | Lamps for the perfect copy |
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
- **A loud master is fine.** Its limiter is still at work as a line ends, so more of the music stays there, and a loud bass can hide the lows of the reverb. meek then says nothing about them. But in a master that was pressed in several bands, it can hear a faint reverb around a dry voice.
- **With two 320k mp3s the delay is wrong**, and of the reverb only its amount can be read. **With a video's sound or two 128k mp3s** meek can't tell either of them in this song. In others it can still find a delay that is wrong, or miss one.
- **With 128k mp3s** even the voice itself can read wrong. Here it doesn't, but in 100 other made-up mixes meek was wrong about how wide the voice is in 71.

`meek reference` prints the music left over as `bleed`.

### When it says nothing

Some readings need room over the music left over, and meek says nothing rather than guess. A reverb has to be at least 6 dB over the music left over. Its decay, its tone and its width take 16 dB. So does saying that there is no delay. Repeats that hardly fall may be the music itself, so where the reverb has less than 6 dB of room, they have to fall by at least 6 dB each. A band of the tone takes 8 dB, because an mp3 leaves more of the music under the singing than in the rests. The lows or highs of a reverb take 6 dB in every band where the music left over is louder than the noise of the voice itself.

With the singer's own track, and with two lossless files, only the decay is missing. This original has a delay, and its repeats hide how the reverb falls.

## Mixes

meek never sees how the original was mixed. It has an EQ, one compressor, a reverb, a delay and a level, and sets them until your vocal reads like the original's. Here one singer is mixed in ten ways, and meek matches the same singer's dry voice to each. It gets the original's voice on a track of its own and the names of the song's parts, so this is the best case.

| The original | Its chain | Before | After | Lamps afterwards |
|---|---|---|---|---|
| textbook | `eq \| comp > verb` | 14.0 dB | 2.5 dB | all Match |
| two compressors | `eq \| comp \| comp > verb` | 14.0 dB | 2.5 dB | all Match |
| parallel compression | `eq \| dry + comp > verb` | 13.8 dB | 2.3 dB | all Match |
| four EQs, a de-esser | `eq \| eq \| comp \| eq \| eq \| deess > verb` | 13.9 dB | 2.9 dB | all Match |
| doubled chorus | `eq \| comp \| double in the chorus > verb` | 14.8 dB | 5.8 dB | reverb Too narrow |
| wet chorus, dry verse | `eq \| comp > verb, louder and longer in the chorus` | 13.8 dB | 5.7 dB | reverb Too narrow |
| echo on last words | `eq \| comp > verb > echo on the end of a line` | 14.7 dB | 3.4 dB | compressor Uneven, reverb Too muddy |
| loud echo on last words | `eq \| comp > verb > echo on the end of a line, 3 dB louder and longer` | 15.0 dB | 10.1 dB | reverb Too thin, delay By ear |
| phone voice in the verse | `eq \| comp \| phone in the verse > verb` | 13.7 dB | 5.5 dB | all Match |
| an amp on everything | `eq \| comp \| amp \| eq > verb` | 14.2 dB | 2.9 dB | compressor Uneven |

Before and after say how far the two mixes are apart once both are equally loud: in twelve bands, moment by moment in the middle and over a second at the sides. At 0 dB nothing would be left to measure. meek has every unit of the textbook chain, so that one is about as close as it gets.

- **Other tools, same sound.** A second compressor, parallel compression, more EQs or an amp end about as close as the textbook chain.
- **What only one part has, meek can't copy.** Every unit is set once for the whole song, so it leaves that out, or spreads a little of it over every part. The lamps can miss it. Not close, although every lamp says `Match`: phone voice in the verse.
- **An echo on last words becomes a delay on every word**, which comes fairly close. A loud one fills the rests, and meek takes it for a reverb. It sets one about as loud as the voice, though no mix here has that: loud echo on last words. Then it sets no compressor either. If you see a reverb near 0 dB, mix that song by ear.

## Where to use your ears

- **What comes and goes.** EQ, compressor, reverb and delay are one setting each for the whole song. Only the level moves with the parts and the lines.
- **A second voice.** Whatever is not in the off-vocal counts as the singer: doubles, choirs, shouts. meek can't add them to yours.
- **Grit.** None of the twelve readings hears distortion, only what it does to loudness and tone.
- **Long delays.** Over 1 s meek finds none. From 0.75 s on it misses one if the rests are shorter than two repeats.
- **Very wet voices.** Lines less than about a second apart can run together under a long reverb, and then there is no rest to read it in.
- **The singer.** The tone is only compared from 1.5 times the higher of the two middle pitches. Below that you hear the singer and not the mix, and yours stays yours.

## A real song

Another test, run by hand on Snow Halation on 8 December 2026. Its off-vocal and another vocal make an "original" through a known chain: EQ, 4:1 compression, a 1.6 s reverb with its highs 4 dB down, and a 400 ms delay at -16 dB that loses 6 dB a repeat. This is how far off meek read it, line for line against the vocal by itself. How it takes the music out, and how it reads reverbs and delays, has changed since, and this test hasn't been run again.

| The original as | Music left over | Level | Evenness | Reverb | Width | Tone (rms, from 300 Hz) |
|---|---|---|---|---|---|---|
| lossless | -40 dB | -0.02 dB | -0.02 dB | +0.05 dB | +0.05 dB | 0.21 dB |
| lossless, mastered loud | -39 dB | -0.68 dB | -0.12 dB | +0.7 dB | +0.3 dB | 0.43 dB |
| a loud 320k mp3 | -31 dB | -0.64 dB | +1.3 dB | +2.7 dB | +0.7 dB | 2.2 dB |

The level in the two loud ones is not a mistake. The voice pushes the limiter harder than the music alone does, so on the release it really is that much quieter.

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
