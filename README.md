# Meek AA v1

**The goal is a mix you could publish from a dry vocal and the official instrumental.** AA should give you an editable mix, the exact settings behind it and a short list of passages to check. Work in the CLI and listen in REAPER.

**By default AA builds a full first mix.** It balances the vocal against the instrumental, then adds the EQ, compression, de-essing, brightness, room and echo that your recording supports. AA skips a step when it lacks evidence. Every setting stays editable in REAPER, and you can bypass any effect. AA also lists passages to check by ear.

Add `--bpm 140` to time the echo to your song. Without it, AA uses a short 120 ms echo.

For balance only, add [`--light`](docs/guides/prepare.md#choose-how-much-to-apply). Use `--foundation` for the basic vocal effects. The `--responsive`, `--tone` and `--space` switches each include that foundation. Combine them to choose which extras to try.

To aim closer to records you like, or see where your own mix differs from them, use [`meek records`](docs/guides/prepare.md#teach-aa-with-records-you-like).

To see planned settings without exporting a session, use [`meek prepare --inspect`](docs/guides/prepare.md#inspect-a-plan-without-writing-files). `prepare` prints [a short report](docs/guides/prepare.md#read-the-report) of what to check. Add `--details` for every setting.

You need two aligned exports and a blank REAPER project. No original singer, song library, server or browser is required.

Windows users can [print an optional preview offscreen](docs/guides/prepare.md#print-a-fresh-aa-session-offscreen). Use [`meek verify-render`](docs/qa/stock.md#check-three-raw-prints) to check a REAPER mix against its wet vocal and backing prints.

[Compare private reference passages](docs/guides/references.md) · [Read the six-stage roadmap](docs/decisions/aa.md)

## Prepare your first session

On Windows, download the zip from the [latest release](https://github.com/sweeneyngo/meek/releases/latest), unzip it and follow **START-HERE.txt**. You also need FFmpeg.

To build it yourself, install Rust 1.88 and put FFmpeg and ffprobe on your PATH. From this checkout, run

```sh
cargo install --locked --path crates/cli
meek prepare --vocal "dry vocal.wav" --inst backing.flac --out cover
```

1. Export both files from the same time zero, including rests. Use mono or stereo PCM WAV or FLAC. Choose a new output folder for each run.
2. In a blank English REAPER project, open **Actions → Show action list → New action → Load ReaScript** and run the file AA names under **Open it**, usually **cover/Open Space.lua**. The effects need Windows REAPER with its bundled plugins. **Open Meek.lua** gives you the balance alone as **Meek.rpp**.
3. Open the project it saved, such as **cover/Space.rpp**, for later edits. Keep the whole folder together when moving it. Listen to the first entry, a dense chorus and a phrase you already like.

Use `--neutral` for unity faders and no automation. Use `--json` for a machine-readable report. AA preserves the audio files and their timing. AA never repairs sync, masters a track or limits peaks. Check levels before playback.

## See what you changed

Run **Snapshot.lua** in the project before and after editing. Compare each snapshot with the original plan. The listening notes explain why AA proposed each move and when to undo it. The snapshot shows which planned controls REAPER actually used.

```sh
meek retained --bundle cover --snapshot cover/snapshot-1.json --text
```

The report shows planned and observed faders and each timed ride. Omit `--text` for JSON. AA distinguishes kept, adjusted, bypassed, removed and unknown changes. It does not rate your choices. Keep generated folders and private recordings outside Git.

## What counts as progress

AA uses fixed formulas. Its levels, movement, tone and room come from measurements of finished records, and [records you add](docs/guides/prepare.md#teach-aa-with-records-you-like) move them. AA does not learn from your edits or your own mixes. Snapshots record edits locally.

A useful first session saves editing time and preserves the parts you like. Windows tests verified synthetic timing, level changes, portability and edit readback in REAPER 7.76. On private test songs, most planned mixes fall within the range of finished records. Whether they sound right and how much time they save are still open questions.

| Start here | Purpose |
| --- | --- |
| [AA guide](docs/guides/prepare.md) | Inputs, outputs, limits and measured results |
| [Roadmap](docs/decisions/aa.md) | Current priorities and release gates |
| [Private baseline](docs/qa/prepare-baseline.md) and [listening comparison](docs/qa/prepare-ab.md) | Test a cover locally |
| [Contributing](CONTRIBUTING.md) | Build, test and review AA changes |
