# Meek AA v1

**The goal is a mix you could publish from a dry vocal and the official instrumental.** AA should give you an editable mix, the exact settings behind it and a short list of passages to check. Work in the CLI and listen in REAPER.

**Today’s preview** estimates a starting balance and puts its suggested changes on the track faders and vocal pre-FX volume envelope. Keep, adjust or bypass each move. The CLI also flags passages to check for low vocal level, possible masking, dynamics, brightness, sibilance and stereo tails. These listening notes do not add effects.

Add `--foundation` for a [separate vocal FX audition](docs/guides/prepare.md#try-the-native-vocal-chain) using only bundled ReaEQ and ReaComp on Windows. AA can skip individual stages or the entire chain.

For per-song room and echo sends that account for backing level and phrase spacing, use [`--space`](docs/guides/prepare.md#audition-room-and-echo). Include `--bpm 140` for a fixed eighth-note tap at 140 BPM or omit tempo for 120 ms.

To compare variable EQ depth, compression and de-essing ratios, add [`--responsive`](docs/guides/prepare.md#compare-insert-strength). This opt-in trial keeps the balance and any requested sends unchanged.

To see planned settings without exporting a session, use [`meek prepare --inspect`](docs/guides/prepare.md#inspect-a-plan-without-writing-files).

You need two aligned exports and a blank REAPER project. No original singer, song library, server or browser is required.

Windows users can [print an optional preview offscreen](docs/guides/prepare.md#print-a-fresh-aa-session-offscreen). Use [`meek verify-render`](docs/qa/stock.md#check-three-raw-prints) to check a REAPER mix against its wet vocal and backing prints.

[Compare private reference passages](docs/guides/references.md) · [Read the six-stage roadmap](docs/decisions/aa.md)

## Prepare your first session

Install Rust 1.88 and put FFmpeg and ffprobe on your PATH. From this checkout, run

```sh
cargo install --locked --path crates/cli
meek prepare --vocal "dry vocal.wav" --inst backing.flac --out cover
```

1. Export both files from the same time zero, including rests. Use mono or stereo PCM WAV or FLAC. Choose a new output folder for each run.
2. In a blank English REAPER project, open **Actions → Show action list → New action → Load ReaScript** and run **cover/Open Meek.lua** once.
3. Open **cover/Meek.rpp** for later edits. Keep the whole folder together when moving it. Listen to the first entry, a dense chorus and a phrase you already like.

Use `--neutral` for unity faders and no automation. Use `--json` for a machine-readable report. AA preserves the audio files and their timing. The default import is gain only. Neither version repairs sync, masters a track or limits peaks. Check levels before playback.

## See what you changed

Run **Snapshot.lua** in the project before and after editing. Compare each snapshot with the original plan. The listening notes explain why AA proposed each move and when to undo it. The snapshot shows which planned controls REAPER actually used.

```sh
meek retained --bundle cover --snapshot cover/snapshot-1.json --text
```

The report shows planned and observed faders and each timed ride. Omit `--text` for JSON. AA distinguishes kept, adjusted, bypassed, removed and unknown changes. It does not rate your choices. Keep generated folders and private recordings outside Git.

## What counts as progress

The current planner uses fixed rules. Snapshots record edits locally. Reference analysis, render evaluation and personal learning are planned.

A useful first session saves editing time and preserves the parts you like. Windows tests verified synthetic timing, level changes, portability and edit readback in REAPER 7.76. Real-cover listening and time savings are still open questions.

| Start here | Purpose |
| --- | --- |
| [AA guide](docs/guides/prepare.md) | Inputs, outputs, limits and measured results |
| [Roadmap](docs/decisions/aa.md) | Current priorities and release gates |
| [Private baseline](docs/qa/prepare-baseline.md) and [listening comparison](docs/qa/prepare-ab.md) | Test a cover locally |
| [Contributing](CONTRIBUTING.md) | Build, test and review AA changes |
