# Which AA settings changed after import?

Use this check alongside the [paired editing study](prepare-baseline.md#summarize-several-recordings) for [#156](https://github.com/sweeneyngo/meek/issues/156). A mixer can keep a repair that removes an AA suggestion. They can also leave an incorrectly imported setting alone. Check the starting state before attributing a change to editing.

## Collect the two readings

1. Keep the original assisted bundle, paired worksheets, host version, private notes and snapshots outside Git. Verify privately that the bundle belongs to that recording. Use the non-neutral project variant the mixer actually edited.
2. Save a [snapshot](../guides/prepare.md#review-your-edits) after import, before any edits, then another at the agreed finish. Record their order and which project was open. Keep any intermediate snapshots separate.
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

The study reads worksheets, saved retained JSON, bundle manifests and bundle reports. It never opens audio, projects or listening keys. The earlier `meek retained` commands check the media and plan. The study checks report hashes, run IDs, project variants, ride positions and planned stage order. It rejects a reused run or identical pair of source hashes across eligible recordings. The reports cannot prove snapshot order, link a worksheet to its bundle or recognize every re-export. Keep the raw reports private because run IDs can contain names.

## Read the counts

- Compare `submitted`, `eligible` and `excluded` with the timing summary. Only eligible pairs enter `coverage`. A stopped import takes precedence over a missing reading, then an unavailable project variant. These three gaps and `compared` sum to `eligible`. Even a missing reading needs its original bundle for the source and run checks.
- For each row of `controls`, `planned` counts suggestions across compared recordings. Each fader counts once per recording. Each ride counts once per interval. Each native stage counts only in variants that planned it. A confirmed stage counts as kept. An unplanned effect contributes nothing.
- A known departure at import counts as `baseline_mismatch`, regardless of the finish. An unreadable start or a matched start with an unreadable finish counts as `unknown`. Otherwise the final outcome is `kept`, `adjusted`, `removed` or `bypassed`. These six counts sum to `planned`. An unavailable stage can have several causes. Do not infer a removal.
- Use `recordings_changed` out of `recordings_planned` for recurrence. Only an adjustment, removal or bypass from a confirmed start counts. Ten altered rides on one song contribute one recording. `repeated_changes` lists categories with at least two changed recordings in descending count, including ties. Report unknowns and baseline mismatches alongside this count. A higher count can reflect more opportunities.
- Each `context` row totals `coverage.compared`. Check for changes to media, envelopes and effects, including changes outside the planned rides. These checks overlap the controls. Never add them together. Check the individual fader difference before treating two altered faders as a balance correction.

## Decide what to investigate

Compare recurring settings with the [manual baseline](prepare-baseline.md), kept assisted repairs, whole-run reversals and median paired active time. An endpoint comparison cannot count edits undone between snapshots. Keep measured clocks separate from estimates. Treat a 10% shift as directional and report the sample size, variation and possible manual-first practice effect.

Review [blind choices and damage](prepare-baseline.md#count-listening-outcomes), especially protected passages. A change to a setting alone establishes neither preference nor a regression. If repeated repairs and listening evidence agree, choose one change to test on fresh material. If evidence is sparse, mixed or missing, stop and state what remains unknown.

Run `node --test scripts/retained-study.test.cjs` to check the counting rules with generated records. These tests supply no measured editing time, actual host observations or listening verdict.
