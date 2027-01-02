# Compare private passages

These scripts are for research. To diagnose a mix, use [`meek diagnose`](diagnose.md).

Use Node 22 or later with FFmpeg and ffprobe. Start from a recording you have locally. Select a comparable passage of 1 to 300 seconds in each file. Times are seconds from the start. Match arrangement and vocal activity as well as the section label. Exclude long fades and unrelated intros.

```sh
node scripts/reference.cjs --library ./private add --file ./source.flac --id take01 --type master --section chorus --start 60 --end 80
node scripts/reference.cjs --library ./private list
node scripts/reference.cjs --library ./private inspect --id take01
node scripts/reference.cjs --library ./private compare --file ./trial/mix.wav --type master --section chorus --start 45 --end 65
node scripts/reference.cjs --library ./private remove --id take01
```

Use a private library outside version control. Choose **master** for a finished release, **personal** for a working mix and **estimate** for a separated source. Compare estimated vocals only with the same signal role. For unlabelled passages use a separate library per role. The supported labels are verse, chorus, bridge and other. Use `other` when the section is unknown. Two unlabelled passages might represent a quiet intro and a dense hook. In song and stem comparisons, their statistics remain visible, but they cannot qualify as a comparable section. If all other checks pass, the reason for fallback is `unverified_section`. Local list and inspect show the IDs. Removal deletes the selected measurement and leaves the audio alone. The tool stores measurements and selection details in a versioned subdirectory. It does not retain audio or source filenames. Direct local paths are required. Links and parent traversal are refused.

The comparison omits IDs and paths. It reports each source category separately, filtered by section, with the number of examples, median and candidate minus median. An empty group provides no evidence. A single example describes that particular passage. No automatic mix adjustments are made. `meek diagnose` never reads this library.

## Compare independent songs

Pass both `--song` and `--role` when adding and comparing. Use the same private song key for all versions, passages and separation runs from the same recording. Give each measurement its own `--id`. Label the audio as `mix` (complete mix), `backing`, `wet` (processed vocal with returns), `direct` (vocal without returns) or `return` (effects only). Keep the source category independent of the signal role. For example, a vocal separated from a finished mix uses `--type estimate --role wet`.

```sh
node scripts/reference.cjs --library ./private add --id ex01 --song song01 --passage hook1 --type master --role mix --file ./source.flac --section chorus --start 60 --end 80
node scripts/reference.cjs --library ./private compare --song candidate --role mix --file ./trial/mix.wav --section chorus --start 45 --end 65
```

When adding several readings from a song, use `--passage` on each one. Reuse `hook1` for a second print of that same excerpt and use `hook2` for a different chorus. Keys are case-insensitive within each song, source type, role and section. Matching timestamps alone cannot identify an excerpt. Two different cropped files can both start at zero.

Meek takes the median within each passage, then the median across passages for each song. The group's `passage_weighted_songs` counts songs with complete keys and consistent durations for each key. A missing key or mismatched duration keeps that song's original median over all readings. If the repeated readings differ in low mids, highs or dynamics, the song counts toward `incomplete_passage_songs`. An otherwise descriptive comparison then falls back with `incomplete_passage_identity`. Check the keys and durations before interpreting the result. Identical readings give the same median under any grouping.

Song comparisons exclude the candidate song, different roles, different sections and unlabelled records. Supply `--type` on compare to restrict the source group. IDs, song keys and passage keys stay out of comparison output. Omit `--passage` on compare. Labelled additions use version 2 without a passage key and version 7 with one. Older readers may reject a library containing version 7. Unlabelled comparisons still use version 1 records only. To label an old measurement, add a replacement under a new ID, inspect it and remove the old record.

Each song contributes one median per source group. Two or three independent songs show observed limits. Four or more show the middle half. A single song has no range. These are display conventions. The CLI falls back when fewer than four masters qualify, source groups disagree on direction, estimates straddle the candidate or leaving one song out reverses direction. Source directions are compared before rounding for display. A very small disagreement can therefore trigger fallback even if a displayed difference is zero. This says nothing about whether anyone can hear that difference. No comparison changes what `meek diagnose` reports.

## Check timing before comparing editions

If you have a finished mix and a separate instrumental, first check whether the same backing events line up. Pick exactly 15 seconds with a clear backing. Use two stereo WAV or FLAC files at the same native rate of 44.1 or 48 kHz. The command reads the same time range in each file. It writes no library entry and makes no edits.

