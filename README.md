# vocalfit

You can't read plugin settings out of a finished record: many EQ, compression and reverb settings produce the same sound. What you *can* measure is the relationship between the vocal and the instrumental: how loud, how steady, how bright, how wet and how wide the vocal sits against the inst. vocalfit measures that relationship in the original release and in your mix, and tells you what to change. That gives every cover the same baseline: "sits on its inst the way the original did".

It needs Python 3.11+, numpy and ffmpeg. Nothing leaves your machine.

## Workflow

1. **Measure the original once per song.** Give it the full version and the off-vocal from the same release (the same off-vocal you mix on):

   ```sh
   python3 -m vocalfit reference snow-halation --full "Snow halation.flac" --inst "Snow halation (Off Vocal).wav" --save-vocal orig-vocal.wav
   ```

   This subtracts the off-vocal from the full version to recover the original vocal, including its reverb. Listen to `orig-vocal.wav`: if it's clean, the numbers are good. If you have the official vocal stem, pass `--stem` and the subtraction is skipped.

2. **Mix in REAPER as usual,** with the off-vocal starting at 0:00.

3. **Render your vocal bus with its FX returns** (solo the vocal and its reverb/delay returns, bypass master FX, render from project start), then check it:

   ```sh
   python3 -m vocalfit check snow-halation --vocal my-vocal-bus.wav
   ```

   Or render the whole pre-master mix and pass `--mix my-mix.wav`; the off-vocal is subtracted for you.

   You can run it on the dry UTAU render too: the report is then a full recipe from scratch.

4. **Apply the report top to bottom and re-check** until the rows say `ok`:
   - **Tone:** EQ bands to type into ReaEQ.
   - **Level:** the static level change, already corrected for the EQ.
   - **Phrase rides:** per-phrase volume automation, with timestamps.
   - **Compression, de-essing, reverb send/decay and width:** set these against the original's numbers.

5. **See your baseline across songs:**

   ```sh
   python3 -m vocalfit baseline
   ```

   This prints every song's original and your latest check side by side, plus a "house" median of the originals. `check` also shows the house column, so you can see when a song's original is unusual for your catalogue.

Data lives in `~/.local/share/vocalfit` (override with `VOCALFIT_HOME`).

## What it measures

Everything is measured over the original's phrases (found from the recovered original vocal), so yours and the original's are compared on exactly the same moments.

| Row | Meaning |
|---|---|
| Level vs inst | Median over phrases of vocal loudness minus inst loudness (K-weighted, as in LUFS). The "diff" includes the level change the suggested EQ causes. |
| Phrase-to-phrase swing | p90 − p10 of those per-phrase offsets. Large = inconsistent; fix with rides or a slow leveler. |
| Syllable dynamics | Median within-phrase p90 − p10 of 50 ms loudness. This is what compression changes. |
| Presence, worst 10% | Vocal vs inst in 1–5 kHz at the vocal's most buried 10% of moments, after matching level. |
| Esses p99 | Vocal vs inst in 5–10 kHz at the loudest 1% of moments, after matching level. |
| Reverb level | Vocal energy 0.1–0.3 s after each phrase ends, relative to the phrase (phrases followed by ≥ 0.8 s gap). |
| Reverb decay | The 0.3–0.7 s window minus the 0.1–0.3 s window: more negative means a shorter tail. |
| Stereo width | Side energy over mid energy of the vocal. A dry centred vocal is −60 (floor). |
| Tone | The vocal's own 1/3-octave spectrum relative to its loudness, yours minus the original's. Greedy fit of up to 4 bells and shelves to the shape; overall level is left to the level row. |

**Different voices.** Your UTAU voicebank may sing an octave or more below the original singer. Below 1.5 × the higher of the two median pitches, the spectrum is the voice rather than the mix, so the EQ fit starts above that. The report prints both pitch ranges and suggests a high-pass just below your lowest note.

**Missing phrases.** If your vocal is > 20 dB quieter than the original in a phrase (a line you didn't sing, or a harmony that's in the full version but not on the off-vocal), that phrase is listed and left out of the statistics.

## How far to trust it

`reference` prints the **bleed**: how much of the instrumental survived the subtraction. It's measured in the quietest-vocal 10% of one-second windows, relative to the inst.

- Lossless full version and off-vocal from the same master: about −40 dB. Everything is reliable.
- Lossy full version (320k mp3): about −33 dB. Level, tone and dynamics are still fine. Reverb readings run a few dB hot, and `check` prints "reference too bleedy to judge reverb" when the tail is within 6 dB of the bleed.
- Bands where the original vocal is within 6 dB of the bleed are left out of the EQ fit.

Use lossless rips when you can.

## Validation

`./check.sh` runs both layers that need no audio files:

- **Unit and mutant tests** on a synthetic song. Known changes are applied to a vocal (gain, a single-phrase ride, EQ, compression, reverb, a missing phrase, injected bleed), and each must produce exactly the matching advice, while the unchanged vocal must come back all `ok`.
- **Mutation run** (`python3 -m tests.mutants`). It breaks the code 15 different ways, and every one must fail the tests (15/15 currently).

`python3 -m tests.oracle_real OFFVOCAL VOCAL WORKDIR` is the oracle on real audio. It builds a fake "original" from a real off-vocal plus your vocal through a known chain (EQ, 4:1 compression, 1.6 s reverb), optionally mastered through a limiter and encoded to mp3. It then checks that vocalfit recovers the chain. Results on Snow Halation (off-vocal + UTAU stem):

| "Original" given to `reference` | Bleed | Level error | Syllable-dynamics error | Reverb-level error | Width error | Tone error (rms, ≥ 300 Hz) |
|---|---|---|---|---|---|---|
| Lossless, no limiter | −41 dB | −0.02 dB | +0.01 dB | +0.3 dB | +0.1 dB | 0.2 dB |
| Lossless, limited master | −39 dB | −0.7 dB | +0.5 dB | +0.8 dB | +0.8 dB | 0.4 dB |
| 320k mp3, limited master | −31 dB | −0.6 dB | +0.9 dB | +4.5 dB (flagged as too bleedy) | +1.2 dB | 2.1 dB |

The −0.6 dB level error in limited masters is real, not separation error. The vocal pushes the limiter harder in the full version than the inst alone does in the off-vocal, so the released vocal really is a little quieter against the off-vocal.

On the lossless reference, three checks behave as intended:
- The original's own vocal comes back all `ok`.
- The vocal +3 dB comes back as "lower the vocal 3.0 dB".
- A +4 dB push on a single phrase comes back as a −4.0 dB ride on exactly that phrase.

The dry UTAU stem gets the full recipe: add reverb to −21 dB, add stereo returns, compress harder, and the EQ fit takes the shape mismatch from 2.8 to 0.7 dB rms.

## Negative results

- **Refitting the subtraction gain every 2 s** fits the vocal itself and cancels it: the recovered level came out at −26.7 dB instead of about −8.5 dB. Removed.
- **Per-frame gain as plain least squares** works on real audio (−40 dB lossless) but is dominated by vocal-heavy frames on dense synthetic mixes (−27 dB). **Whitened least squares** fixes the synthetic case but breaks lossless real audio (−30 dB, wrong pitch). The median over bins is robust on all three.
- **Restricting that median to the inst's stronger bins** gained 1.7 dB on mp3 and nothing on lossless. Removed.
- **Using the mp3 vs a lossless full version** matters only after the limiter is tracked: before that, the limiter dominated both at about −25 dB.
