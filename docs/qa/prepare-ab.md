# Private AA listening and retention check

Use the same dry exports, REAPER version, time zero and monitoring chain for the manual baseline and AA. Keep a sparse verse, a dense chorus and a passage you like. Log exact start and end samples for each. Choose the same boundaries for both versions, including a tail where relevant. Leave silence as silence.

1. Record manual setup, waiting and editing times independently. Repeat from a new folder using prepare. Snapshot before edits and after the first usable balance. Save, close, move, reopen and check alignment, gain and bypass.
2. Render the identical time selection from each version at 48 kHz without normalization or master FX. Use the longer end and silence-pad a shorter tail. Keep the originals closed. Check both renders for clipping.
3. Use the helper below or place both renders at zero on separate tracks in an unsaved empty monitoring project. For separate tracks, mute one before starting playback. Measure each passage separately with the same integrated loudness meter. Lower the louder monitoring fader by the measured LU difference. Remeasure and log the residual. Target at most 0.2 LU. Skip silent or ungated readings.
4. Switch exclusively at the same cursor position with playback stopped. Randomize labels where practical. Record preference, artifacts and unnecessary changes before revealing the order. Discard this monitoring project. Verify source projects and exports remain unchanged.
5. Record the kept, adjusted, bypassed, removed and unknown counts from retained. Log paired active seconds and waiting separately. Report sample count, median paired time difference, reversals, control damage and listening outcomes. A 10% improvement is directional. Treat regressions or missing evidence as a reason to withhold promotion. Pick one frequent remaining edit for investigation only after reviewing repeated observations.

## Prepare a blind passage

Use two aligned stereo 48 kHz 32-bit float WAV prints. For example, compare a [neutral and a prepared preview](../guides/prepare.md#print-a-fresh-aa-session-offscreen) of the same sources. Confirm both passed verification. Keep your editable sessions closed. From the repository root with Node 22+, FFmpeg and FFprobe available, choose a new output folder and a zero-based start and exclusive end in sample frames. This example selects seconds 30 through 50.

```sh
node scripts/compare.cjs neutral/mix.wav prepared/mix.wav trial 1440000 2400000
```

Choose 1 to 300 seconds starting inside both files and ending within the longer one. The helper copies untrimmed samples for the selected passage, adds silence to the shorter tail and randomly assigns A and B. It estimates integrated loudness and true peak with FFmpeg's ebur128 filter. It only attenuates, lowering the common target if needed for 1 dB of monitoring headroom. It measures both trimmed signals again. The trims apply to REAPER take volume only. Listening directly to the WAVs skips the trims.

Require a successful exit and a new `monitor.json`. It logs both boundaries, per-take attenuation, loudness, true peak and the residual in LU. Skip silent or ungated excerpts and residuals above 0.2 LU. Failed runs can leave partial files. Retry in a fresh directory.

1. Open a fresh, stopped, empty REAPER project with no master processing. Run the generated `trial/Compare.lua` using the Actions list. It loads the two takes into a single selected item at zero and disables simultaneous take playback. It starts on A.
2. Listen, stop and switch with **Take: Switch items to next take** (default **T**). Start again at the same cursor position. Keep monitoring gain fixed. Use a different trial folder for each passage.
3. Write down A, B or tie, the first repair you would make and any new trouble with consonants, tone, depth or dynamics. Then open `reveal.json` to map A and B to the first and second input arguments. Discard the listening tab without saving. Keep the files and listening log private.

The generated tests in `scripts/compare.test.cjs` check sample placement, unequal tails, silent passages, refusal to overwrite, unmodified inputs and the loudness residual. A Windows REAPER 7.76 x64 offscreen check switched A to B and back to A on a generated four-second trial with zero start offsets, one active take and unchanged source files. The trims were 0 and −0.1 dB, with 0.0 LU residual at the meter's displayed precision. This verifies switching and setup. No listening preference was collected.