```sh
node scripts/reference.cjs timing --file ./mix.flac --backing ./instrumental.flac --start 40 --end 55
```

| Status | What to check |
| --- | --- |
| `consistent` | No offset detected in the passage. Check the attacks by ear in a second passage. |
| `offset` | Read `lag_frames` and `lag_ms`. A positive lag means a backing event occurs **later in the mix**. Check another passage before adjusting timing. |
| `review` | Both lag fields are null. Read `reasons` and inspect any marked intervals. This is a completed check with `ok: true`. Invalid input returns `ok: false`. |

The check searches up to one second in either direction. Three half-second windows in different parts of the backing must agree in both channels. Repetition, weak matches, full-scale samples, identical audio or changes in gain can make timing inconclusive. A second pass looks for short disruptions in the overlapping audio. It can miss brief edits.

Frame numbers start at zero at the beginning of the selected **backing** passage. Divide by `sample_rate` and add `--start` for file time. Each interval includes `start_frame` and excludes `end_frame`. For `possible_shift`, `change_frames` is the signed change relative to the provisional lag within this passage. Do not apply it to the whole track. Inspect `channel_conflict` for disagreement between channels and `weak_support` for unreliable matches.

If passages disagree, leave the pair out of timing-sensitive comparisons. Even repeated agreement cannot establish the edition, isolate a vocal or validate a mix target.

## Compare one release window with its backing

Use `edition` when you can privately confirm that the instrumental corresponds to the release. The section can be unknown. The command needs two separate stereo WAV or FLAC files at the same native rate of 44.1 or 48 kHz. It takes no library, labels or keys, writes no files and omits paths from the report.

```sh
node scripts/reference.cjs edition --confirm-edition --file ./mix.flac --backing ./instrumental.flac --start 40 --end 55
```

The requested 15 seconds stay fixed on the **mix** clock. Both files must cover the original interval. After the native timing check above, the backing starts at the mix start minus `lag_frames / sample_rate` seconds. A positive lag of 12,000 frames at 48 kHz means events occur 0.25 seconds later in the mix. The example would then use 39.75–54.75 seconds of backing. A negative lag moves the backing window later.

The command measures the native samples that passed the recheck. A separate time-based `compare` can differ slightly after resampling. In a 44.1 kHz FLAC control, the spread differed by 0.001 dB and the edition result matched an independent crop by frame number.

- `measured` requires a second timing check with zero residual lag over the full aligned interval. Read `metrics.mix`, `metrics.backing` and `metrics.mix_minus_backing` for low-mid and high band shares, stereo side share and active-block level spread in dB. Each share uses its own signal's energy. The differences describe one window and cannot isolate a vocal or establish processing settings.
- `withheld` returns null metrics if timing is uncertain, the shifted backing interval is unavailable or the recheck fails. The command never pads or shortens the interval. Invalid arguments, unsupported inputs and failed initial reads return `ok: false`.

Timing checks can favor passages where the backing is easier to hear. Even at the correct offset, raising the vocal alone can change a pass to a withheld result. Keep counts of withheld windows and avoid using the accepted subset as a vocal gain target.

### Count coverage across releases

Before measuring, put one entry per song in a private local JSON file. Each start requests 15 seconds on the mix clock. Relative audio paths resolve from the manifest folder. Use a nonempty list of starts for each song, up to 64 windows total and 64 KiB of UTF-8 JSON.

```json
[
  {"file":"a/mix.wav","backing":"a/backing.wav","starts":[15,45,75]},
  {"file":"b/mix.flac","backing":"b/backing.flac","starts":[30,60]}
]
```

```sh
node scripts/edition-coverage.cjs --manifest ./private/windows.json --confirm-edition
```

Confirmation applies to every pair. The command runs `edition` sequentially, writes nothing and reports no paths, times or audio measurements. Match `songs` and their `outcomes` to the private list by position. Repeated starts count separately. Each song and the batch `total` report `coverage` as measured windows divided by all requested windows. The total weights each request equally.

- `measured` counts successful rechecks. The three withheld outcomes are `timing_review`, `aligned_audio_unavailable` and `aligned_timing_review`. A completed batch can have zero coverage.
- `failed` includes invalid starts, unreadable files and command failures. These stay in the counts. The remaining windows still run and the command exits nonzero with `ok: false`. A malformed or oversized manifest fails before measurement.

