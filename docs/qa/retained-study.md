# Which AA settings changed after import?

## Compare one mix without worksheets

Keep the original non-neutral bundle and its media intact. With playback stopped, run its [Snapshot.lua](../guides/prepare.md#review-your-edits) after import and again after saving the edited copy of the same project variant. The second capture must fall in a later clock second. Two distinct captures with identical settings are valid.

From the checkout, supply the path to your trusted local Meek executable, the bundle, then the two actual snapshot files in order. Replace the example paths and numbers. On Windows include the `.exe` extension.

```sh
node scripts/retained-study.cjs --snapshots --meek ./target/debug/meek "../My mix" "../My mix/snapshot-2.json" "../My mix/snapshot-5.json"
```

This runs `meek retained` locally for each selected file, including its plan and media checks. It prints anonymous JSON counts without saving reports. In `controls`, `matched` means both readings matched the plan within tolerance. Check `baseline_mismatch` and `unknown` before interpreting departures. Read `fader_balance` separately for shared trim and `context` for other changes. These observations cannot show intervening edits, elapsed work or why settings were left in place.

Add `--text` for a short review in plain English.

```sh
node scripts/retained-study.cjs --snapshots --text --meek ./target/debug/meek "../My mix" "../My mix/snapshot-2.json" "../My mix/snapshot-5.json"
```

When relative balance changes, **Vocal minus backing** shows the measured difference between faders at each snapshot. Equal trims can leave that difference unchanged. **Room send** and **Echo send** show measured changes only when both readings have verified routing and active returns. A return can be adjusted through its plugin alone.

A post-FX Volume envelope is tracked separately from pre-FX rides. A new non-default envelope can make the static fader reading unknown. The comparison cannot tell which points moved. Older snapshots lack this check and show an unknown envelope state.

Read the fader difference alongside the planned rides and effects. **Changed** lists other settings that matched the plan at first and differed at the second reading. **Unknown** means the comparison lacks a reliable reading. **Different from plan at start** flags a mismatch in the first snapshot. Check that starting point before interpreting the second.

If a capture ID or time is missing or invalid, review each snapshot separately. This also helps when a paired setting is **Unknown**. Run the command once per file, replacing the example snapshot name.

```sh
./target/debug/meek retained --bundle "../My mix" --snapshot "../My mix/snapshot-5.json" --text
```

Each reading compares one snapshot with the plan. A newer snapshot can show a post-FX Volume envelope even if the older one lacks that check. You cannot tell when the envelope appeared. Re-exporting an older snapshot cannot supply a missing capture ID or time.

Both faders and every planned ride can match even with a muted item, a take gain change or an extra envelope point outside a ride. Check the indicated media, envelopes or effects in the project and listen with both tracks.

## Collect the two readings

Use this separate workflow alongside the [paired editing study](prepare-baseline.md#summarize-several-recordings) for [#156](https://github.com/sweeneyngo/meek/issues/156). A mixer can keep a repair that removes an AA suggestion. They can also leave an incorrectly imported setting alone. Check the starting state before attributing a change to editing.

1. Keep the original assisted bundle, paired worksheets, host version, private notes and snapshots outside Git. Verify privately that the bundle belongs to that recording. Use the non-neutral project variant the mixer actually edited.
2. Use a bundle generated with the current snapshot writer. Save a [snapshot](../guides/prepare.md#review-your-edits) after import, before any edits, then another at the agreed finish. Keep two separate captures even if you change nothing. The finish must fall in a later clock second. Record their order and which project was open. Keep any intermediate snapshots separate.
3. In a shell with UTF-8 redirection, save the two JSON reports under the paired worksheet folder. Use fresh output names and substitute the actual snapshot numbers. The example uses a POSIX shell with overwrite protection.

```sh
set -C
meek retained --bundle ../cover-a --snapshot ../cover-a/snapshot-1.json > ../log-a/retained-before.json
meek retained --bundle ../cover-a --snapshot ../cover-a/snapshot-2.json > ../log-a/retained-after.json
```

Repeat for each recording. Supply the same worksheet folders as the timing summary, each followed by its bundle. Leave a missing reading absent. Never copy one report into both slots.

```sh
node scripts/retained-study.cjs ../log-a ../cover-a ../log-b ../cover-b
```

The study reads worksheets, saved retained JSON, bundle manifests and bundle reports. It never opens audio, projects or listening keys. The earlier `meek retained` commands check the media and plan. The study checks report hashes, run IDs, project variants, ride positions and planned stage order. It rejects a reused run, identical ordered pair of source hashes or shared capture ID across recordings being compared.

Each new `Snapshot.lua` write requests a fresh GUID from REAPER and records the computer's Unix time in seconds. The JSON from `meek retained` carries the original `capture.id` and `capture.unix_s`. Exporting a snapshot again preserves its identity. Keep these reports private. The aggregate omits IDs and timestamps. The checks can detect accidental reuse but cannot authenticate files, establish the accuracy of a clock, link a worksheet to its bundle or measure editing time.

## Read the counts

- Compare `submitted`, `eligible` and `excluded` with the timing summary. The counts in `coverage` sum to `eligible`. A stopped import takes precedence over a missing reading, then an unavailable project variant. Even a missing reading needs its original bundle for the source and run checks.
- Both summaries count an explicit `import_stopped` marker even if a raw snapshot was saved in a report slot by mistake. A stop supplies no control observations. Check both files and use the original `meek retained` JSON. Conflicting run IDs and invalid statuses still block the study.
- `unverified_capture` includes older snapshots or reports and missing or invalid capture metadata. Individual review still works. Never invent a capture ID or time. File names and modification times cannot establish the original observations.
- `reused_capture` means both readings have the same capture ID. `unordered_capture` means distinct captures have tied or reversed timestamps. Check the original endpoints and the host clock. Only `compared` pairs with distinct IDs and increasing times contribute to the counts below. Identical settings are valid.
- For each row of `controls`, `planned` counts suggestions across compared recordings. Each fader counts once per recording. Each ride counts once per interval. Each native stage counts only in variants that planned it. A confirmed stage counts as kept. An unplanned effect contributes nothing.
- A known departure at import counts as `baseline_mismatch`, regardless of the finish. An unreadable start or a matched start with an unreadable finish counts as `unknown`. Otherwise the final outcome is `kept`, `adjusted`, `removed` or `bypassed`. These six counts sum to `planned`. An unavailable stage can have several causes. Do not infer a removal.
- Use `recordings_changed` out of `recordings_planned` for recurrence by recording code. Only an adjustment, removal or bypass from a confirmed start counts. Ten altered rides on one recording contribute one recording. `repeated_changes` ranks categories with at least two changed recording codes by that count, including ties. Check [shared sources](#did-the-recordings-share-inputs), unknowns and baseline mismatches alongside the ranking. A higher count can reflect more opportunities.
- Each `context` row totals `coverage.compared`. Check for changes to media, envelopes and effects, including changes outside the planned rides. These checks overlap the controls. Never add them together.
- `vocal_item_timing` and `instrumental_item_timing` compare item position, length, take offset and playback rate. A move and a trim on one take count once. Any known difference makes that endpoint changed. A match requires all four readings. A shifted item can leave the fader and every ride unchanged.
- `vocal_source_path` and `instrumental_source_path` separately count agreement with the expected file location. A relocated copy can have a different path. No paths appear in the summary. Verify the source privately before interpreting a mismatch.

For these four rows, a changed start counts as `baseline_mismatch`. An unknown start counts as `unknown` even if the finish differs. With a matched start, count the finish as `matched`, `changed` or `unknown`. Earlier reports with valid captures but no placement readings contribute unknowns. Placement results leave worksheet clocks, control counts and recurrence unchanged.

## Did the recordings share inputs?

Read `source_groups_changed` out of `source_groups_planned` in each control row. A group counts once if any compared recording in it planned that control, and once as changed if any had a confirmed departure. Two vocal adjustments on recordings with the same backing can put `vocal` in `repeated_changes` with just one changed source group.

Eligible bundles belong to the same group if either input hash matches either input in another bundle, including indirect links. For example, a third bundle using the first recording’s vocal and the second recording’s backing connects both. Even a stopped import or missing reading can establish that link through its validated manifest. Only compared recordings contribute control observations. Excluded worksheets supply no links.

The summary omits hashes and group membership. Shared backing can connect distinct performances, and re-encoding both files can hide reuse. Separate groups cannot establish independent songs.

## Did the relative fader balance change?

Lowering both faders by 3 dB on two recordings puts both `vocal` and `instrumental` in `repeated_changes` even if their difference never changed. Read `fader_balance` alongside those individual counts. Its five counts sum to `coverage.compared`.

The study uses the [vocal minus instrumental fader difference](../guides/prepare.md#did-the-lead-move-relative-to-the-backing). Both captures must agree with the bundle plan. Both faders must start as `kept` with a relative difference less than 0.01 dB from plan. The study subtracts the starting `delta_db` from the finishing `delta_db` using the CLI's 0.001 dB precision.

- `vocal_higher` and `vocal_lower` count relative moves of at least 0.01 dB in either direction with at least one fader adjusted or reset to unity. Either track can account for the move.
- Below that threshold, `shared_trim` means both faders changed and `unchanged` means both stayed within tolerance. A shared trim can be up or down. The reports cannot establish the amount of the common change or why it was made.
- `unknown` includes mismatched starts, missing or inconsistent readings, older reports without both static fader measurements, and ambiguous cases such as one changed fader with a subthreshold difference.

These counts describe positions at two moments. Rides, media edits and processing can change the audible balance even when the fader difference stays fixed.

## Decide what to investigate

Compare recurring settings with the [manual baseline](prepare-baseline.md), kept assisted repairs, whole-run reversals and median paired active time. An endpoint comparison cannot count edits undone between snapshots. Keep measured clocks separate from estimates. Treat a 10% shift as directional and report the sample size, variation and possible manual-first practice effect.

Review [blind choices and damage](prepare-baseline.md#count-listening-outcomes), especially protected passages. A change to a setting alone establishes neither preference nor a regression. If repeated repairs and listening evidence agree, choose one change to test on fresh material. If evidence is sparse, mixed or missing, stop and state what remains unknown.

Run `node --test scripts/retained-study.test.cjs` to check the counting rules with generated records. These tests supply no measured editing time, actual host observations or listening verdict.
