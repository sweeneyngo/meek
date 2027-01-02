# Diagnose a mix

```sh
meek diagnose --mix "my mix.wav" --inst "instrumental.wav"
```

Meek lines the instrumental up with your mix, subtracts it and measures the voice that is left. It reads 30 seconds at a time. Your files are only read.

## Read the report

- **Measured** names the parts of your song that were read. **Not measured** names the rest, with the reason.
- **Unusual, strongest first** lists each measure that falls outside the range of finished records.
- **Unusual in some places only** lists passages that stray while the song as a whole is in range.
- **Like finished records** lists what is in range.
- **Not checked** lists what Meek never looks at. A short report says nothing about those.

Each finding says what was measured, where, what it is compared with, how far to trust it and what to test. Change one thing at a time. Compare before and after at the same loudness, because louder easily passes for better.

## What is measured

Each range covers about 30 seconds of audio per excerpt. "Nine in ten" means that one in ten finished records also reads outside.

| Measure | What the number is | Range | Excerpts | Trust |
| --- | --- | --- | --- | --- |
| Voice level | Loudness of the voice minus the backing | -5.0 to 1.4 dB | 133 | High |
| Loudness movement | Loud moments of the voice minus quiet ones | 5.1 to 13.5 dB | 133 | Medium |
| Low end | 110 to 240 Hz against 240 to 900 Hz | up to -4.3 dB | low singers among 133 | Medium |
| Clarity band | 1.2 to 2.6 kHz against 240 to 900 Hz | -12.2 to -0.3 dB | 133 | Medium |
| Brightness | 8 to 14 kHz against 240 to 900 Hz | -24.8 to -10.2 dB | 133 | Medium |
| Dryness | How fast the voice fades after loud moments | 80.0 to 140.6 dB/s | 133 | Medium |
| Word peaks | How far words jump above the running loudness | 3.4 to 7.5 dB | 140 | High to medium |
| S sounds | Loudest 5 to 10 kHz moments against the voice | up to -5.4 dB | 140 | Low to medium |
| Word clarity | How much of the voice survives under the backing, 0 to 1 | 0.45 or more | 140 | Low to medium |

[The evidence](../decisions/mixing-evidence.md) has the studies, the tests and the [error of each range](../decisions/mixing-evidence.md#what-separation-does-to-the-record-numbers).

**How exact is the reading?** On six known voices in mixes pushed 4 dB into a limiter, subtracting the instrumental read clarity and brightness within 0.2 dB and level within 0.3 dB. EQ or heavy limiting on the whole mix shifts the reading. If the instrumental is another version, Meek refuses it.

## Add records you like

The built-in range is a mix of artists. Add your own records and it moves toward them. You need the finished song and its instrumental.

```sh
meek records add --mix song.flac --inst "song (instrumental).flac"
meek records list
meek records forget 2
```

Meek keeps names, dates, file fingerprints and measurements in `records.json` inside the meek folder. No audio is copied. `diagnose` uses your records by default. Add `--no-records` to leave them out.

- **They count from three records on.** Four weigh as much as the built-in set. In tests on 22 artists, an artist's other songs predicted the next one better than the built-in middle did.
- **Records that disagree change nothing.** If yours vary more than the built-in ones on a measure, that range stays put.
- **Five ranges can move:** voice level, loudness movement, the clarity band, brightness and dryness.

Don't add your own mixes. Your range would then move toward the problems you are looking for.

## Compare with the original singer

If you cover a song and have the original, Meek can compare the two voices directly.

```sh
meek reference mysong --full "original.flac" --inst "instrumental.flac"
meek check mysong --mix "my mix.wav"
meek baseline
```

`reference` measures the original once. `check` reads your vocal against it: tone, dynamics, reverb, echo, missing lines and parts that differ. It also reports faults in the file, such as clipping, a voice on one side only or a note that is cut off. Pass `--vocal` for a voice on its own. `baseline` lists every song beside your latest check.

This says how your mix differs from one record. It doesn't say which of the two is better.
