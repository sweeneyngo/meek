# Manual UTAU baseline · #130

Use a private session for each recording and mixer. Keep song titles, paths, voicebank identifiers, lyrics, projects and recordings out of public reports.

The optional [trial clock](trial-clock.md) records setup, waiting and editing in the terminal. Use a fresh clock for each run. Immediately before copying seconds and repair marks, check the recording code and confirm that the open worksheet matches the manual or assisted run. Transfer the readings before starting another run. Leave missed measurements blank.

Only the assisted worksheet uses `seconds.cli_elapsed`. A value on the manual sheet, including zero, stops the check. Verify the entire set of readings before correcting the sheet. Omitted or null CLI fields are allowed on the manual sheet. The clock cannot detect a swap between recordings.

## Time one assisted preparation automatically

After saving the manual sheet, you can have the assisted clock launch one preparation. Use Node 22 or later, your trusted local `meek.exe` (or `meek`), the two inputs and a new session folder. Use a private terminal because the launch arguments can remain in shell history.

```sh
node scripts/trial-clock.cjs assisted --prepare ./meek.exe --vocal "voice.wav" --inst "backing.wav" --out ../new-session --responsive --space --bpm 120
```

Choose the usual prepare options for the trial. The clock accepts `--foundation`, `--responsive`, `--space` and its `--fixed-space` or `--bpm` options. Enter `run` once when ready. This creates the session without opening REAPER. The clock measures elapsed time from launching `meek prepare` through completion, including its subprocesses once. It checks the saved-session response privately and prints no media paths. Find the plan in the new folder's `report.json`.

Keep switching phases yourself. For example, enter `swait` if you stop working to wait during setup. Preparation never changes the current phase. Time host import separately with `import start` and `import stop`. Wait for the completion notice before `finish`. Copy `seconds.cli_elapsed` as its own reading. Never add it to active or waiting time.

This mode disables `cli start`, `cli stop` and `zero cli`. A missed, failed, skipped, repeated or unfinished launch leaves CLI time null. A second `run` discards the reading and cannot launch another process. Skipping or finishing early does not cancel a running preparation. Keep failed attempts separate and use a fresh clock and folder for a retry. Without `--prepare`, the usual [trial clock commands](trial-clock.md) are unchanged.

## Inputs

Use a dry UTAU vocal export and the mastered stereo instrumental from the same arrangement and key. Prefer lossless WAV or FLAC. Export both from the same time zero and preserve leading rests. Do not normalize or add new processing. No original singer, UST, voicebank or stems beyond the two files are needed.

Identify a sparse verse, a dense chorus and one passage the singer likes as it stands. Use approximately 10 to 20 seconds per passage. The control can overlap one of the other two. The singer should confirm the choice before any edits. If the timestamps are unknown, nominate them together from a dry listening pass.

## One uninterrupted manual run

1. Record REAPER version, project sample rate, operator and normal starting template settings privately. Confirm there is no existing automation, processing or previous project for this trial. Keep the source files untouched.
2. Start the setup clock in an empty session with both files available. Import, name, route and check sync at a shared zero. Stop setup when both tracks play in sync with unity faders and no processing. Record separate waiting and troubleshooting time.
3. Start the edit clock at the first balance decision. Let the operator make ordinary edits in their preferred order. Note the first three edits before prompting about specific effects. Stop when the operator would start creative mixing. Do not count mastering, creative effects, documentation or output rendering. Pause for interruptions and count waiting separately.
4. Save a private copy. Compare verse, chorus and control with and without each edit, matching perceived level with temporary monitor trim. Record audible regressions and undo unwanted edits. Keep the original timing even if the operator revises an edit during comparison.
5. For #151 start again from the same source files and stopping criteria. Separate CLI runtime, host import and active editing. Compare repeated trials in varied order where possible.

| Clock | Seconds | Notes |
|---|---:|---|
| Setup, active | | |
| Setup, waiting | | |
| Editing, active | | |
| Editing, waiting | | |
| Interruptions, excluded | | |
| Export, separate | | |

| Passage | Range | Problem before editing | First change and units | Kept, reversed or unchanged | Listening result |
|---|---|---|---|---|---|
| Verse | | | | | |
| Chorus | | | | | |
| Already-good control | | | | | |

| Order | Elapsed edit time | Action and reason | Value before and after | Retained after comparison |
|---|---|---|---|---|
| 1 | | | | |
| 2 | | | | |
| 3 | | | | |

## Check a manual and assisted pair

From the checkout with Node 22 or later, choose a new private folder outside the repository. The first command creates blank `manual.json` and `assisted.json` worksheets. It refuses an existing folder. The second checks both without changing them.

```sh
node scripts/paired.cjs init ../session-log
node scripts/paired.cjs check ../session-log
```

