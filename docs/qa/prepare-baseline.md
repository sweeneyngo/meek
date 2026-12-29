# Manual UTAU baseline · #130

Use a private session for each recording and mixer. Keep song titles, paths, voicebank identifiers, lyrics, projects and recordings out of public reports.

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

1. Use local codes for `recording` and `mixer`. Record the REAPER version and whether the material is `reserved`, `familiar` or `generated`. Both copies of `prior_aa_exposure` refer to hearing an AA version of that recording **before either run**. Use the same three start and exclusive end frames on the 48 kHz comparison clock. The protected line can overlap a verse or chorus.
2. Complete and save the manual sheet before hearing the AA mix. Use seconds. Enter zero only if measured. Leave unknowns as `null`. For each run count all necessary repairs, and describe the first three in order, or fewer if that is all you made. Use active editing seconds so far for `elapsed`. The init command lists the allowed passage and problem names. Record values before and after, the unit, why you made the change and whether you kept it.
3. For the assisted run, confirm the manual sheet was saved first, the inputs and monitoring matched, and the untouched AA mix was preserved. For both runs, record whether you reached the same stopping point and whether any further work stands between the mix and publication. Save the reason and any unresolved concerns in `private_notes`.

Only `paired` results report differences. Negative `assisted_minus_manual.active` means less active time with AA. Active time combines setup and editing. Waiting is separate. CLI and import elapsed times can overlap those clocks. An incomplete sheet or incomparable pair yields no difference. The report omits names, codes, setting values, reasons and free text.

To check [blind playback](prepare-ab.md#record-decisions-before-looking-up-the-order) alongside timing, pass three comparison folders in verse, chorus, protected order. Use the same input order for all three.

```sh
node scripts/paired.cjs check ../session-log verse chorus control
```

The helper checks each three-take comparison against both sheets' sample ranges and reports `listening` separately. A value of `null` means no folders were supplied. Neither `pending` nor `ready` reveals the keys. Matching ranges cannot establish source identity, session order or audible benefit. Check those separately. Exclude generated signals, familiar material and prior exposure from claims about unseen songs.

## Summarize several recordings

After checking each pair, pass all worksheet folders from the same evaluation together. Keep one recording code across versions and operators.

```sh
node scripts/paired.cjs summarize ../log-a ../log-b ../log-c
```

The command reads only the two worksheets per folder. The report omits paths, codes, notes and individual edits. A malformed worksheet stops the summary. A valid incomplete sheet contributes to the exclusion count.

- Check `submitted`, `eligible` and `excluded` first. A recording code in multiple folders excludes all those folders, even if one run was incomplete. The check ignores capitalization and surrounding spaces. Different aliases for one song can still cause double counting.
- After duplicates, the command excludes incomparable and incomplete pairs, generated or familiar material, then prior exposure. Only complete, comparable pairs marked `reserved` with no prior AA exposure contribute. These are self-reported labels.
- Each entry in `changes` describes the assisted value minus the manual value **within each recording**. It gives the median and range of those differences and counts how many went down, stayed the same or went up. Clocks are in seconds. With no eligible pair the median and limits stay null. CLI elapsed time has no manual counterpart and appears separately.
- `early_repairs` counts each problem at most once per recording per run, across the first three fixes. Each category’s four occurrence counts sum to `eligible`, including runs with zero repairs. A kept repair means the mixer kept an edit they made. Check `runs_over_three_repairs` for runs where later repairs have no categories.
- `most_repeated_kept_assisted` lists all tied categories that appeared as a kept edit on the most assisted recordings, with at least two recordings required. Review those passages before deciding what to investigate. A missing category may have appeared later in the session.

Working manually first gives the mixer practice on the song. The same mixer may also appear across multiple trials. A shorter clock cannot establish a better mix. The summary leaves `listening` null and never opens a playback key. Report the [listening decisions](prepare-ab.md#record-decisions-before-looking-up-the-order), control damage and retained AA settings separately.

## Decision

Rank static gain, phrase gain, compression and tone by repeated audible benefit, effort and whether they disturbed the control. Mark an untried effect untested. Do not infer a preference from loudness alone. Record sample count and uncertainty. A single take can guide the first prototype but cannot validate a universal preset.

**Anonymized report fields** · host version, number of trials, active setup and edit seconds, waiting seconds, first changes in order, faults by passage type, control outcome, retained versus reversed changes, provisional priority and remaining unknowns.
