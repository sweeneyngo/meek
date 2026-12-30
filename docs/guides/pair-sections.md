# Compare chorus and verse within recordings

Use this read-only check to ask how much the vocal-to-backing or return-to-direct ratio usually changes from verse to chorus in a set of recordings. It reads the [paired measurements](references.md#compare-aligned-stems-across-songs) saved by `add-stems`. It needs no new audio or host session.

```sh
node scripts/pair-sections.cjs --library ./private --song trial --source master
```

Replace `trial` with the candidate recording key. The check leaves that whole recording out, ignoring capitalization. Choose one source per run. Use `master` for genuine aligned finished components, `personal` for working mixes or `estimate` for separated material. Keep generated controls in a separate library. The report omits private keys and paths.

## Read the result

For each metric, read `count` before `median_change_db`. The count covers recordings with usable measurements in both sections. A change of −1 dB in `prominence` means the median recording change was a 1 dB decrease in vocal level relative to backing. A positive `depth` change means higher return energy relative to the direct vocal. Missing returns can leave depth with a different set of recordings.

Each recording contributes one difference. Within a recording and section, repeats of one passage contribute their median. The median of the passage values gives the section value. The command subtracts verse from chorus **within each recording** and takes the median of those changes.

- `excluded_records` counts candidate rows and older estimates without the current checks. Only verse and chorus rows from the requested source enter this check.
- Each metric’s `excluded` counts recordings. A missing section or unavailable ratio prevents matching. When readings differ, missing passage keys or inconsistent durations under one key exclude that recording from the metric and trigger `incomplete_passage_identity`. Reuse a key for alternate prints of the same excerpt. Give distinct excerpts different keys.
- `holdout_range_db` shows the smallest and largest median after leaving out each matched recording in turn. It is null for fewer than two recordings. Opposing signs before display rounding trigger `unstable_direction`. A tie alone does not count as a reversal.
- Only four or more matched masters with no fallback condition qualify as `descriptive`. For `fallback`, check `reason` and the exclusions. A missing median means no usable pairs.

Verify recording keys, edition and section labels locally. The comparison cannot check arrangement similarity, establish perceived depth or identify a preferred change. A stable result can still reflect which recordings have usable stems. No settings are applied.

### Check for repeated readings

Each metric can show [recording label warnings](references.md#check-recording-labels-in-stem-comparisons). A single verse-to-verse or chorus-to-chorus match in the selected source is enough. `reuse_warning` requires identical window boundaries and all paired readings. `legacy_reuse_warning` compares the shared readings when an older record lacks the measured activity split.

`peer_matches` counts voting labels matching another voter. `candidate_matches` counts voters matching a saved reading of the excluded candidate. Each label counts once per category across both sections, with exact matches taking precedence. Independent recordings can match. Check labels privately before interpreting the result.

Warnings leave votes and status unchanged. In a numerical control, assigning three extra labels to one pair shifted the median prominence change from −1.5 to +4 dB. Both results stayed `descriptive` and neither showed a sign reversal when omitting one label at a time.

## Why pairing matters

Generated stereo controls give different answers depending on the order of calculation.

| Control | Separate section medians, chorus minus verse | Median change within recordings |
| --- | ---: | ---: |
| Six recordings per section, four in common | +3 dB | −1 dB |
| Same five recordings, one large increase changes their ranking | +1 dB | −1 dB |
| One of four recordings supplies five different choruses | +2.5 dB | −2 dB |

These are vocal-to-backing changes. In the first control the return-to-direct change also reversed, from +1.5 dB to −0.5 dB. In a separate repeat-print control, two chorus passages differed from the verse by −5 and +3 dB. Counting the louder print three times gave +3 dB for that recording. Giving each passage one vote restored −1 dB.

Run the generated checks with `node --test --test-concurrency=1 scripts/pair-sections.test.cjs`. They verify the calculation. Transfer to approved recordings and matched listening remain open.