1. Use local codes for `recording` and `mixer`. Record the REAPER version and whether the material is `reserved`, `familiar` or `generated`. Both copies of `prior_aa_exposure` refer to hearing an AA version of that recording **before either run**. Choose three distinct ranges on the 48 kHz comparison clock. Enter the same start and exclusive end frames on both sheets. The protected line can overlap a verse or chorus. Reusing an exact range under two labels stops both timing and listening summaries, even if both sheets agree.
2. Complete and save the manual sheet before hearing the AA mix. Use seconds. Enter zero only if measured. Leave unknowns as `null`. Edit each field in place. Use the exact template names for clocks, passage ranges and repair entries. The check rejects duplicate fields and template names with whitespace at either end. For each run count all necessary repairs, and describe the first three in order, or fewer if that is all you made. Use active editing seconds so far for `elapsed`. The init command lists the allowed passage and problem names. Record values before and after, the unit, why you made the change and whether you kept it.
3. For the assisted run, confirm the manual sheet was saved first, the inputs and monitoring matched, and the untouched AA mix was preserved. For both runs, record whether you reached the same stopping point and whether any further work stands between the mix and publication. Save unresolved concerns in `private_notes`.

For each run, enter the total number of edits you undid in `reversed_edits`. Count each repair marked `"kept": false` once, even if several addressed the same problem. Include later undos beyond the first three repairs. Leave an unknown total or retention decision `null`. A total below the logged undos makes the pair `incomparable` and excludes it from paired summaries. Check the flagged `manual.reversed_edits` or `assisted.reversed_edits` against your notes.

Before opening AA, run `node scripts/paired.cjs manual ../session-log`. This reads only the manual sheet. Resolve missing entries (`incomplete`) or conflicts (`incomparable`) while you can still check the session. A complete reserved sheet with no prior exposure returns `ready`. Other complete sheets return `practice`. This checks what you recorded. It cannot verify exposure or the order of events.

After both runs, confirm all three assisted safeguards and fill both sets of ranges. With FFmpeg and ffprobe available, prepare all three passages together from distinct, aligned stereo 48 kHz WAVs. Use the untouched first AA print. Choose a new private output folder with an existing parent.

```sh
node scripts/paired.cjs prepare ../session-log --neutral neutral.wav --manual manual.wav --aa first.wav --out ../blind
node scripts/paired.cjs check ../session-log ../blind/verse ../blind/chorus ../blind/protected
```

Each range must fit every print without padding. The helper fixes input order by role, shuffles each passage separately and leaves three blank rating cards. Use only a batch that returned `prepared`. If processing stops midway, leave the partial folder aside and retry with a new one. Missing times can remain unknown during listening. Keep the playback folders private and leave the reveal files closed.

Only `paired` results report differences. Negative `assisted_minus_manual.active` means less active time with AA. Active time combines setup and editing. Waiting is separate. CLI and import elapsed times can overlap those clocks. An incomplete sheet or incomparable pair yields no difference. The report omits names, codes, setting values, reasons and free text.

`assisted_minus_manual.active_percent` divides the active difference by manual active seconds and multiplies by 100. **Positive means AA took longer.** For example, 100 manual seconds and 90 assisted seconds give −10%. A zero manual time makes the percentage undefined, even if both clocks read zero.

