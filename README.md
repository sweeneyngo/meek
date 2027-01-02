# Meek

**Meek measures your mix and shows where it reads unlike finished records.** Give it your mix and the instrumental. It finds the voice, measures it and compares it with excerpts from finished records. It never changes your audio and never mixes for you.

Meek makes no claim without a reason. Each one comes with

- **the number** it measured, and what that number is
- **the place** in your song
- **the comparison:** the range it is held against, and how many excerpts that comes from
- **the trust** you can put in the measure, and why
- **something to test**, so your ears decide

Advice from engineers can suggest what to test. It is never the reason for a claim.

```text
4. The voice sits further forward than usual
   Measured  4.2 dB: loudness of the voice minus the backing while you sing
   Where     0:30-1:00
   Compared  nine in ten of 133 excerpts from finished records read 1.4 dB or less. Yours is 2.8 dB past that
   Trust     high: standard loudness, and separating the record voices shifted it by only 0.1 dB
   Test      Lower the voice, then compare both at the same loudness
```

Unusual doesn't mean wrong. It means few finished records measure this way, and it can be on purpose.

## Diagnose a mix

On Windows, download the zip from the [latest release](https://github.com/sweeneyngo/meek/releases/latest). Releases up to 1.3 still prepare REAPER sessions and don't have `diagnose`. Until the next one, build Meek yourself with Rust 1.88. You also need FFmpeg on your PATH.

```sh
cargo install --locked --path crates/cli
meek diagnose --mix "my mix.wav" --inst "instrumental.wav"
```

The instrumental has to be the one in your mix. The two files don't have to start together, and a mix of only a part of the song works. If you have the finished voice on its own, pass `--vocal` instead of `--mix`. Add `--json` for every passage.

## What it can do

| Command | What it answers |
| --- | --- |
| [`meek diagnose`](docs/guides/diagnose.md) | Where does my mix read unlike finished records? |
| [`meek records`](docs/guides/diagnose.md#add-records-you-like) | What do the records I like read, and how do they move the range? |
| [`meek reference` and `meek check`](docs/guides/diagnose.md#compare-with-the-original-singer) | Where does my vocal differ from the original singer's? |

## What it can't tell you

Meek doesn't check timing, tuning, noise, width, doubles, harmonies or effects. Every report says so. No listener has tested whether its findings match what people hear. [What Meek checks](docs/decisions/mixing-map.md) has the full list, and [the evidence](docs/decisions/mixing-evidence.md) has the studies and tests behind each measure.

Everything runs on your computer. [Roadmap](docs/decisions/aa.md) · [Contributing](CONTRIBUTING.md)
