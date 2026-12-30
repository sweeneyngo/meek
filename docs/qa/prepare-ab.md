# Private AA listening and retention check

Use the same dry exports, REAPER version, time zero and monitoring chain for the manual baseline and AA. Keep a sparse verse, a dense chorus and a passage you like. Log exact start and end samples for each. Choose the same boundaries for both versions, including a tail where relevant. Leave silence as silence.

1. Record manual setup, waiting and editing times independently. Repeat from a new folder using prepare. Snapshot before edits and after the first usable balance. Save, close, move, reopen and check alignment, gain and bypass.
2. Render the identical time selection from each version at 48 kHz without normalization or master FX. Use the longer end and silence-pad a shorter tail. Keep the originals closed. Check both renders for clipping.
3. Use the helper below or place both renders at zero on separate tracks in an unsaved empty monitoring project. For separate tracks, mute one before starting playback. Measure each passage separately with the same integrated loudness meter. Lower the louder monitoring fader by the measured LU difference. Remeasure and log the residual. Target at most 0.2 LU. Skip silent or ungated readings.
4. Switch exclusively at the same cursor position with playback stopped. Randomize labels where practical. Record preference, artifacts and unnecessary changes before revealing the order. Discard this monitoring project. Verify source projects and exports remain unchanged.
5. Use the [paired timing check](prepare-baseline.md#check-a-manual-and-assisted-pair) for the two sessions. Record the kept, adjusted, bypassed, removed and unknown counts from retained. Log paired active seconds and waiting separately. Report sample count, median paired time difference, reversals, control damage and listening outcomes. A 10% improvement is directional. Treat regressions or missing evidence as a reason to withhold promotion. Pick one frequent remaining edit for investigation only after reviewing repeated observations.

## Prepare a blind passage

Use two or three aligned stereo 48 kHz 32-bit float WAV prints. For example, compare a [neutral and a prepared preview](../guides/prepare.md#print-a-fresh-aa-session-offscreen) of the same sources. Confirm each print passed verification. Keep your editable sessions closed. From the repository root with Node 22+, FFmpeg and FFprobe available, choose a new output folder and a zero-based start and exclusive end in sample frames. This example selects seconds 30 through 50.

```sh
node scripts/compare.cjs neutral/mix.wav prepared/mix.wav trial 1440000 2400000
```

For a three-way comparison, finish the [manual baseline](prepare-baseline.md) before hearing AA. Keep the first AA print unchanged. Add the third file before the output folder to hear the same words at a single monitoring target across all three versions.

```sh
node scripts/compare.cjs neutral/mix.wav manual/mix.wav prepared/mix.wav chorus 1440000 2400000
```

Each new two- or three-take folder records one private fingerprint in `monitor.json` covering the complete input files in command order. Renaming or copying the files preserves it. Re-exporting, changing metadata or swapping different inputs can change it, even if the selected samples sound identical. Keep the originals unchanged while preparing all passages. For the [paired listening summary](prepare-baseline.md#count-listening-outcomes), use the same three complete prints in that order for every passage of one recording.

You still need to confirm which recording and mix each input represents. Repeating the same mistake in every command can pass a consistency check. The ordinary `listen.cjs` commands check the saved comparison without reopening the full prints. Older folders without a fingerprint remain readable.

Choose 1 to 300 seconds starting inside every file and ending within the longest one. The helper copies untrimmed samples for the selected passage, pads shorter tails with silence and randomly assigns A and B, plus C when present. It estimates integrated loudness and true peak with FFmpeg's ebur128 filter. It only attenuates, lowering the common target if needed for 1 dB of monitoring headroom. It measures every trimmed signal again. The residual is the difference between the loudest and quietest take. The trims apply to REAPER take volume only. Listening directly to the WAVs skips the trims.

Require a successful exit and a new `monitor.json`. It logs both boundaries, per-take attenuation, loudness, true peak and the residual in LU. Skip silent or ungated excerpts and residuals above 0.2 LU. Failed runs can leave partial files. Retry in a fresh directory.

1. Open a fresh, stopped, empty REAPER project with no master processing. Run the generated `trial/Compare.lua` using the Actions list. It loads all takes into a single selected item at zero and disables simultaneous take playback. It starts on A.
2. Listen, stop and switch with **Take: Switch items to next take** (default **T**). Start again at the same cursor position. Keep monitoring gain fixed. Use a different trial folder for each passage.
3. While the order is hidden, fill in that folder's `rating.json` as described below. Discard the listening tab without saving. Keep all files and notes private.

### Record decisions before looking up the order

Edit only `rating.json`. Leave an unplayed passage blank. For each letter, replace `damage` with `true` if you hear a new problem such as clipped consonants or a washed-out line, `false` if you checked and heard none, or `null` if you cannot decide yet. Put the first change you would make in `first_repair` as a quoted note or leave it `null`. A suggested fix is separate from an edit you actually made. Set `preferred` to a quoted letter, `"tie"` or `"unsure"` after listening. The initial `null` means no verdict.

Replace each value in place. A repeated field in the same JSON object stops review, even if both values agree. If a rating is ambiguous, leave it `null` until you can check it again.

From the checkout, check all related passages together. The names below refer to the comparison folders you created. Keep the input order consistent across passages.

```sh
node scripts/listen.cjs verse chorus control
node scripts/listen.cjs --reveal verse chorus control
```

The first command reports pending fields or `ready`. It checks the sample ranges, loudness, trims, clips and playback script without reading the order. The second reads the keys only when every supplied passage has a preference and a damage judgment for each take. Leave `reveal.json` closed until then. The tool cannot check whether someone listened or looked at a key early.

Results follow the folder order. After reveal, `order` maps letters to the original command's input numbers starting at one. Compare `preferred_input` with `damaged_inputs` even on the protected line. If a revision causes damage, return to the preserved project. A tie or uncertainty gives no reason to replace it. The command never edits the projects, ratings or presets. It omits private notes and paths. If the comparison is older and lacks a rating sheet, or if the files changed, run the comparison again in a new folder and listen again.

### Check the complete prints from Node

For a review that requires specific prints, pass `expectSources` as the validation callback. Use the original command order and the same inputs for every supplied folder.

```js
const {review, expectSources} = require('./scripts/listen.cjs')
const expected = expectSources(['neutral/mix.wav', 'prepared/mix.wav'])
const result = review(['trial'], false, expected)
```

The callback rereads the complete prints on each review. Keep `false` for blind checks. Only request `true` for an explicit reveal after rating. A missing fingerprint, changed print, different input count or reversed order of distinct prints stops the review before it opens any order key. For an older card that needs this check, prepare a new comparison and rate it separately. The fingerprint alone cannot identify a verified preview or establish a listening preference.

### Check a two-way preview before reveal

For a new [Space bypass preview](../guides/prepare.md) with two automatic takes, keep `trial/listen.sha256` private alongside the comparison. This covers leveling, de-essing and low-mid EQ when there is no third lift take. The link binds the exact original and trial `verified.json` files, both full mix prints in original-then-trial order and the randomized playback cards. A separate EQ control passage is included when present. Edit only the ratings.

Run the check on the preview root. It prints only `pending` or `ready` and the passage count. It never opens the order keys.

```sh
node scripts/preview-link.cjs first-pass
```

For a private programmatic reveal after rating, call `require('./scripts/preview-link.cjs').reviewPreview('first-pass', true)`. This repeats the checks for the whole set before reading any key. Results follow the usual listening format, with the main passage first. Input 1 is the original and input 2 is the bypass. Keep any results private. The check neither changes a project nor chooses a take.

An older or manually created comparison can still use ordinary `listen.cjs` review. Never reconstruct a missing link. If the link fails, keep the original project and use a fresh preview and new ratings for linked evidence. This check detects accidental substitution. It cannot authenticate the person who rated a card or confirm the contents of a project edited after rendering.

### Request a project recommendation

New linked two-way bypass previews also write `trial/projects.sha256`. This private receipt binds the listening link, the exact Space and Trial project bytes used for rendering, and the expected vocal and backing filenames and file hashes. Keep both projects and media unchanged. Run the first check while blind. Run the second only when you are ready to reveal every rated passage.

```sh
node scripts/preview-verdict.cjs first-pass
node scripts/preview-verdict.cjs --reveal first-pass
```

The blind check reports `pending` or `ready` without reading the order. Incomplete ratings stay pending even with `--reveal`. Missing, changed or swapped evidence gives `unverified`, no recommendation and a nonzero exit. An older preview without a project receipt can still use its existing listening review. Never add a receipt retrospectively.

Finish saving every rating before starting a review. The command rechecks the rating files after print verification and again after reading the order keys on reveal. If it detects a concurrent save, it withholds advice. Run the check again once the files are stable. Ratings remain editable between checks.

After reveal, check `preference` and both `damage` flags. An `unsure` response, opposing choices across passages (`conflict`) or damage to the original always withholds advice.

If the two takes have identical audio samples and equal playback trims throughout any rated excerpt, including a separate EQ control, the command still reports the ratings. Preference alone then gives no recommendation. A damage flag on the revision alone can still warrant returning to the original.

When every rated excerpt has distinct playback, these rules apply.

- `reopen_original` suggests returning to `session/Space.rpp` when every passage favors the original or the revision alone has a damage flag. That flag can override a preference for the revision or a tie.
- `audition_revision` suggests listening to `session/Trial.rpp` when every passage favors the revision and neither version has damage.
- With no damage, a `tie` or a choice alongside a tie (`partial_tie`) gives no recommendation.

The command never opens or rewrites projects, changes ratings or performs a rollback. It checks local evidence at review time. It cannot detect deliberate replacement of all evidence or guarantee that another host will resolve the same media.

### What the tests cover

The generated tests in `scripts/compare.test.cjs` check sample placement, unequal tails, silent passages, refusal to overwrite, unmodified inputs and the loudness residual. A Windows REAPER 7.76 x64 offscreen check switched A to B and back to A on a generated four-second trial with zero start offsets, one active take and unchanged source files. The trims were 0 and −0.1 dB, with 0.0 LU residual at the meter's displayed precision. A second offscreen check used three asymmetric stereo tones starting at frame 24013 and ending before frame 120013, including one padded tail. REAPER cycled A → B → C → A. Each saved state rendered only the active take. The maximum absolute sample error against the source excerpt times its take gain was below 0.000001. Loudness spread was 0.1 LU. These checks establish playback behavior. No listening preference was collected.

## Guard against unnecessary rides

A short vocal jump must rise at least 5 dB above its local phrase for 80–350 ms. Each neighboring 200 ms window must be steady. Before applying a 3 dB cut, AA checks the median vocal minus backing level over the jump and both neighboring windows. Each window needs usable paired audio in more than half its frames. The jump must stand at least 3 dB above the higher neighboring balance. Otherwise the proposed cut could push the vocal below its neighbors. The report records the time and reason for skipping it. These are conservative trial settings.

The 48 kHz controls use 10 ms steps and generated 250 Hz tones. One 200 ms vocal-only jump must get a single −3 dB ride with its detected end one hop later. Raising the steady backing by 6 dB moves the fader while keeping that ride. Three matching 200 ms accents in both tracks must produce no rides. Removing the middle backing accent must produce exactly one. Other controls protect longer repeated lifts, rests and quiet syllables. A noise proxy uses seed 318. The quiet-vowel test allows two hops of boundary error and no independent false region for a 40 ms consonant or low breath proxy. In the generated test the two onsets were within 10 ms and the two ends within 20 ms. Neither noise proxy created a third phrase. Moving the backing fader or replacing the backing with silence left both regions unchanged. No real breath detection accuracy is implied.

Run `cargo test --locked -p meek-core --test aa controls::` for repeatability. The fault checks in `scripts/mutants.tsv` reverse fader correction and disable shared-accent protection separately. Each must break its corresponding test. Keep these engineering checks separate from judgments of vocal clarity.