The two worksheets are enough for a timing check. If you also saved [retained reports](retained-study.md#collect-the-two-readings), keep `retained-before.json` and `retained-after.json` in the worksheet folder for the same assisted run. An `import_stopped` status in either file contradicts completion, even if the other file is missing. `check` reports `incomparable` with `assisted.import_stopped` and withholds the difference. Verify the run privately. Keep failed attempts separate from a completed retry. Never discard a stop to obtain a faster result.

To check [blind playback](prepare-ab.md#record-decisions-before-looking-up-the-order) alongside timing, pass three comparison folders in verse, chorus, protected order. Use the same input order for all three.

```sh
node scripts/paired.cjs check ../session-log verse chorus control
```

The helper checks each three-take comparison against both sheets' sample ranges and reports `listening` separately. A value of `null` means no folders were supplied. Neither `pending` nor `ready` reveals the keys. Exclude generated signals, familiar material and prior exposure from claims about unseen songs.

Use the same three full prints in the same input order for every passage. The helper compares local fingerprints of the ordered files before opening any keys. If an older comparison lacks this evidence, regenerate all three comparisons in new folders and rate them again. Keep the original ratings separate. Timing checks without comparison folders still work.

## Summarize several recordings

The comparison treats floating-point noise in sums of fractional setup and edit times as a tie. The tolerance is three times machine epsilon times the larger total, capped at one nanosecond. Individual readings and repair counts remain unchanged.

After checking each pair, pass all worksheet folders from the same evaluation together. Keep one recording code across versions and operators.

```sh
node scripts/paired.cjs summarize ../log-a ../log-b ../log-c
```

The command reads the worksheets first. For worksheet-eligible pairs it checks either retained report present in the same folder. It needs no audio or bundle. Malformed worksheets, unreadable retained reports, conflicting retained run IDs or unrecognized report statuses stop the summary. The report omits paths, codes, notes and individual edits.

- Check `submitted`, `eligible` and `excluded` first. A recording code in multiple folders excludes all those folders, even if one run was incomplete. The check ignores capitalization and surrounding spaces. Different aliases for one song can still cause double counting.
- After duplicates, the command excludes incomparable and incomplete pairs, generated or familiar material, then prior exposure. Only complete, comparable pairs marked `reserved` with no prior AA exposure contribute. These are self-reported labels.
- If two eligible folders share an exact retained run ID or a valid capture ID, both `summarize` and `review` stop. Check the original reports privately. One endpoint in each folder is enough to detect reuse. Equal timestamps alone do not identify a capture. With worksheets alone the check relies on recording codes.
- `eligible` counts qualifying worksheets so the retained study can still report stopped imports in its coverage. `timing.included` plus `timing.import_stopped` equals `eligible`. Use **`timing.included`** for clocks, repairs and remaining work. Report stopped attempts separately. An explicit stop also counts if the raw snapshot occupies a retained report path by mistake. Use the retained JSON for the actual study. Without contrary evidence the check relies on the declared stopping point. It cannot verify that the reports belong to this worksheet or establish snapshot order.
- Each entry in `changes` describes the assisted value minus the manual value **within each included recording**. It gives the median and range of those differences and counts how many went down, stayed the same or went up. Clocks are in seconds. With no included pair the median and limits stay null. CLI elapsed time has no manual counterpart and appears separately.
- `active_percent` summarizes each recording’s percentage with equal weight. Read the median and range alongside `pairs`, the number of usable percentages. `fewer`, `same` and `more` sum to `pairs`. Zero manual baselines (`zero_manual`) and percentages too large to represent (`unrepresentable`) give null individual percentages and still contribute seconds. These two counts plus `pairs` equal `timing.included`.
- `active_percent.leave_one_out_median` gives the lowest and highest medians after omitting one usable recording at a time. Both bounds stay null with fewer than two percentages. A single pair describes only that recording. If the bounds span zero, the direction can depend on one recording. These bounds show sensitivity to individual recordings and do not estimate statistical confidence. Treat movement around 10% as directional only. It establishes neither a pass nor a listening preference.
- `first_repair.occurrence` counts recordings with a repair in the manual run only, assisted run only, both or neither. These counts sum to `timing.included`. The `manual` and `assisted` tables count the first logged problem by whether the mixer kept or undid that edit. Worksheet order breaks ties in elapsed time.
- `first_repair.elapsed_change_seconds` compares active editing seconds at the first logged repair, assisted minus manual. Its denominator is `occurrence.both`. A measured zero counts. A run without repairs has no first repair time. Leave unmeasured times null and keep estimates outside the worksheets. The two problems can differ. An earlier first edit alone says nothing about total time saved.
- `early_repairs` counts each problem at most once per recording per run, across the first three fixes. Each category’s four occurrence counts sum to `timing.included`, including runs with zero repairs. A kept repair means the mixer kept an edit they made. Check `runs_over_three_repairs` for runs where later repairs have no categories.
- Within each category, `manual` and `assisted` split the recordings that had that problem into `kept_only`, `undone_only` and `mixed`. If a mixer kept a fader adjustment and undid another balance edit, that recording counts once under `mixed`. Both `manual_kept` and `assisted_kept` include mixed results for their respective runs. Inspect those cases before choosing a priority. The separate `reversed_edits` total covers the whole run and cannot identify which category changed.
- `most_repeated_kept_assisted` lists all tied categories that appeared as a kept edit on the most assisted recordings, with at least two recordings required. Review those passages before deciding what to investigate. A missing category may have appeared later in the session.

Working manually first gives the mixer practice on the song. The same mixer may also appear across multiple trials. A shorter clock cannot establish a better mix. The summary leaves `listening` null and never opens a playback key. Report the [listening decisions](prepare-ab.md#record-decisions-before-looking-up-the-order), control damage and retained AA settings separately.

### What remains after editing?

At the end of each run, the operator can answer two optional questions about **the version they just edited**. Reaching `ready_for_creative_mixing` only sets the timing endpoint. Keep these answers separate from the blind comparison of the untouched AA print.

- How many further edits would you require before publication? Enter that whole number in `remaining_repairs`. Zero requires `still_needs_work` to be false. A positive count requires true. Keep completed repairs in `repairs`.
- Would you publish this version as it stands? Set `publication_decision` to `"publish"`, `"hold"` or `"unsure"` and enter a short, nonblank `publication_reason` privately. Use `"publish"` only when no work remains. You can still decline to publish a version that needs no more edits.

Leave an unanswered count or both publication fields null. Earlier sheets work without them. Only `summarize` reports these answers, as counts under `edited_outcomes`. It never prints reasons or draws a listening conclusion.

For each run and question, `known`, `unknown` and `invalid` sum to `timing.included`. Check invalid entries privately. An inconsistent count or an incomplete decision and reason cannot contribute to the corresponding result. A conflicting repair count also withholds a publish decision. These checks leave the original timing and listening eligibility rules intact.

- `remaining_repairs.zero` counts known runs with none left. `total` sums the remaining repairs across known runs. It stays null without a known count or if the sum exceeds the safe integer range.
- `paired_remaining` compares the assisted count with the manual count only where both are known. `fewer`, `same` and `more` sum to `pairs`. Use this comparison when the two runs have different coverage.
- The three `publication` choices sum to `known`. An explicit `unsure` differs from an unanswered question. No choice publishes anything.

## Count listening outcomes

Use the same input order for every [three-way comparison](prepare-ab.md#prepare-a-blind-passage). Supply the neutral mix first, the manual mix second and the untouched AA mix third. The letters are shuffled independently. Before playing anything, choose three distinct ranges per recording. The protected line may overlap another passage.

After recording the blind decisions, give `review` one group per recording. Each group contains the worksheet folder followed by the verse, chorus and protected comparison folders.

```sh
node scripts/paired.cjs review ../log-a a/verse a/chorus a/control ../log-b b/verse b/chorus b/control
```

- Include the same recordings as in the timing summary. The same worksheet exclusions apply. An `empty` result means no pair qualified. Excluded pairs contribute no listening data. Resolve any stopped-import conflict before preparing playback or revealing the group. A stop on a qualifying pair blocks the entire reveal.
- The command checks each eligible comparison against both worksheets. It rejects reused trials, changed playback files, missing takes and repeated ranges within a recording. It also rejects the same ordered prints under two eligible recording codes, even with fresh trials.
- Before reveal, the command also checks for repeated playback audio across eligible recordings in this batch. It stops if all three passages match, each with the same three clips in any letter order. It compares exact sample bytes in the generated stereo float WAVs, ignoring metadata and passage order. Sharing just one passage is allowed. The check keeps fingerprints private and leaves timing summaries unchanged.
- Verify recording codes and the neutral, manual and AA roles privately. Different prints can share all the selected audio, and changing even one sample can hide reuse. A correction after reveal updates an existing answer. Preserve the original blind decision separately and never pool successive reviews of the same trial.
- A missing choice or damage flag in any eligible passage leaves the entire result `pending`. No order key is opened. Use `check` on the individual groups to locate incomplete ratings.
- Once all eligible ratings are complete, the command reads the saved keys locally. `reviewed` reports counts overall and separately for verses, choruses and protected lines. Notes, recording codes, paths, letter assignments and individual scorecards stay out of the report.

Read `preferred` alongside `damage`. A listener can prefer a take and still flag a new problem. Ties and uncertainty count separately. `aa_only_damage` counts passages where the AA take alone had a damage flag. Investigate any such protected line before keeping a revision. Use `passages` as the denominator for these counts and report `recordings` alongside it. Three passages from one recording share a performance and a mixer.

Completed reviews include `verse_chorus_overlap`. Read `overlapping_recordings` out of `recordings` to see how often the verse and chorus shared any frames. Touching boundaries count as zero. For each recording, the command divides the shared frame count by the length of the shorter passage. `maximum_fraction_of_shorter` reports the largest of these fractions. An exact 1 means full containment. A one-frame shift can also round to 100% on display. Check the passages privately before drawing conclusions about sparse and dense sections. Protected lines can sit inside either passage and do not affect this measure. Overlap does not change eligibility.

After a complete reveal, compare the same passage in `damage_pairs.neutral` and `damage_pairs.manual`. Each comparison counts `aa_only`, `other_only`, `both` and `neither` within that pair. These four counts add to the passage count. For example, when AA and manual are flagged but neutral is clear, the neutral comparison counts `aa_only`, the manual comparison counts `both`, and the three-way `aa_only_damage` count stays unchanged. The two comparisons share the same passages. Do not add them or infer the cause of a flag.

## Decision

Rank static gain, phrase gain, compression and tone by repeated audible benefit, effort and whether they disturbed the control. Mark an untried effect untested. Do not infer a preference from loudness alone. Record sample count and uncertainty. A single take can guide the first prototype but cannot validate a universal preset.

**Anonymized report fields** · host version, number of trials, active setup and edit seconds, waiting seconds, first changes in order, faults by passage type, control outcome, retained versus reversed changes, provisional priority and remaining unknowns.
