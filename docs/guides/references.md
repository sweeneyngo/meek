# Compare private passages

Use Node 22 or later with FFmpeg and ffprobe. Start from a recording you have locally. Select a comparable passage of 1 to 300 seconds in each file. Times are seconds from the start. Match arrangement and vocal activity as well as the section label. Exclude long fades and unrelated intros.

```sh
node scripts/reference.cjs --library ./private add --file ./source.flac --id take01 --type master --section chorus --start 60 --end 80
node scripts/reference.cjs --library ./private list
node scripts/reference.cjs --library ./private inspect --id take01
node scripts/reference.cjs --library ./private compare --file ./trial/mix.wav --type master --section chorus --start 45 --end 65
node scripts/reference.cjs --library ./private remove --id take01
```

Use a private library outside version control. Choose **master** for a finished release, **personal** for a working mix and **estimate** for a separated source. Compare estimated vocals only with the same signal role. For unlabelled passages use a separate library per role. The supported labels are verse, chorus, bridge and other. Local list and inspect show the IDs. Removal deletes the selected measurement and leaves the audio alone. The tool stores measurements and selection details in a versioned subdirectory. It does not retain audio or source filenames. Direct local paths are required. Links and parent traversal are refused.

The comparison omits IDs and paths. It reports each source category separately, filtered by section, with the number of examples, median and candidate minus median. An empty group provides no evidence. A single example describes that particular passage. No automatic mix adjustments are made. The two-file preparation workflow never reads this library.

## Compare independent songs

Pass both `--song` and `--role` when adding and comparing. Use the same private song key for all versions, passages and separation runs from the same recording. The passage ID is unique. Label the audio as `mix` (complete mix), `backing`, `wet` (processed vocal with returns), `direct` (vocal without returns) or `return` (effects only). Keep the source category independent of the signal role. For example, a vocal separated from a finished mix uses `--type estimate --role wet`.

```sh
node scripts/reference.cjs --library ./private add --id ex01 --song song01 --type master --role mix --file ./source.flac --section chorus --start 60 --end 80
node scripts/reference.cjs --library ./private compare --song candidate --role mix --file ./trial/mix.wav --section chorus --start 45 --end 65
```

Version 2 comparisons exclude the candidate song, different roles, different sections and unlabelled records. IDs and song keys stay out of comparison output. Supply `--type` on compare to restrict the source group. Commands without either new flag still work with version 1 records only. To include an older selection, add it again under a new ID with explicit labels. No automatic migration guesses the role.

Each song contributes one median per source group. Two or three independent songs show observed limits. Four or more show the middle half. A single song has no range. These are display conventions. The CLI falls back when fewer than four masters qualify, source groups disagree on direction, estimates straddle the candidate or leaving one song out reverses direction. All comparisons leave the two-file plan unchanged.

## Check aligned stems

The optional `stems` command reads a single passage locally, without saving a library entry. Use synchronized stereo 48 kHz PCM WAV or FLAC prints on the same gain scale. Select 1 to 30 seconds with both voice and backing active. Use `personal` for your own prints. Use `estimate` whenever separation was involved, even when the parts recombine perfectly.

```sh
node scripts/reference.cjs stems --type personal --section verse --start 20 --end 35 --file ./trial/mix.wav --vocal ./trial/vocal.wav --backing ./trial/backing.wav
```

Add `--direct ./direct.wav --returns ./returns.wav` together for a separate estimate of the effects level. Direct is the post-insert and post-fader vocal with no returns. Returns is the summed wet path. A stereo master by itself supplies neither measurement.

- The mix must equal the processed vocal plus backing. If supplied, direct plus returns must equal the processed vocal. The maximum sample error is 0.000001. Clipping, effectively proportional stems, strong cancellation or insufficient overlap with the backing suppress results.
- `prominence_db` describes the vocal-to-backing RMS ratio in 100 ms blocks. `depth_db` describes the return-to-direct RMS ratio in independently gated blocks. Sparse or absent returns give no depth value. Check `depth_status` for insufficient overlap or missing components. The 10th percentile, median and 90th percentile describe only active blocks.
- Each pair needs five simultaneous blocks and at least half of its active blocks in common. The activity gate uses the higher of −60 dBFS and 30 dB below that stem’s strongest block. These engineering limits reject weak comparisons. They cannot confirm separation quality, perceived clarity, distance or a particular processor setting.

### Why a passage returned no measurement

For valid audio with insufficient evidence, `status` is `fallback`, `metrics` is null and `reason` suggests a next step. The first failed check appears in `diagnostic.code`. The report names only a signal role or component pair. A missing or unreadable file still fails the command.

| Code | What to check |
| --- | --- |
| `insufficient_overlap` | Compare `paired_blocks` with `required_blocks`. Pick a passage where both parts play together. |
| `sum_mismatch` | Check timing, relative gain and processing after summing. The affected pair is vocal plus backing or direct vocal plus returns. |
| `cancellation` | Check polarity and routing. The signal lost too much power in at least one block. |
| `proportional` | Verify that the two parts are independent exports. Scaled copies can sum correctly. |
| `clipping` or `non_finite` | Check the named signal for full-scale peaks or invalid samples. Preserve relative gain when reprinting. |

For example, if either signal is active in 11 blocks of 100 ms, both must be active in at least six. With only eight active blocks, the five-block minimum still applies. An incomplete last block is checked for signal problems but excluded from these counts. If vocal and backing pass and the returns are too sparse, the report keeps prominence and explains the missing depth in `metrics.depth_status`.

## Interpreting band measurements

The 250–500 Hz and 5–10 kHz measurements compare filtered RMS to full-band RMS, in dB. These filters have gradual slopes. Side level compares half the stereo difference to the full signal. A mono input has no side energy. The floor is −120 dB. Dynamics uses the 90th minus the 10th percentile of non-overlapping 100 ms block levels within 60 dB of the strongest block. Constant gain cancels from these measurements. The generated tests check a 6.02 dB change to within 0.1 dB.

A positive high-band difference could come from percussion. Check the instrumental alone at the same times before changing the vocal. Stereo width alone cannot establish reverb depth. Editing, arrangement, mastering and uncertain release versions can all change the results. Check any suggested change at [matched listening levels](../qa/prepare-ab.md).
