# Verse-to-chorus changes in finished stereo mixes

Use this read-only command with [labelled reference measurements](references.md#compare-independent-songs). Supply the private song key of the candidate to leave its entire recording out, ignoring capitalization.

```sh
node scripts/release-contrast.cjs --library ./private --song trial
```

The command uses Node 22 or later and reads the validated single-signal store through `reference.cjs list`. It needs no audio files. The JSON report contains aggregate measurements and counts. A damaged library or invalid command returns a generic error without printing the private listing.

## Which recordings qualify?

Use known finished stereo releases labelled `--type master --role mix`. Keep a single song key across versions and use comparable passages of the same edition. Confirm the verse and chorus from the arrangement. Leave uncertain passages labelled `other`. Loudness ranks alone cannot establish section identity.

- `excluded_records` counts unlabelled rows, candidate rows, other sources or roles and other sections. Only verse and chorus enter the comparison.
- `excluded_songs` counts recordings excluded after filtering. Both sections must be present. Every selected passage must have side energy above the −120 dB measurement floor. This conservative check also excludes a stereo release with a fully centered passage. The library cannot verify channel count or provenance.
- One measurement in a section can stand alone. For multiple readings, give every excerpt a `--passage` key. Reuse a key within a section only for the same excerpt and duration. Missing keys among repeats or inconsistent frame counts for a key exclude the entire recording. `repeated_readings` counts extra readings grouped into passages among included recordings.
- `excluded_songs.ambiguous_passage` counts recordings withheld because two distinct passages share both start and end frames at 48 kHz and all four measured values. This applies across sections and across different keys within a section. Each affected recording counts once and contributes nothing to the statistics. Different crops can share a local clock and produce identical readings, so reuse remains uncertain. A changed time origin can also hide reuse.

Adjacent passages can share a key across sections and measure alike. Identical repeats under the same key within a section still have one vote.

## Reading the results

`count` is the number of matched recordings shared by all four metrics. The command takes the median per passage and then the median across passages in each section. It subtracts verse from chorus within each recording. Each recording contributes one change.

| Metric | What a positive change means |
| --- | --- |
| `low_mid_db` | More 250–500 Hz energy relative to the full mix |
| `high_db` | More 5–10 kHz energy relative to the full mix |
| `dynamics_db` | A larger spread between the 90th and 10th percentiles of active 100 ms block levels |
| `side_db` | More side energy relative to the stereo mix |

`median_change_db` summarizes the changes. `range_db` gives the middle half for four or more recordings and the observed limits for two or three. `holdout_range_db` bounds the medians obtained by omitting one recording at a time. Both ranges are null with fewer than two recordings. No matches leave the median null.

A metric falls back if there are fewer than four matches, passage identity caused an exclusion or the omission medians have opposite signs before display rounding. A tie alone does not reverse direction. Display values round to 0.001 dB, with half steps rounded away from zero. Tiny opposing values can both display as zero. Check the reported reason before interpreting a range. Even a stable descriptive result depends on which recordings qualified. Artist independence, section labels and release history remain unverified. Arrangement and mastering can affect every measurement. These changes cannot establish vocal levels or processor settings.

## Generated check

Run `node --test --test-concurrency=1 scripts/release-contrast.test.cjs` with FFmpeg and ffprobe available. The stereo fixture has six verses and six choruses from eight generated recordings. Subtracting the two section medians suggests a 3 dB rise in side energy. Each of the four matched recordings falls by 1 dB. The test checks that the command returns −1 dB and leaves the store unchanged.