### Compare coverage for two prints

Use `--paired` to check whether two mixes pass on the **same starts**. Add `second_file` to every entry. Confirm privately that both prints use the listed backing and share the same timeline.

```json
[{"file":"a/first.wav","second_file":"a/second.wav","backing":"a/backing.wav","starts":[15,45,75]}]
```

```sh
node scripts/edition-coverage.cjs --manifest ./private/pairs.json --confirm-edition --paired
```

The command checks the entire list for three distinct local paths per entry before measuring. It runs each print independently against the same backing, up to 64 requested starts (128 checks). A missing or undecodable print still leaves the other check in the report.

For each song and `total`, `both`, `only_first`, `only_second` and `neither` count passes and sum to `requested`. Paired `coverage` is `both / requested`. A start with an error on either side also counts once in `failed`. Read `first_failed`, `second_failed` and each outcome's `first` and `second` statuses to distinguish errors from timing reviews.

`lag_disagreements` counts starts in `both` where the signed timing offsets differ. Each outcome's `lag_disagreement` is null unless both passed. Different offsets mean the checks used different backing intervals even though each recheck passed. Verify these cases privately before interpreting overlap. No audio measurements are pooled.

## Check aligned stems

The optional `stems` command reads one passage locally without saving a library entry. To store or compare paired measurements, see [Compare aligned stems across songs](#compare-aligned-stems-across-songs). Use synchronized stereo 48 kHz PCM WAV or FLAC prints on the same gain scale. Select 1 to 30 seconds with both voice and backing active. Use `personal` for your own prints. Use `estimate` whenever separation was involved, even when the parts recombine perfectly.

```sh
node scripts/reference.cjs stems --type personal --section verse --start 20 --end 35 --file ./trial/mix.wav --vocal ./trial/vocal.wav --backing ./trial/backing.wav
```

Add `--direct ./direct.wav --returns ./returns.wav` together for a separate estimate of the effects level. Direct is the post-insert and post-fader vocal with no returns. Returns is the summed wet path. A stereo master by itself supplies neither measurement.

- The mix must equal the processed vocal plus backing. If supplied, direct plus returns must equal the processed vocal. The maximum sample error is 0.000001. Clipping, effectively proportional stems, strong cancellation or insufficient overlap with the backing suppress results.
- `prominence_db` describes the vocal-to-backing RMS ratio in 100 ms blocks. `depth_db` describes the return-to-direct RMS ratio in independently gated blocks. Sparse or absent returns give no depth value. Check `depth_status` for insufficient overlap or missing components. The 10th percentile, median and 90th percentile use only blocks where both members of the corresponding pair qualify.
- Each pair needs five simultaneous blocks and at least half of its active blocks in common. The activity gate uses the higher of −60 dBFS and 30 dB below that stem’s strongest block. These engineering limits reject weak comparisons. They cannot confirm separation quality, perceived clarity, distance or a particular processor setting.

### Check which blocks contribute to depth

With both components supplied, `stems` reports three counts in `metrics`. Their sum is `depth_active_blocks`, the number of complete 100 ms blocks where either component reaches its own activity gate.

| Field | Components reaching their gates |
| --- | --- |
| `depth_blocks` | Both direct and returns. Only these blocks contribute to the depth ratio. |
| `direct_only_blocks` | Direct alone |
| `returns_only_blocks` | Returns alone |

The split remains available with `insufficient_overlap`. Without the components, the two new counts are null. Saved records from older versions omit them. An unknown split cannot be recovered from the totals. Use `inspect --pairs` to check an individual saved passage.

In a generated two-second control, ten shared blocks gave the same −12.04 dB median whether the remaining ten contained a fading direct signal or a fading return. The counts distinguish these cases. They cannot establish the order of the blocks, how much energy was excluded, decay duration or audibility. A return can reach its gate before the direct signal does.

### When the estimated vocal contains backing

Use `--type estimate` for separated audio or a signal obtained by subtracting an instrumental. Any signal subtracted from the mix and its remainder will sum correctly. That alone says little about the voice.

After verifying the sum and overlap, Meek tests how much of the estimated vocal can be predicted from the backing in each paired 100 ms block. It tests both channels, their immediate neighbors in time and simple nonlinear changes in level. It fits on alternating 10 ms chunks and tests on the remaining chunks, then swaps them. It also checks short delayed copies within 20 ms using the middle 20 ms to find the delay and the rest of the block to test it.

Meek repeats the balance check without blocks where at least half the vocal power is predictable or the remaining power is below twice the original vocal activity threshold. The original minimum block count still applies. If too few blocks remain or the median changes by more than 1 dB, Meek withholds the measurement. Otherwise it keeps the original values. The `stems` command reports the check in `metrics.estimate_check`.

When the current estimate passes, `add-stems` and `compare-stems` return `candidate_estimate_check`. The vocal balance median uses all `paired_blocks`. The stability check sets aside `shared_blocks` and quiet `marginal_blocks` near the activity threshold. Compare `retained_blocks` with the minimum `required_blocks` to see how much support remains. These counts describe the current input only. The library stores the original paired count without the check breakdown. An estimate comparison still falls back even when the current estimate passes.

These are conservative stability checks. Shared notes can cause a warning. Other instruments, longer delays and mastering differences may go undetected. No result certifies a separation, identifies its source or changes a fader.

### Check the balance in mono

In the output of `stems`, read `metrics.mono.prominence.change_db` for the change in vocal level relative to the backing. A median of +2 dB means the vocal gained 2 dB relative to the backing in a typical block when both channels were averaged. For `metrics.mono.depth.change_db`, a negative change means the returns lost ground relative to the direct voice. Without a usable stereo depth measurement, `mono.depth` is null.

Meek averages left and right on the original paired blocks, finds the change in each ratio and then reports percentiles. If a component loses more than 60 dB in a block or the folded sum carries less than a quarter of the combined component power, the affected change stays null. Check `cancellation.role` and `offset_ms` for the first such block relative to the passage start. The stereo measurements remain available.

Compare the words and phrase endings in stereo and mono, then mute both sends and repeat. A change can come from the backing alone. The check describes energy, cannot establish audibility and leaves the library and project unchanged.

### Why a passage returned no measurement

For valid audio with insufficient evidence, `status` is `fallback`, `metrics` is null and `reason` suggests a next step. The first failed check appears in `diagnostic.code`. The report names only a signal role or component pair. A missing or unreadable file still fails the command.

| Code | What to check |
| --- | --- |
| `insufficient_overlap` | Compare `paired_blocks` with `required_blocks`. Pick a passage where both parts play together. |
| `sum_mismatch` | Check timing, relative gain and processing after summing. The affected pair is vocal plus backing or direct vocal plus returns. |
| `cancellation` | Check polarity and routing. The signal lost too much power in at least one block. |
| `shared_content` | Listen to the estimated vocal near `first_review_ms` from the selection start. Check for backing in pauses and try another passage. |
| `gate_sensitive` | The estimate depends on quiet blocks. Check the soft words at `first_review_ms` and choose a passage with sustained overlap. |
| `proportional` | Verify that the two parts are independent exports. Scaled copies can sum correctly. |
| `clipping` or `non_finite` | Check the named signal for full-scale peaks or invalid samples. Preserve relative gain when reprinting. |

For example, if either signal is active in 11 blocks of 100 ms, both must be active in at least six. With only eight active blocks, the five-block minimum still applies. An incomplete last block is checked for signal problems but excluded from these counts. If vocal and backing pass and the returns are too sparse, the report keeps prominence and explains the missing depth in `metrics.depth_status`.

### Compare aligned stems across songs

Use the [finished stereo comparison](release-contrast.md) to measure changes within releases using matched verse and chorus labels.

[Compare verse and chorus within the same recordings](pair-sections.md) before interpreting differences between sections.

Use `add-stems` to keep a passage's measured medians and activity counts in a local `.aa-pairs` store. Use `compare-stems` to measure another passage against those records without saving it. Both commands apply the checks above. A rejected selection returns a fallback without adding a record. Missing depth leaves a valid prominence measurement usable.

```sh
node scripts/reference.cjs add-stems --library ./private --id old01 --song songA --passage hook1 --type personal --section chorus --start 40 --end 55 --file ./old/mix.wav --vocal ./old/vocal.wav --backing ./old/backing.wav --direct ./old/direct.wav --returns ./old/returns.wav
node scripts/reference.cjs compare-stems --library ./private --song songB --type personal --section chorus --start 60 --end 75 --file ./trial/mix.wav --vocal ./trial/vocal.wav --backing ./trial/backing.wav
```

This example compares prominence. To check return level as well, supply both `--direct` and `--returns` on the comparison. Add `--source personal` to compare only against working mixes. Use `--type master` only for genuine aligned components of a finished mix. Always use `--type estimate` for separated audio, even if the parts sum perfectly. Estimates compare only against estimates and always remain uncertain.

- Keep the same private song key across all passages, versions and separation runs of one recording. The comparison excludes that key without regard to capitalization. Different aliases can cause double counting.
- Compare similar sections. Meek uses the supplied section label. It cannot infer whether the passages have comparable arrangements. A song contributes one median to its own group for each available metric. Missing depth cannot turn into 0 dB.
- For `prominence` and `depth` separately, read `delta_db` as the candidate minus the median of the reference songs. A positive prominence difference means a higher vocal-to-backing ratio. A positive depth difference means more return energy relative to the direct vocal. Neither value specifies a fader move.
- `range_db` describes the reference levels. One song has no range. Two or three show the observed limits. Four or more show the middle half. A stable group of at least four finished mixes supports a descriptive comparison only. Personal baselines and estimates alone never set production targets.

#### Check whether one recording changes the direction

For each source group, `holdout_delta_range_db` gives the smallest and largest candidate-minus-median differences after leaving out each reference recording in turn. Each omission removes all its passages. `holdout_reversal` is true when the full comparison and omissions together include both positive and negative differences within that group. A tie alone is neutral. Both fields are null for one recording. If the metric is unavailable or no references qualify, there are no groups.

Direction checks run before rounding to 0.001 dB. Even `[0, 0]` can hide a reversal. Read the flag and avoid assigning a direction to a displayed zero. A false flag says nothing about the size or audibility of a difference.

An omission reversal triggers a fallback. The `limitations` list names the affected metric and source group when `holdout_reversal` is true. A group can also be `unstable` because estimates of one recording straddle the candidate or an omission exposes a conflict with another source. Check `splits` for estimate disagreements and `reason` for the overall decision.

#### Check recording labels in stem comparisons

In `compare-stems`, each source group under `prominence` or `depth` can include two recording label warnings. Both check eligible readings in the same section for exact agreement on start and end seconds, both unrounded medians, depth availability and the activity and overlap counts shared by both records. Passage keys can differ. A reading without depth can contribute only to the prominence warning.

- `reuse_warning` requires all readings to match, including any measured direct-only and returns-only counts.
- `legacy_reuse_warning` flags a match between a reading with a measured split and an older one without it. The older split remains unknown. Two measured splits that disagree cannot trigger this warning on their own. Unchecked estimates remain excluded.

Both warnings report anonymous counts.

- `peer_matches` counts song keys matching another key in that group.
- `candidate_matches` counts song keys matching the current candidate or a saved reading of the excluded candidate in that source group.

Each key counts once per category across the two warnings. An exact match takes precedence in that category. Peer and candidate counts can overlap. The warnings leave votes, holdouts and status unchanged. In a generated test, remeasuring one of three recordings under a new label after migration gave four apparent songs and changed the status from `fallback` to `descriptive`.

Check the recording labels privately. Independent stems can yield identical summaries, and different windows or readings can hide reuse. The report includes no matching keys or times.

#### Comparing a verse with a chorus

Two `compare-stems` reports can each be descriptive even when different recordings qualify. In a synthetic test, all six songs had 1 dB less vocal relative to the backing and 0.5 dB less return relative to the direct vocal in the chorus. Removing the two highest verses and two lowest choruses left four songs per section. Subtracting the verse median from the chorus median then suggested **increases of 3 dB and 1.5 dB**. Only two songs had both sections.

For a manual check, use `list --pairs` to review the local records. Confirm the verse and chorus labels by listening or checking arrangement markers. Keep source categories separate and leave out the candidate song. For each metric, keep only recordings with usable measurements in both sections. Within each recording, take the median per passage, then the median of those passages per section. Subtract verse from chorus **within that recording**. Report the median of those differences and the number of matched songs. Use [pair-sections](pair-sections.md) to calculate this change across matched recordings. The `compare-stems` command still compares one section at a time.

#### Manage paired measurements

List, inspect or remove the saved measurement with `--pairs`. Local management output includes private keys. Comparisons omit IDs and filenames. Without this flag management continues to use the original single-signal library. Neither store changes what `meek diagnose` reports.

```sh
node scripts/reference.cjs --library ./private list --pairs
node scripts/reference.cjs --library ./private inspect --pairs --id old01
node scripts/reference.cjs --library ./private remove --pairs --id old01
```

### Give each passage equal weight

When adding multiple excerpts or versions of one song, give each excerpt a private `--passage` key. Reuse that key for the same excerpt in alternate prints or extraction runs. Use a different `--id` for each record. Keys are case-insensitive within the same source type, song and section. Cropped files can all start at zero. Check the edition and alignment yourself.

For example, suppose a chorus has two passages measured at −9 and +3 dB. Three prints of the quieter one and one print of the louder one give a raw median of −9 dB. With consistent keys the two passages get one vote each and the recording contributes −3 dB.

Meek takes the median per passage and then the median of those passages for the song. It checks prominence and return level separately. Read `passage_weighted_songs` alongside the group’s `count`. A missing key or inconsistent frame count for the same key leaves the original median over all runs for that song and metric. For known stems, `incomplete_passage_songs` counts such songs whose repeated readings differ. If any could bias an otherwise descriptive result, the status becomes `fallback` with reason `incomplete_passage_identity`. Check the labels before interpreting the direction.

For paired measurements, only `add-stems` accepts `--passage`. New records use version 8 for known components and version 9 for checked estimates, with or without a passage key. Existing known records (versions 3 and 5) and checked estimates (version 6) remain eligible and unchanged. Older readers can reject the entire library after a newer record is added. Use a separate library if you still need an older reader. Comparisons omit private keys.

Version 3 and 4 estimates can still be listed, inspected or removed. They lack the new stability check, so comparisons exclude them and count otherwise eligible entries in `excluded.unchecked_estimates` for each metric. Rerun `add-stems` on the original components with a fresh ID to include a checked estimate. Stored medians alone cannot support the check.

### Compare repeated vocal extractions

```sh
node scripts/reference.cjs add-stems --library ./private --id run01 --song songA --passage hook1 --type estimate --section chorus --start 0 --end 15 --file ./hook/mix.wav --vocal ./hook/vocal.wav --backing ./hook/backing.wav
```

An estimate group’s `splits` counts songs with measurements on both sides of the candidate before rounding or taking medians. A tie alone does not count. These disagreements always trigger fallback.

| Count | Interpretation |
| --- | --- |
| `same_passage` | Estimates for at least one excerpt disagree on direction. This takes priority if the song also varies across excerpts. |
| `different_passages_only` | The disagreement occurs only across separate excerpts. Compare similar arrangements before attributing it to the extraction. |
| `unresolved` | The passage keys are incomplete or durations conflict. Meek cannot locate the disagreement. |

Agreement between extractions cannot establish that either one is correct.

## Interpreting band measurements

The 250–500 Hz and 5–10 kHz measurements compare filtered RMS to full-band RMS, in dB. These filters have gradual slopes. Side level compares half the stereo difference to the full signal. A mono input has no side energy. The floor is −120 dB. Band and side ratios use the whole passage. Constant gain cancels from these ratios apart from rounding.

For single-signal measurements, dynamics is the ratio in dB of the 90th to the 10th percentile of active, non-overlapping 100 ms block powers. The cutoff is 60 dB below the strongest block. A block must exceed that cutoff by more than one part per million of the cutoff power (about 0.0000043 dB). This keeps exact ties and small float32 rounding differences after a gain change inactive. A block 59.99 dB down qualifies and one 60.01 dB down does not.

At least two blocks must qualify and the whole passage must exceed −120 dBFS RMS. Very quiet exports can still fail that absolute check. The tolerance cannot account for larger changes from quantization or processing. Existing records retain their original measurements. For a comparison sensitive to this boundary, measure both passages again under fresh IDs in a separate library. Paired stem checks use their own activity rules.

In a [generated control with fixed stems](mastering-controls.md), gentle compression of the sum reversed both band differences and the level spread. The timing checks still passed.

A positive high-band difference could come from percussion. Check the instrumental over the same interval. Neither a passage's 5–10 kHz share nor the level-matched 99th percentile against the instrumental in `meek check` can show whether a particular consonant was reduced. To check one event, compare aligned direct-vocal prints over that span with the processor enabled and bypassed.

Stereo width alone cannot establish reverb depth. Editing, arrangement, mastering and uncertain release versions can all change the results. Check any suggested change at matched listening levels.
