# AA v1

Build locally with Rust 1.88 using `cargo build --locked -p meek`. Use `prepare` to inspect or create a session, `retained` to compare a snapshot and `verify-render` to check REAPER prints.

## Inspect a plan without writing files

```sh
meek prepare --inspect --vocal "dry vocal.wav" --inst backing.flac --space --bpm 140 --json
```

Choose either `--inspect` or `--out`. Inspection reads the two local files and uses the same analysis, faders, rides and optional effect decisions as export. It requires ffmpeg and ffprobe. It never starts REAPER or writes a project, media copy, profile or history. A successful JSON response has `status` set to `planned` with no run ID or usable importer. Leave out `--json` for a [short report](#read-the-report). Leave input files unchanged until the command exits.

For a reliable balance estimate, AA compares the median difference in K-weighted power between backing and vocal during shared activity. A difference of 1 dB or less leaves the relative level alone. Between 1 and 1.5 dB, the vocal fader moves by three times the excess over 1 dB. For example, a backing 1.25 dB above the vocal gives a 0.75 dB vocal lift. From 1.5 dB onward AA corrects the whole measured difference, up to 24 dB in either direction. A quiet dry export under a mastered instrumental often needs more than 6 dB. The vocal fader stops at +6 dB and the backing comes down to keep the same balance. Past 24 dB AA leaves both faders level and asks you to check the files. Both tracks can also move down together for headroom. This gradual transition avoids a sudden 1 dB adjustment near the threshold. AA then sets the vocal 1.5 dB lower, because the typical voice sits that far under the backing in 140 excerpts from finished records. Check the result across quiet and loud passages.

If **Balance sensitivity** appears in `plan.reasons`, compare the cited passage with another part of the song before changing the vocal fader. The warning leaves the mix unchanged.

The warning may include an **Optional vocal trial**. If several omissions tie for the largest change, the warning names the earliest one. Every tied omission must leave a measured gap within 1 dB of zero. AA suggests the move closest to halfway back toward the original balance that keeps the full recording and every tied estimate within 1 dB before rides and FX. If no single move fits, the warning stands alone. Use the signed `--trial-vocal-db` change from the planned fader in the [preview helper](#print-a-fresh-aa-session-offscreen). Compare at matched loudness and check rendered peaks. The suggestion is never applied automatically.

When the predicted finished mix would pass −1 dBFS, AA lowers both faders by the same amount. That covers sample peaks only, so still check the rendered peaks.

With at least 16 seconds on the shared timeline, AA recalculates the balance while omitting one 8-second block at a time, starting every 4 seconds. It keeps the original activity gate and phrases. Each estimate needs at least 8 seconds of remaining paired frames, a median difference within ±24 dB and a median absolute deviation no greater than 6 dB. AA applies the same ±24 dB limit and rounds to 0.01 dB. It reports the largest change in relative trim of at least 1 dB, choosing the earliest block on a tie.

## Read the report

`prepare` prints a short report. **Worth checking** names up to five places, most important first. **What AA did** lists the processing. **AA is unsure about** covers what it could not decide. Add `--details` for every setting, measurement and reason. The headings and notes quoted elsewhere in this guide come from that longer text.

AA predicts the finished mix from every effect it plans, then compares it with finished records. See [how close the prediction is](../qa/finished-mix.md). The `checks` list in the JSON report holds each warning with its reading and limit:

| Warning | When it appears |
|---|---|
| `hard_to_hear` | Over 30 seconds, less of the voice survives the backing than on 19 in 20 record excerpts. `try_db` is a section change AA suggests there but did not apply |
| `existing_room` | The voice already fades more slowly than on nine in ten records, or has a stereo tail |
| `quiet_voice`, `loud_voice`, `wide_swings`, `boomy`, `still_dull`, `too_bright` | The typical passage falls outside the middle 80% of records. Records you add move these ranges |
| `sharp_s` | The loudest hissy consonants, such as S, SH, CH and TS, stand out more than on 19 in 20 excerpts |
| `large_move` | AA moved a passage or accent by 6 dB or more |
| `big_boost` | The high shelf is within 1 dB of its 12 dB limit |
| `no_high_end` | The recording has nothing above 8 kHz to raise |
| `still_dry` | The voice fades faster than on nine in ten records and more room would pass the limit |
| `unmeasured` | Too little steady singing to compare with records |

**Finished mix against records** says which readings fall in range, how far to trust them and what AA never looks at. Without inserts, the prediction covers only faders and rides. A quiet report means nothing stood out against records. It does not mean the mix sounds good, and nobody has yet checked these limits by ear. They come from separated voices, which read slightly drier and duller than the originals.

## How AA corrects its own mix

With inserts on, AA measures the predicted mix, corrects it and measures it again. `finish` in report.json holds both readings.

1. **Room and echo.** If the voice fades faster than the middle of records, both sends rise together by the smallest half decibel that reaches it, up to 6 dB. They stop where the reverb reaches −14 LU against the voice, the amount [listeners preferred](../decisions/mixing-evidence.md#reverb). A voice still outside the range may go to −11 LU. AA gives half of the change back until it costs no more clarity than 1 dB of vocal level. `--fixed-space` turns this step off.
2. **Tone.** The EQ is chosen again for the voice that reaches it, after compression and room.
3. **Level.** When the finished voice reads more than 1 dB away from the plan, the EQ's global gain takes back the part beyond 1 dB, up to 3 dB. Two ways of reading level disagree by almost 1 dB on the same mixes, so a smaller gap proves nothing.

If a reading leaves the range of records because of this, AA keeps its first version and sets `kept` to false. Nothing else in the plan moves.

## Choose how much to apply

With no processing switch, AA applies everything it recommends. This matches `--space --responsive --tone`. `--light` keeps only the faders, phrase levels and gain rides. Use `--foundation` for the basic vocal effects. Each of `--responsive`, `--tone` and `--space` includes those effects when supported. For example, `--tone` can include low-mid EQ and leveling. To hear the shelf alone, bypass the final tone EQ in REAPER and switch it back on. AA may lower both faders together to leave room for peaks from the effects.

`--bpm` works with the default or with `--space`. Every export also includes **Open Meek.lua** for the balance alone. `start` in report.json names the fullest session available.

AA applies one kind of section change. When the vocal drops at least 6 dB for about 12 seconds or longer and the backing holds steady, AA raises that passage on the pre-FX volume envelope, with 600 ms fades. It leaves about 3 dB of the drop and never lifts more than 9 dB. All four block alignments must agree. If the drop is deliberate, bypass the envelope or lower its points.

AA also evens out loud and soft phrases on the vocal clip itself, as an engineer does by hand. Each phrase gives back 0.3 dB for every dB it is louder or softer than usual for the song, up to 4 dB. The level holds through the phrase and changes in the pause before the next one. Songs with less than 30 seconds of singing or fewer than eight phrases stay as they are. `plan.phrase_levels` lists each move. To keep the singer's own contrast, bypass the clip's volume envelope in REAPER.

AA also follows the backing through the song. Over four seconds, the voice usually stays within about 4 dB of its normal distance from the backing on finished records. Where it strays further, AA rides only the excess, by at most 6 dB, and changes gain at the quietest moment within a second. Most of these moves ease the voice down where the backing falls away. This needs at least 30 seconds of singing.

Level is not the only thing that hides words. A dense backing can cover a voice that sits at its usual distance. Where a 30-second passage reads less clear than nine in ten record excerpts, AA raises the voice there by the smallest half decibel that fixes it, from 1 to 3 dB. It stops before the voice gets louder than records allow, and leaves places alone where another volume move already applies. When most of the song reads this way, AA changes nothing and only warns. If the words are clear enough to you, bypass the envelope or lower its points.

Other suggested section changes are never applied for you.

## Teach AA with records you like

AA aims at a built-in set of finished records. Add your own and it aims closer to them. You need the finished song and its instrumental.

```sh
meek records add --mix song.flac --inst "song (instrumental).flac"
meek records list
meek records forget 2
```

AA subtracts the instrumental to find the voice, then measures it in 30-second passages. If you have the finished voice on its own, pass `--vocal` in place of `--mix`. Only names, dates, file fingerprints and measurements are kept, in `records.json` inside the meek folder. No audio is copied.

- **Learning starts at three records.** Each target moves toward the middle of yours. Four records weigh as much as the built-in set and more weigh more. In leave-one-out tests on 22 artists with at least four excerpts, an artist's other songs predicted the next one better than the built-in middle on every measure. The smallest errors came from counting the built-in set as zero to four records. AA uses four, the cautious end.
- **Records that disagree change nothing.** If yours vary more than the built-in ones on a measure, that target stays put.
- **There are limits.** No target leaves the range of eight in ten built-in records.
- **What moves.** Voice level, the loudness movement below which AA skips compression, clarity, brightness and dryness. The low-end limit stays fixed, because it depends on how high the singer is.

`prepare` then uses your records by default. The report lists every change under `records`. Add `--no-records` for the built-in targets.

Do not add your own mixes. AA would learn their problems too. Compare them instead.

### See where your mix differs

```sh
meek records compare --mix "my mix.wav" --inst "instrumental.wav"
```

This shows the same measures beside the range of eight in ten finished records, with one thing to try for each that falls outside. It also lists passages where the voice gets too quiet or too loud. A mix that covers only part of the song works. Add `--json` for every passage.

These are measurements of an estimated voice. On six known voices in mixes pushed 4 dB into a limiter, subtraction read clarity and brightness within 0.2 dB and level within 0.3 dB. EQ on the whole mix shifts the reading, and so does heavy limiting. An unusual sound can be on purpose.

## Make a session

1. Export the dry vocal and mastered backing from the same timeline start. Retain rests and tails. Use different files with one or two channels, PCM WAV or FLAC, 8–192 kHz, at most 900 seconds and 1.1 GB each. Install ffmpeg and ffprobe on PATH.
2. Run `meek prepare --vocal "dry vocal.wav" --inst backing.flac --out cover`. The parent must exist. Use a new name for each revision. A valid neutral result can still be opened. Failures return nonzero. Add `--json` for structured success or runtime error output. Clap handles argument errors separately.
3. In a blank, unmodified English REAPER project choose Actions → Show action list → Main → New action → Load ReaScript. Load and run the file named under **Open it** from the output folder, usually **Open Space.lua**. **Open Meek.lua** opens the balance alone. If import fails, discard the test tab and investigate the error before trying a new blank project. Use the saved project after that, such as **Space.rpp**. Move the complete closed folder together.
4. Review relative levels and each reported jump at a comfortable listening level. Revert individual envelope points or disable the vocal pre-FX volume envelope. Reset both faders to 0 dB for the original relative level. Check peaks before playback. The optional `--neutral` flag suppresses every gain change, including headroom protection.
5. [Review your edits](#review-your-edits) with **Snapshot.lua**. For a before-and-after check, take a snapshot just after import as well as after editing. REAPER stores the run and role in each track's extended data so renaming and reordering are safe. In newly generated Foundation and Space projects, Snapshot.lua checks the planned slots, their enabled and offline states, and the room and echo routing. A confirmed stage matches the checked controls within tolerance. Unavailable means the snapshot cannot establish the match. The gain-only project has no planned effects. Listen to the printed result to judge the sound. Fader and ride results distinguish kept, adjusted, removed, bypassed and unknown where applicable. Missing or ambiguous tracks and automation items can give unknown. Changes to the shape or position of individual points can count as adjusted or removed. No training or scoring happens.

Before a neutral comparison, run `meek prepare --neutral --inspect --vocal "dry vocal.wav" --inst backing.flac`. If either input or their aligned sum reaches full scale, AA suggests a common trim for 1 dB of estimated sample headroom. In JSON, `neutral_headroom` gives the linear sample peaks at 48 kHz and `suggested_trim_db` for both tracks. The warning leaves both faders at unity. To try the trim, apply it equally to separate copies of both inputs and use those same copies for every version of the comparison. Keep the originals. Check the rendered files for clipping and true peaks even if there was no warning.

### Capture the initial mix on import

Add `--capture-import` to a non-neutral export, for example `meek prepare --vocal "dry vocal.wav" --inst backing.flac --out cover --capture-import`. This requires `--out` and cannot be combined with `--inspect` or `--neutral`. Preparing the bundle does not start REAPER.

Each **Open** script in that bundle takes one snapshot after it successfully saves its project. Note the numbered file REAPER reports for the variant you edit. It records the live state at save time. To check the reopened project, run **Snapshot.lua** again after reopening. No background capture runs.

If REAPER says the project was saved but the initial snapshot is unconfirmed, keep the project and run **Snapshot.lua** before editing. A stopped import still requires discarding the partial project. For a before-and-after comparison, save the edited copy, stop playback and run **Snapshot.lua** in the same variant in a later clock second.

### Compare two runs

The manifest records separate hashes of the source copies, gain plan and settings. `settings_sha256` includes effective switches, requested tempo, native stage controls and return settings. Two exports can have the same gain plan and different effects. Each export gets a new run ID. Keep the original copies in the bundle unchanged. Before comparing a snapshot, `retained` checks the gain plan and both media hashes. These checks detect changes and cannot authenticate an untrusted bundle. Use a fresh export for replaced audio.

## Try the native vocal chain

Run `meek prepare --foundation --vocal dry.wav --inst backing.wav --out trial`. Use English Windows REAPER with the factory bundled VSTs. This option conflicts with `--neutral`. The standard **Open Meek.lua** still creates the balance-only **Meek.rpp**.

When offered, run **Open Foundation.lua** in a second empty project. It creates **Foundation.rpp** alongside the balance. Discard the unsaved tab if a plugin, path, factory control or value check fails. The importer checks the bundled Windows DLL paths and displayed values before saving. The extra project has no processing on the backing or master. See `foundation.stages` in report.json for the ordered vocal controls and `foundation.evidence` for their dry-input measurements. These are suggested settings. Reopen the project, run Snapshot.lua and use `meek retained --text` with the bundle and snapshot to check the captured native controls.

The trial requires a reliable balance and at least 300 paired active 10 ms frames. It skips stages independently.

- **Low mids.** Where 250–500 Hz contributes at least 25% of weighted vocal power and 10% of backing power in at least 15% of those frames, try a 1 dB cut at 350 Hz, one octave wide. Count overlap only when the backing band is within 30 dB of the vocal band or louder at the planned faders, before rides and inserts. A quieter backing band has less than one thousandth of the vocal band power. This provisional guard keeps a faint passage from justifying a cut across the song. Bypass ReaEQ if the vocal loses body. Overlap alone does not establish masking.
- **Leveling.** For at least 5 dB between the 20th and 85th percentiles of vocal RMS and an upper value of at least −36 dBFS, try ReaComp at 2:1, 18 ms attack, 125 ms release and 5 ms RMS. Start 1 dB below the upper value, rounded to whole dB within −32 to −8. Check soft words and intentional accents.
- **De-essing.** Require at least three brief high-band events with active backing throughout, median event RMS at least −42 dBFS per event and a vocal sample rate of at least 24 kHz. Use a separate ReaComp with a 5–10 kHz detector, 1.35:1 ratio, 0.5 ms attack, 35 ms release and 2 ms RMS. Its threshold is 4 dB below the median of event levels, rounded within −36 to −12 dB. This ducks the whole vocal. Listen to consonants and adjacent vowels for dulling.

Both compressors leave auto makeup off. Render the same passage twice, match listening levels, check peaks and toggle each stage separately. The gain plan does not predict processed peaks. Keep an effect only if it helps the words in context.

### Hear the low-mid tradeoff

When AA offers the bell, the text report can point to a short passage where voice and backing share low mids. Loop a few seconds around it with the backing on. Compare three versions at matched listening loudness. Start with Band 2 bypassed, then try a small vocal fader move with it still bypassed. Restore the fader before enabling the bell. If the words are equally clear with a level move, or vowels lose body with the bell, leave the bell off.

In `foundation.evidence.eq_audition`, `overlap` is the start and exclusive end in samples. Divide by `plan.clock` for seconds. The optional `control` points to a second passage where the vocal still meets the 25% threshold and the active backing has at most 5% of its weighted power in that band. Check vowel body there too. Each cue uses the longest uninterrupted run of at least 50 qualifying 10 ms frames, centered and limited to two seconds. If AA proposes a cut without sustained overlap, it omits `eq_audition` and may save a qualifying dry passage as `foundation.evidence.eq_control_candidate`. These cues never change the settings.

## Compare insert strength

Run `meek prepare --vocal dry.wav --inst backing.wav --responsive --out trial`. This includes the Foundation audition when supported. To keep the same room and echo settings, use the same `--space` and tempo arguments in both trials. Use different output folders. The comparison leaves the faders, pre-FX rides and send settings alone. The processed audio feeding a send can still change. The flag conflicts with `--neutral`.

The responsive option adjusts three inserts. Each can be omitted independently.

- ReaEQ keeps the same band. For qualifying overlap below 30%, try a 0.5 dB cut. From 30% to below 50%, try 1 dB. At 50% or above, try 1.5 dB. Bypass if vowels lose body.
- AA estimates the ReaComp input level after pre-FX gain rides, before any inserts or track fader. Each 10 ms block on a ride plateau includes the planned cut. The two 20 ms ramps are omitted because the host sets their curve. Three seconds of eligible blocks are required. The threshold is 1 dB below the 85th percentile, rounded to the nearest 0.1 dB between −37 and −8 dB. This lets the detector follow quieter exports without changing the media. The fixed Foundation trial keeps its own settings.
- Skip leveling when that percentile is below −36 dBFS or its spread above the 20th percentile is under 7.5 dB, or the limit set by [records you added](#teach-aa-with-records-you-like). Voices on typical finished records move 9.2 dB by this measure, or 6.9 dB in artists held back from the first set. More compression would only flatten a steadier voice. AA checks the input limit before rounding. When input level alone rules out leveling despite recurring peaks, the report explains the skip and gives the approximate 85th percentile in `foundation.evidence.response.leveling_below_gate_dbfs`. Listen for peaks that stand out against the backing before adding compression.
- Start the one-second windows at the first paired activity frame that passes the dry vocal RMS check (at least −65 dBFS). Store all listening times on the project clock. Leading silence alone should not split a peak across two windows. A soft pickup can still change the starting point.
- AA then predicts the finished voice. If it swings more than the middle of records, leveling starts 3 dB earlier, and 6 dB earlier if that is not enough. The ratio stays at 2 to 1 or less, so the loudest moments lose about 5 dB at most. AA stops before the words lose more clarity than one decibel of level is worth, or another reading leaves its range. `finish.leveling_deeper_db` shows the change.
- Attack is 160 ms and release 2000 ms, each divided by the squared crest factor of the voice after its rides. Crest is peak over RMS, both smoothed over 200 ms, and AA takes the median where the voice passes the threshold. The [formula is published](../decisions/mixing-evidence.md#compression). AA keeps attack within 5–40 ms and release within 60–400 ms, and uses 18 and 125 ms when too little passes the threshold.
- Count a qualifying window only if at least one strong run starts there. Consecutive 10 ms frames above the threshold and at least 3 dB above their window median form one run across a boundary. A missing or weaker frame separates runs. A continuation can still supply a recovery cue. Window counts do not measure how many syllables need compression.
- Check each second with at least 400 ms of eligible audio outside rides, marked sustained lifts and consonants selected for de-essing. A marked lift contributes to the input spread but cannot count as two peaks when it crosses a second boundary. Exclude the complete selected burst, including its two dry edges, from the peak count. Other peaks in the same second still count. The compressor comes first in the chain, so its input spread still includes these consonants. The 90th percentile of those blocks must exceed the proposed threshold and rise at least 3 dB above their median. Require at least three such seconds and at least 10% of usable seconds. The ratio starts at 1.5 to 1 and rises by 0.1 per dB of spread above 5 dB, capped at 2 to 1.
- A peak crossing a window boundary can raise the next median and hide a second peak. For two fully observed, untreated seconds, AA can set aside the already counted tail when testing the next second. The earlier peak must contain more than 100 ms of continuous independent vocal rise in its first window. A new peak must last more than 100 ms above threshold, with at least 100 ms of quieter material on each side. AA skips the retry for a matching rise in the backing. This changes the count only. The original timeline and recovery checks stay in place.
- A short accent shared with the backing can also look like a vocal peak. AA checks the individual 10 ms blocks above the threshold and at least 3 dB above the vocal median in that second. With at least four such blocks and complete backing coverage, AA skips counting the peak if every one has a K-weighted backing rise of at least 3 dB above its own median and less than 3 dB of additional vocal rise. AA also checks for the same pattern using backing RMS measured over the exact vocal blocks. A centered spectrum can blur the edge of a sudden accent. For this second check the backing median must exceed −75 dBFS. One measurement must cover every strong block on its own. The second still counts toward usable time.
- For longer rises, AA compares untreated vocal RMS and K-weighted backing levels in adjacent four-second blocks. It tries four starting offsets one second apart. Each grid needs five usable blocks with at least 133 paired 10 ms frames each. Both parts must rise 2–12 dB above their respective typical block medians in both neighboring blocks, with their rises within 1.5 dB. The backing must also rise at least 2 dB in the peak second and throughout the strong 10 ms vocal frames. AA caps the discount for that grid at the smallest rise across the vocal block, backing block, backing second and backing under those frames. A dip under a loud word can leave that peak eligible even when the surrounding instrumental is loud. AA uses the strongest supported discount across grids before testing against the threshold. This affects peak eligibility only. The recorded drive levels, threshold calculation and compressor input stay unchanged.
- The response reports the first qualifying second by its start sample, the post-ride spread and an estimated reduction at the median of the qualifying 90th percentiles. The estimate uses the static compression curve. Upstream EQ, attack, release and detector response can change the actual reduction. Check the first flagged second and the next quiet sound against bypass. See the [generated bypass check](../qa/stock.md#measure-leveling-against-bypass).
- When the report gives two short times for leveling, play through both with the backing. Toggle only the leveling ReaComp at matched loudness. Does the louder syllable keep its impact? Does the softer sound immediately after it stay clear? If it disappears, try bypass before adding another ride.
- The optional `response.leveling_check` locates a 40 ms peak above threshold followed within 60 ms by 40 ms below threshold. Even the loudest 10 ms block in the second interval must be at least 6 dB quieter than the softest block in the first. The cue favors the strongest sustained peak in a qualifying second. If no cue qualifies and two loud events may have raised the local median, the cue search can check contrast again on seconds starting half a second later. All four 10 ms blocks of the alternative peak must rise independently of the backing. This fallback cannot turn leveling on or change the peak count. Both intervals and the transition must have eligible audio throughout, outside rides and selected consonants. These times describe the dry input. They leave the processing unchanged.
- Responsive de-essing uses a filtered ReaComp and an editable Wet envelope. AA looks for short high-frequency bursts with less high-frequency energy on both sides. The median 5–10 kHz level inside the burst must rise at least 3 dB above the median on each side. AA checks up to 100 ms on each side, stopping at the next candidate burst in that direction. If either side has fewer than six 10 ms blocks, the burst stays dry. This provisional check keeps a dip in lower frequencies from triggering Wet on a steady high tone. The listening cue can remain even when AA leaves the voice dry. It needs an active vocal and backing throughout the burst and a vocal sample rate of at least 24 kHz. It leaves pre-FX rides alone and excludes bursts more than 18 dB below the median active vocal.
- A quieter export can require a lower detector threshold even when the vocal and backing stay in balance. AA takes the median level of active, paired 10 ms vocal blocks before inserts and faders. It sets the lowest allowed threshold 13 dB below that median, rounded to a whole dB and limited to −48 through −12 dB. The initial minimum for burst RMS is the lower of −42 dBFS and 6 dB below that threshold limit. These are screening rules. They never raise the media gain.
- Before computing the median, exclude bursts whose 5–10 kHz level falls less than 2 dB above the lowest allowed threshold. They could never qualify for processing. Start 4 dB below the median of the eligible 5–10 kHz levels inside the bursts. Round to whole dB between the current lower limit and −12 dB. At least three bursts must clear the resulting threshold by 2 dB or more. The 13 dB offset and this margin keep the selected high band within about 11 dB of the typical vocal. This is a provisional rule. The real detector also responds outside the estimated band.
- Check `foundation.evidence.response.deess_range` for the vocal median and both limits. The proposed ReaComp threshold is `foundation.evidence.deess_threshold_db`. A null value means AA left out this processor. If several consonants sound sharp, compare them against the following vowels in context. The limits can still change the decision on very quiet files.
- A marked sound can stay dry. The explanation shows where the count fell below three. In the JSON, `foundation.evidence.sibilant_events` counts cues that passed the vocal and backing level checks. In `foundation.evidence.response`, `deess_candidates` counts those still eligible after the ride, context and band checks. Then `deess_above_threshold` counts those at least 2 dB above the calculated threshold. A null count means that check did not run. Even two qualifying events leave the insert off.
- A borderline edge can pass at one file start and fail after a tiny shift. When a side has exactly six qualifying frames out of ten, AA rechecks that side at 1 ms spacing after the final level test. It locates the edge within the original hop and requires 60 of the nearest 100 centers to pass the same activity and high-band checks. If this removes any bursts, `deess_confirmed` gives the remaining count. AA keeps the calculated threshold only if at least three still qualify. Dry listening cues and the fixed Foundation mode are unchanged.
- If you change a loud phrase and analyze again, check the quieter words too. Each cue needs at least six active 10 ms frames with less than 25% high-band energy in each neighboring 100 ms. The activity cutoff follows the loudest vocal frame across the track. A new peak can make a formerly active neighbor fall below it. When exactly three bursts qualified, losing one can remove the whole insert.
- The de-esser uses a ratio between 1.2 and 1.35 to 1. Each selected interval leaves at least 10 ms at both cue edges untouched. If a much quieter, lower-frequency sound follows a bright burst, AA can end Wet up to 20 ms earlier in 1 ms steps. The softer sound must have at most a quarter of the earlier burst power and continue through the 10 ms after the original Wet endpoint. To protect quieter high sounds over a lower tone, AA checks overlapping 10 ms windows across the proposed trim and the following dry block. If 5–10 kHz accounts for at least 1% of the power in any checked window, AA keeps the original endpoint. This cutoff is provisional. Very short high sounds at the start of the trim can still escape the check. The cue, source timing and leveling checks stay in place.
- When S sounds in the finished voice would stand out more than on three in four records, AA replaces this selection. It marks every hissy sound of at least 50 ms, uses 100% Wet and a 2 to 1 ratio, and sets the threshold to take 3 or 6 dB off a typical one. `foundation.evidence.response.deess_cut_db` shows the amount. `finish.shelf_back_db` shows how much high shelf AA gave back because the cut was not enough.
- Otherwise, each Wet interval lasts at least 30 ms. Wet ramps from zero to 25% in 5 ms and back down over the last 5 ms. This limits how much of the compressed voice is blended in. It is not a 25% reduction in loudness. A filtered detector turns down the whole voice while active. Bypass the insert to compare. Lower a Wet plateau to preserve a consonant or bring that plateau to zero to skip it entirely. Keep the envelope active so the setting does not become global.
- The `deess_spans` pairs give start and end samples at 48 kHz. The stage's `wet_points` pairs give sample position and normalized Wet value. A new snapshot checks the reopened envelope against those points. Missing evidence leaves it unconfirmed. The fixed Foundation and Space comparisons without `--responsive` retain their original continuous detector. See the [selective de-essing check](../qa/stock.md#selective-de-essing).

See `foundation.evidence.response` in report.json. These are input-based suggestions. Compare the saved projects at matched listening levels before choosing one. A sustained section lift alone should not trigger compression.

## Try a brighter vocal

This step is part of the default. Add `--tone` when you name switches yourself. AA compares typical power at 110 to 240 Hz, 1.25 to 2.5 kHz and 8 to 14 kHz with 250 to 800 Hz across paired active frames. Most of those frames are vowels, so a few sharp consonants cannot set the result. Outside the range of finished records, AA adds a second ReaEQ after the other inserts.

- A low shelf at 200 Hz lowers 110 to 240 Hz toward −6.9 dB, by up to 9 dB. The boomiest quarter of records with low singers starts there. Higher voices read far lower, so this leaves them alone.
- A two-octave bell at 2200 Hz raises 1.25 to 2.5 kHz toward −6.7 dB, by up to 6 dB.
- A high shelf at 4500 Hz raises 8 to 14 kHz toward −20.8 dB, by up to 12 dB.
- The global gain undoes the loudness change, so the planned level holds and bypassing compares tone alone.

Each gain is the smallest half-decibel step that reaches its target. Very dull voices stay below it even at the limit. The faders and the other inserts stay the same. Sends follow the brighter voice. The reading is saved in `foundation.tone`. AA skips this check under three seconds of paired activity or below a 32 kHz sample rate. It leaves the shelf out when 8 to 14 kHz reads below −50 dB, because there is only noise to raise.

The two upper targets are the middle of 108 excerpts from finished records with estimated vocal stems. Another 25 excerpts from artists kept out of that set read slightly brighter. The low limit rests on only 12 excerpts, because few singers in the set are that low. Those stems include effects and backing vocals. The numbers cannot say how bright one singer should be. Lower the shelf if consonants turn sharp or noise rises between words.

## Audition room and echo

Run `meek prepare --vocal dry.wav --inst backing.wav --out trial --space --bpm 140`. Replace 140 with a known whole-number tempo between 40 and 240. Without `--bpm`, AA uses one short 120 ms tap. It does not detect tempo or change the project grid. With a tempo the tap is 30,000 divided by BPM in milliseconds, rounded to 0.1 ms. It stays fixed through tempo changes.

This includes the Foundation analysis. Run **Open Space.lua** in its own empty English Windows REAPER project and reopen **Space.rpp** after saving. The separate Foundation and balance importers remain available when applicable. Insufficient paired activity or an uncertain global balance suppresses Space. By default, a possible stereo tail also defers the audition until you check the source. A breath can trigger this warning. If no insert qualifies but the activity check passes, Space adds returns to the balance alone. The flag conflicts with `--neutral`.

Available stereo sends follow the vocal fader and carry audio only. Returns have unity faders and plugin dry output off. The backing feeds neither. These are per-song estimates. AA does not train on existing sessions, assume a mixing style or change sends mid-song. Use `--space --fixed-space` to reproduce the earlier −18 dB room and −24 dB echo comparison. That explicit comparison bypasses the tail and phrase checks.

- **Vocal Room** receives −22 to −6 dB into ReaVerbate. Pre-delay is 25 ms, room size 35, dampening 65, width 1 and filters 200–7500 Hz. Lower the send if words blur together.
- **Vocal Echo** when present receives −30 to −14 dB into one ReaDelay tap. Feedback is off and the filters target 250–5500 Hz. Listen for a repeat colliding with the next word.

### How AA estimates space

- AA measures 10 ms frames within detected phrases, ignoring vocal frames over 24 dB below the loudest or quieter than −65 dBFS. It compares the vocal after its planned fader with 100 ms of backing starting 100 ms later for the room or one tap later for the echo. Each estimate requires at least 200 usable frames with backing above −75 dBFS at the time of the vocal. AA also checks all usable frames, including vocals over instrumental breaks. It uses the higher of the two 90th percentiles of vocal minus backing level, with a −65 dBFS floor on the later backing. Breaks can only reduce a send. Listen to the actual return to judge its level.
- Start at −16 dB room and −22 dB echo. For each return, subtract 0.65 dB per dB that the 90th percentile exceeds +4 dB, limited to 6 dB of reduction. Echo also loses up to 6 dB in proportion to possible phrase-entry overlaps, rounded to whole dB. This part never puts the room above −18 dB and keeps the echo between −30 and −26 dB.
- A dry recording then gets up to 6 dB more of both. AA measures how fast the vocal falls after loud moments, in four bands from 300 to 4800 Hz. Existing reverb slows the fall. The typical finished record falls about 103 dB per second and the driest tenth above about 141, after [correcting for vocal separation](../decisions/mixing-evidence.md#what-separation-does-to-the-record-numbers). AA adds nothing up to 111 and the full 6 dB from 151. See `fall_db_per_s` in `space.evidence`.
- [The last correction](#how-aa-corrects-its-own-mix) can add up to 6 dB to both.
- Round the final sends to 0.01 dB so a small exposure change does not cause a whole-dB jump.
- In `space.evidence`, `overlapping_starts` counts usable phrase starts with vocal activity anywhere in both the first 80 ms and the window one tap earlier. The active times can differ. AA omits echo with fewer than five usable starts, insufficient backing coverage or potential collisions at 75% or more of `tested_starts`. When one more or one fewer overlap would change that decision, the text report flags the uncertainty of the 10 ms grid. Listen for a repeat masking the first word.
- `coincident_starts` counts entries with at least one matching active 10 ms frame. `sustained_coincident_starts` requires two consecutive matches. These counts help explain an omitted echo and never change the send. Check `tested_starts` first. Zero means no entries were tested. Estimated phrase boundaries and tap rounding can hide a brief collision or suggest one across a small gap.

**Mute the return tracks to compare.** Bypassing a wet-only plugin can let dry vocal through in parallel. Start with returns muted, unmute Room, then try Echo if present. Compare at matched loudness. Leave time for the last repeat and room decay when rendering. Recheck peaks. The routing is listed under `space` in report.json. New snapshots check planned return controls and send routing, including the wet-only signal path. Echo confirmation requires one enabled ReaDelay tap at unity gain and full width with centered pan, 24-bit resolution and feedback off. See the [send and mute tests](../qa/stock.md#check-post-fader-room-and-echo).

### Where to listen for the returns

With adaptive `--space`, play the preceding line and the next few words against the backing. The report can mark one short interval per proposed return.

- **Vocal Room** marks a pause where the preceding vocal was strong relative to the backing that follows. Mute just the room. If the gap sounds cleaner but the voice loses too much depth, try lowering that return by 3 dB and compare again.
- **Vocal Echo** marks a phrase entry where the previous vocal and new vocal could coincide after the tap delay. Mute just the echo. Keep it only if the opening words stay clear.

In `space.evidence`, `room_gap` and `echo_entry` are dry-input checks. Each `start` and exclusive `end` use the 48 kHz plan clock. The earlier window begins at `source_start` and has the same length. The `dry_gap_db` value ranks examples within each check. It does **not** measure the effect, its audibility or its decay.

- Room compares the last 100 ms of a phrase with the following 100 ms of backing using the planned faders. At least five of ten source frames must be active. The pause must have no active frames and the dry voice must fall by at least 12 dB.
- Echo requires two consecutive matching active frames on the 10 ms grid, a stricter check than the overlap count used to set the send. To rank eligible examples, AA compares the first 80 ms of the new phrase with 80 ms of dry voice one planned tap earlier. The earlier window starts at the nearest 48 kHz sample and must fit in the input.
- Both require backing above −65 dBFS after the planned fader during the marked interval. AA selects the largest qualifying difference, taking the earliest tie at 0.01 dB. A missing example means the check lacked support. The fixed comparison has no adaptive evidence.

The cues ignore the sound of the inserts and the returns. They do not alter the mix. A repeat may be too quiet to hear even when it lines up with a word.

## Review your edits

Save your edited project copy and stop playback. In that project, run **Snapshot.lua** from the original output folder. A project save alone does not create a snapshot. Open a terminal inside the output folder and replace `N` with the number REAPER shows.

```sh
meek retained --bundle . --snapshot snapshot-N.json --text
```

One snapshot compares faders, timed rides and other captured controls with the plan. Omit `--text` for JSON output. For a before-and-after check, also capture the untouched import. The [two-snapshot comparison](../qa/retained-study.md#compare-one-mix-without-worksheets) counts changes without asking for timing or listening notes. Snapshots cannot establish editing time, undo history or intent.

AA compares faders, pre-FX point levels and return sends with a strict 0.01 dB tolerance. A change of exactly 0.01 dB in either direction counts as an edit. If a snapshot explicitly fails the static fader check, AA displays the reading but marks the outcome unknown. Older snapshots without that check can still compare individual fader positions. It checks point positions on the 48 kHz clock and their shapes. Resetting a nonzero fader to unity removes that suggestion. A missing or ambiguous track is unknown. A snapshot from a different run fails the comparison. AA reports a ride as removed if its interval has no points, even when the envelope is inactive. An inactive envelope with points in that interval reports bypassed. Malformed or out-of-order point data makes the ride outcome unknown. A changed curve can have many values, so the summary shows its planned gain and edit status. It does not infer a single replacement gain or judge the edit.

An `unavailable` effect can have an optional `unavailable_reason` in JSON. The text report explains when the original slot was `offline` or the vocal track had no inserts at capture (`empty_vocal_chain`). Neither observation establishes deletion. REAPER may hide the name of an offline effect. New snapshots check whether its ID matches the one saved for that slot and record only the result of that check in `slot_guid_matches`. The displayed name comes from the plan. The plug-in type and controls remain unverified in this case. Older snapshots, moved effects and replacements can leave the reason absent.

New ReaEQ plans also check that Band 2 is enabled as a bell. Disabling the band alone counts as an adjustment. Bypassing the plugin or track FX reports bypassed. An unexpected layout, an extra active filter or EQ automation can make the static comparison unavailable. Older reports without `eq_band` can only confirm their listed numerical controls. See [how the EQ was tested](../qa/stock.md#measure-the-low-mid-bell).

For the leveling ReaComp, check **Host Wet** alongside the compressor settings. AA imports this REAPER control at 100%. A reading of 0% with the effect enabled counts as adjusted. The retained JSON reports `host_wet_percent` separately from the plugin controls. The static comparison is unavailable if the reading is missing, invalid or automated. Older snapshots can miss automation, so their percentages describe only the captured moment. The responsive de-esser still uses its planned Wet envelope.

For a post-fader send, check the return effect and the measured send together. A bypassed return effect can pass a second copy of the dry vocal. Mute the send before comparing the direct vocal. The text report withholds routing confirmation while the return is bypassed or unverified. JSON keeps the observed routing flag and send level separate from the effect status.

### Did the lead move relative to the backing?

Stop playback and run the new bundle’s **Snapshot.lua**. Look for **Fader difference**. Lowering both tracks by 3 dB for headroom changes the individual faders while leaving the difference unchanged. If you then raise only the vocal by 0.5 dB, the change reads +0.50 dB.

In JSON, `fader_balance.planned_db` and `measured_db` are the vocal fader minus the instrumental fader in the plan and snapshot respectively. `delta_db` is the measured difference minus the planned difference. The calculation precedes rounding to 0.001 dB. A positive change puts the lead fader higher relative to the backing than AA suggested.

The field is null for a neutral plan, a stopped import, an older snapshot or a missing reading. Both tracks need identifiable, finite fader positions from −150 to +24 dB. Playback, mute, solo or an ordinary Volume or Mute envelope on either track can prevent that reading. A completely empty, inactive envelope is allowed. The separate pre-FX rides do not move the faders.

Read this alongside the ride and effect checks. Clip gain, routing, automation and processing can all change what you hear. The number describes only two fader positions. It never changes another mix or records a preference.

### What else changed alongside the faders?

Check **Other edits** in `meek retained --text` before interpreting a fader move. A +0.50 dB change can accompany a new gain cut later in the song. The original rides can all read `kept` in that case.

The JSON field `edit_context` reports six envelope and effect checks. Each is `matched`, `changed` or `unknown`. An import that stopped has no comparison and returns `edit_context: null`.

| Field | What AA compares |
| --- | --- |
| `vocal_pre_fx` | The whole pre-FX volume envelope, including the first unity point, planned ramps and points outside the rides. |
| `instrumental_pre_fx` | The backing should have no pre-FX volume points. |
| `vocal_post_fx`, `instrumental_post_fx` | Each track's regular post-FX Volume envelope matches the default when absent or empty and inactive. AA marks the envelope as changed if it is active or contains points or automation items. |
| `vocal_return_fx` | The top-level effects on the lead and planned returns, including the controls and sends in the existing FX report. |
| `instrumental_fx` | The backing should have no top-level inserts, even bypassed ones. |

**Post-FX Volume envelope** compares each track with the import default. A non-default envelope leaves that fader and the relative balance unknown. Two `changed` readings cannot tell you whether the curve changed between captures, which section it covers or how it sounds. Older snapshots without this check report `unknown` for the envelope.

For `changed`, inspect the indicated envelope or FX chain before attributing the difference to the fader. An added point or disabled effect can change the report even if it has little audible impact. For `unknown`, check that the tracks and effects can be identified. An earlier bundle’s snapshot script can lack the effect counts. Keep those older readings separate.

**Vocal media** and **Backing media** show changes to a single item and its take on each track. For example, raising the lead fader by 0.50 dB while lowering take gain by 0.50 dB can leave the vocal level unchanged. With a compressor in between, the change can also affect the dynamics. Compare the same phrase with the backing playing. Check the item and take properties before adjusting the fader again.

In JSON, `vocal_media` and `instrumental_media` inside `edit_context` each give a `status` and a `changes` object. A match has no changed fields. An earlier script, a missing or split item, more than one take or incomplete readings give `unknown` with `changes: null`. The fader difference remains a separate measurement.

| Changed field | How to read it |
| --- | --- |
| `item_gain`, `take_gain` | Linear gain relative to unity. Text shows dB, silence at zero and inverted polarity for negative take gain. |
| `track_pan`, `take_pan` | Static pan from −1 (left) to +1 (right). Text shows a percentage. |
| `item_muted`, `pan_automation` | Item mute or a non-default pre-FX or post-FX pan envelope. A centered knob can coexist with pan automation. |
| `take_envelopes`, `take_fx` | Counts on the take, including inactive envelopes or bypassed effects. Inspect them in REAPER. The envelope AA wrote for phrase levels does not count. |
| `phrase_levels` | The phrase levels were `adjusted`, `bypassed` or `removed`. `edit_context.phrase_levels` also reports `kept` or `unknown`. |

**Vocal item** and **Backing item** compare the saved reading with the import plan. In JSON, `item_placement` gives separate `vocal` and `instrumental` results. Each check can be `matched`, `changed` or `unknown`. The expected position and take offset are zero, playback rate is 1 and item length is the source frame count divided by its native sample rate. Times must agree within half a source sample. A shifted item can leave every fader and ride unchanged.

Snapshot.lua compares the take’s source path locally with the file expected for that role beside the script. It writes only the comparison result. A different path can point to an identical copy. A matching path cannot prove what audio played. Earlier snapshots, ambiguous tracks, splits and multiple takes give unknown placement. An unreadable path alone leaves the timing checks available. A stopped import gives `item_placement: null`.

These checks cannot confirm stretch markers, pan law, all routing or master processing. A single snapshot shows the endpoint. It cannot establish which change came first, why it was made or how long it took. AA neither approves an edit nor learns a preference from this report.

## Listen for vocal placement

The terminal shows up to three passages to check. The `placement` array in `report.json` and `--json` contains every flagged passage. Start and end are samples on the 48 kHz analysis clock. These are input measurements before faders and rides. The cues never change the plan or apply EQ. Neutral runs skip this analysis.

- **Low vocal** means the vocal measures 5–12 dB below the backing. Listen after the suggested changes. Try a small ride only if words still recede in the full mix.
- **Possible masking** means the two levels are within 3 dB and the tracks share at least 60% of their weighted energy distribution in the analyzed bands. Listen for words that disappear when the backing returns. Spectral overlap can also be musically intentional.

Within each detected phrase, AA examines windows up to two seconds long. It requires at least 50 simultaneous active frames and 75% coverage. It compares the median vocal-minus-backing level and spectral overlap. Overlap sums the smaller of the two normalized power shares in each third-octave band centered between 250 Hz and 4 kHz, using approximate K weighting. At least 75% of active frames must agree with a cue. At 90% agreement the report says `consistent`, otherwise `tentative`. This describes measurement stability. It cannot establish that a listener hears a problem. An empty list means no cue met the thresholds.

## Review the dry vocal

The terminal shows the first example of each kind of dry vocal check in time order. Repeated consonants leave room for a later lift, stereo tail or frequency cue. The `observations` array in `report.json` and `--json` contains the full list, ordered by time. Divide `start` and `end` by the plan clock (48000) to get seconds. Each entry includes a measured value, its metric, confidence and a listening cue. These checks describe the input. A possible stereo tail holds back automatic sends. The responsive insert decisions also use the marked lifts and consonants. Neutral runs skip these checks.

| Observation | What triggered it | What to check in REAPER |
| --- | --- | --- |
| Short peak | A rise of at least 5 dB for 80–350 ms, with similar levels on either side | Compare the word with its neighbors. Check any existing ride before adding compression. |
| Sustained lift | A rise of at least 5 dB for 600 ms or longer within a phrase | Preserve deliberate emphasis and chorus energy. |
| Sustained brightness | At least 60% of weighted energy in bands centered around 2–4 kHz for at least 600 ms | Compare vowels at matched loudness. Brightness alone does not establish harshness. |
| Possible sibilance | At least 55% near 5–10 kHz for 50–280 ms, with less high-frequency energy on both sides | Listen for a distracting consonant in the mix before reaching for a de-esser. |
| Possible ambience | After a sharp drop, a stereo tail falls at least 5 dB over part of a 300 ms window | Solo the gap. A silent channel or a copy at a different gain cannot establish stereo ambience. Breath, noise or room sound can resemble an effect tail. Check for mono reverb by ear. |
| Stationary peak | A narrow line between 1 and 4.5 kHz stays within a total spread of one frequency bin (about 23 Hz) across three pitches at least three semitones apart | Solo the three notes. If you hear a whistle at the same frequency, check whether it distracts in the mix. Preserve vowel tone. AA skips a line that two lower peaks could explain as a harmony. Blended voices can still confuse the check. This cue adds no EQ. |
| Persistent tone | A narrow peak stays in one 6 Hz band for at least 65% of eligible readings, with evidence across different pitches | Solo the indicated passage and compare the instrumental. If the sound follows the tune, appears in the backing or sits comfortably in the mix, leave it alone. This cue adds no EQ. |

A gradual entrance or exit can raise the level in the 150 ms beside a held sound. If three consecutive 50 ms medians climb toward the hold by at least 2 dB in total, AA can use the next 150 ms farther out on that side. A flat side keeps its original reference. The two references must agree within 2 dB and the hold must exceed both by at least 5 dB.

The wider check needs 300 ms of active audio on each side within the same phrase. The outer medians must agree with each other and the phrase median within 2 dB. A crest 3 dB or more above the hold’s median rules out this wider check. Marked lifts still contribute to the level spread, but crossing a second boundary cannot turn one marked lift into two leveling peaks.

The stationary peak check samples spectra every 40 ms and requires six successive readings spanning 200 ms on each pitch. It skips likely harmonics, checks the combined backing power and each channel separately for a competing line and screens for interference in unpitched passages. A strong high tone can pull the initial pitch estimate toward itself. For an apparent fourth or higher harmonic, AA checks the first three partials. It reconsiders the cue only when those peaks agree and all put the line between harmonics. The upper limit drops on low-rate inputs. For a stationary peak, the `support` array gives the three intervals, estimated `pitch_hz` and peak `frequency_hz`, strongest example first. Singing with strong vibrato or a weak fundamental can escape detection.

If the sustained notes are missing, AA can instead report one `persistent_tone` in the same frequency range. This provisional check uses at least 25 active, center-dominant readings where the backing is available. It requires at least five readings that pass the pitch, harmony and backing checks, spanning at least one second and three pitches separated by at least two semitones each. These readings must outnumber those rejected for a competing line in the backing. AA also skips a line that dominates four consecutive unpitched readings or holds its power within 1% throughout those readings. The reported `frequency_hz` is the median of the supporting readings. The interval marks up to two seconds to audition. There is no three-note `support` array. Short clips, harmonies and quiet tones can still fool either check.

If neither check finds a match and the common recording lasts at least nine seconds, AA looks for one tentative `local_tone`. It checks six-second passages every three seconds. At least 25 readings in the same 6 Hz band must survive the pitch, harmony and backing checks, with four or more in each two-second third. They must span at least three seconds and pass the same three-pitch test. AA checks the strongest qualifying passage against the entire recording. A nearby line flagged as shared with the backing or three consecutive unpitched readings showing a dominant or steady line can rule it out. The times refer to the original recording. The cue adds no EQ.

**How long does the tone last?** The short-note cue cannot answer that reliably. Start near the suggested time, then compare the first and last matching readings with their neighboring words. Large gaps can reflect rests or analysis checks that excluded a note. Do not apply a cut across the entire span.

For `persistent_tone` and `local_tone`, `tone_evidence` counts the matching readings that survived the checks. `first_frame`, `last_frame` and `audition_frame` are the centers of the first, last and suggested readings on the 48 kHz clock. `largest_spacing_frames` is the widest spacing between consecutive matches. Divide frame values by 48000 for seconds. These points are distinct from the listening window in `start` and `end`. Only `persistent_tone` requires a narrow line across at least 65% of eligible spectra before excluding likely harmonics and competing sounds. A shorter event can go unreported.

The other provisional thresholds use 10 ms analysis frames. A consistent reading means a measured pattern persisted. A tentative interpretation needs a listener. AA cannot identify a room, infer an effect setting, detect all mono reverberation or determine artistic intent from these measurements. A blank report does not guarantee a clean recording.

## What travels with the project

The two media files are byte copies with fixed role names. plan.json contains deterministic decisions. manifest.json records run ID, version and SHA-256 fingerprints. report.json records the CLI result. Snapshots and projects stay local. Do not upload these folders or put them in a repository. After saving edits elsewhere, deleting an output folder leaves the original sources untouched.

The schema-1 plan has two fixed roles, vocal and instrumental. Source frames are native. Phrases and ride endpoints are integer samples at 48 kHz. Fader and gain values are dB. Each vocal ride is identified by start sample, before FX, with 960-sample ramps. Faders follow automation. The aa-1 balance plan has no compressor, EQ, limiter, mastering, inferred synchronization or original-song dependency.

The 10 ms analysis uses K-weighted frame power. Activity comes from the vocal alone, within 28 dB of its peak and above the silence floor. Gaps up to 80 ms are bridged and spans under 180 ms excluded. Median backing minus vocal power in dB suggests a relative trim. At least 50 overlapping frames are required. The deadband is 1 dB, full correction begins at 1.5 dB, the limit is 6 dB and excessive differences or dispersion cause abstention. Both faders may be reduced for a conservative 1 dB sample-peak margin. This is not a true-peak guarantee.

AA proposes a 3 dB pre-FX cut for an isolated 80–350 ms rise at least 5 dB above the phrase median. The levels on either side must agree with each other and the phrase within 2 dB. The rise must also stand out by at least 3 dB against the backing. Before writing a cut, AA repeats these checks at 0.5 ms offsets within the 10 ms analysis step, keeping the same phrase and activity gate. If the rise disappears or either edge moves by more than 10 ms, the report marks the interval for listening and the gain stays at unity. These provisional settings need listening tests and can mistake sustained noise for singing.

## Evidence and release gate

Run `cargo run -p meek-core --example two_track` with an empty MEEK_HOME and `cargo test --test aa --test command`. The two-track example detected 0.990–2.020 s and changed its estimate from +2.1353 to −3.8647 dB after a +6 dB input change. Prepare calls features::track directly without a stored profile or rig.

Windows REAPER 7.76 x64, English, action 40408. A synthetic 44.1 kHz mono voice and 48 kHz stereo FLAC opened with a +2.14 dB vocal fader, unity backing and one −3 dB pre-FX cut over 1.200–1.410 s. A moved project reopened with identical readback. Snapshot left the project hash and dirty flag unchanged. A 48 kHz render measured +2.1401 dB and −3.0001 dB using the 250 Hz component, within 0.01 dB. The 500 Hz backing continued alone through the fourth second. A neutral render preserved the 0.25 peak impulses at samples 12000 left, 24000 both and 132000 right, with zero sample error and a three-second tail.

No real UTAU session or listener preference has been measured. Paired sample size is zero. Median time saved, retained real edits and listening preference remain unknown. Version 1.0 compares its mixes with finished records instead. The [manual baseline](../qa/prepare-baseline.md) and [paired check](../qa/prepare-ab.md) are not planned. Defer optional processing until an identified repeat edit warrants it.

## Audition section balance

The optional listening cues in the report's `sections` array use the 48 kHz plan clock. The CLI displays seconds. They leave the import, pre-FX rides and retained edit counts unchanged. A section is a measured interval, not a verse or chorus label.

AA compares four-second blocks with the song's typical active vocal and backing levels. It needs at least five usable blocks, each with at least one third paired activity in accepted phrases. For two or more adjacent blocks, one source must shift by 2–12 dB in the same direction while the other stays within 1.5 dB of typical. The `basis` field identifies which source moved. When the backing shifts, try moving the vocal in the same direction. When the vocal shifts, try the opposite direction. In every block the proposed move must address at least 1 dB of remaining imbalance after the planned faders. The suggestion covers half the median change and never exceeds the smallest remaining imbalance. It is capped at 1.5 dB, except when the vocal alone drops. Past a 6 dB vocal drop, the suggestion leaves 3 dB of it in place and can lift by up to 9 dB, because a long quiet passage can bury the words. AA joins adjacent blocks where the voice sits 6 to 16 dB low into one passage while the backing stays within 3 dB of typical. It also bridges a single block where the backing breaks. A vocal-only shift can be expressive. Keep the original when the change supports the performance. Neutral and uncertain global plans skip this check.

Check whether block timing changes the suggestion. AA repeats the section analysis as if both tracks had 1, 2 and 3 seconds of extra leading silence. It keeps the same paired frames, phrases and static faders, and uses complete four-second blocks on each timeline. The three `shifted_auditions_db` values give the suggested vocal move covering the midpoint of the original audition, in offset order. A null means no move there. The CLI warns if any alignment lacks a move in the same direction. Even three matches can differ in strength, cause or boundaries. The extra checks never change the trial or add a suggestion.

Start listening where the two levels were closest. For each block AA takes the median backing minus vocal level across paired active frames, accounting for the planned static faders before rides and effects. `min_gap_db` gives the smallest absolute difference to 0.01 dB. `min_gap_start` gives the start of that four-second block in 48 kHz samples, taking the earliest exact tie before rounding. If the suggested move uses the full displayed gap, compare a smaller move with the original there. Listen for lost words after a cut or an exaggerated syllable after a lift. A shortened trial may cover only part of this block.

For a backing-based suggestion, compare each ramp with the unchanged mix. AA flags the first or last second if its median backing level moves the other way relative to the same typical backing level used for the section. Each fixed second needs at least 34 of 100 paired 10 ms readings. Gaps stay in place. The optional `opposing_start_db` and `opposing_end_db` fields give only opposing changes that remain nonzero at 0.01 dB precision. A missing warning can mean sparse evidence. This listening cue leaves the suggestion and both ramps unchanged.

AA also checks unused pairs of adjacent blocks for an uneven vocal change. One block must shift by at least 1 dB but less than 2 dB. The other must move in the same direction, with the two shifts averaging at least 2 dB and neither exceeding 12 dB. Both blocks need backing within 1 dB of typical and at least 1 dB of remaining imbalance in the same direction. The audition covers half the smaller shift. It leaves existing sustained suggestions intact and uses each block once.

AA withholds the whole suggestion if the move would widen a local imbalance of at least 1 dB for 50 consecutive 10 ms readings inside the proposed audition. For example, a backing dip can leave the vocal already louder during a proposed lift. This check uses both active sources after the planned static faders, before rides and effects. A run can cross a four-second boundary. Missing paired activity breaks the run. Shorter reversals and exposed words over a silent backing can still fall inside a suggestion, so listen through the full passage.

AA measures changes on a four-second grid. For a vocal shift it checks the outer two seconds at each end in half-second steps. It skips a step if fewer than one third of the frames have both sources active or if the median vocal shift does not support the same 2–12 dB change (1–12 dB for an uneven pair). The check can shorten each end by up to two seconds. When it does, `evidence_start` and `evidence_end` preserve the original measurement window. The preview uses `start` and `end` for the shorter trial. These boundaries can still miss a word or extend beyond a change. Listen to the preceding and following words and shorten the proposed region where needed. On a copy, try the suggested offset relative to the planned vocal fader using REAPER's regular Volume envelope. Ramp in and out gently, adjust boundaries by ear and leave the pre-FX envelope alone. Check peaks again after any boost. Compare at matched loudness. Undo changes that flatten a deliberate lift, bury words or expose breaths. A quiet backing can be intentional. No effect plugin is needed.

## Print a fresh AA session offscreen

This optional Windows helper starts from the two aligned files. It runs the local CLI, imports its new session, saves it, checks the reopened project and renders in REAPER. It never opens existing projects. To print your edits to an existing session use the [manual procedure](../qa/stock.md#check-three-raw-prints).

Use Windows x64 with English REAPER 7.76 in its standard Program Files location, Node 22 or later, PowerShell 7 in Program Files, FFmpeg and a local build of Meek. Use a dedicated initialized test profile in a folder named `reaper-test` or `aa-reaper-test`. Finish first-run prompts, scan bundled FX and close the test instance. Use factory defaults and no project template. Never point this at your everyday profile. Run from the repository root with trusted inputs and a new destination under an existing directory.

```powershell
node scripts/preview.cjs --meek .\target\debug\meek.exe --profile .\reaper-test\reaper.ini --vocal .\vocal.wav --inst .\instrumental.flac --out .\first-pass --space --bpm 140
```

Omit the effect flags for faders and pre-FX rides alone. Choose `--neutral` for unity faders and no rides. With `--space`, `--foundation` or `--responsive`, the helper uses the most complete project supported by the evidence. Check the project field in `verified.json` for Space, Foundation or Meek. Open the corresponding .rpp in the session subfolder to edit. The lowercase mix, vocal and backing projects are disposable render copies with absolute output paths. Keep this directory private.

Only use a print directory that contains a passing `verified.json`. The three WAVs start at zero and run five seconds beyond the longest item. The vocal includes its returns. Never feed it through the active chain again. The preview helper marks its three output WAVs with an anonymous RIFF chunk. The listening comparison tool also marks its excerpts. `prepare` and `prepare --inspect` reject these files in either input role even after a rename. The marker contains no path, song or run ID. Older exports, manual renders and files converted by tools that strip metadata may have no marker. Check the source before importing. The helper checks host controls, timing, summation and sample peaks, and rejects vocal signal above 0.00001 in the final second. It also measures the full mix with FFmpeg's EBU R128 meter before any monitoring trim. The reported true peak must be below 0 dBTP. It does no mastering or loudness matching.

Windows launches one isolated REAPER job at a time on a separate desktop. This still uses CPU, memory and disk. If a prompt blocks the test instance it times out after 110 seconds. A failed run may leave partial files. Inspect `session/host.txt` locally if present, correct the profile or settings, and retry in a new destination. Do not run the internal PowerShell or Lua helpers directly on downloaded projects.

### Compare low-mid EQ with a fader lift

Try this when responsive Space includes a low-mid ReaEQ cut. Use one trial at a time and a fresh destination.

```powershell
node scripts/preview.cjs --meek .\target\debug\meek.exe --profile .\reaper-test\reaper.ini --vocal .\vocal.wav --inst .\instrumental.flac --out .\eq-check --space --responsive --trial-bypass=low_mid
```

Wait for `trial/verified.json`. Read `trial/listen.txt` and run `trial/listen/Compare.lua` in an empty REAPER tab. Playback is randomized and matched within 0.2 LU. Listen for clearer words without losing the body of the vowels. Check vowel body at any marked control too. A separate `trial/control` comparison has its own order and rating card.

Use **Excerpt** times in the comparison tab. A separate control starts its own clock at zero. **Project** times locate the same passage in the full session, including when AA uses a measured change as a fallback. Record your blind choices before opening the source projects.

| Project in the session folder | What changes |
| --- | --- |
| Space.rpp | Original AA mix with a 350 Hz bell on Band 2, one octave wide |
| Trial.rpp | Only the ReaEQ insert is bypassed |
| Lift.rpp | EQ stays bypassed and the vocal fader rises by 0.5 dB |

AA omits Lift when the move would exceed the fader or relative balance limit. A failed render or headroom check invalidates the trial. Keep the verified original. Any leveling, de-essing and returns remain active in the alternatives.

AA uses the sustained overlap in `foundation.evidence.eq_audition` first. If that cue is absent, AA compares the printed vocals including returns. It selects the half second with the highest RMS of the difference signal between EQ enabled and bypassed. The earliest tie wins. All five consecutive 100 ms blocks must fall within one phrase, avoid rides and de-essing, and each exceed −60 dBFS RMS in both vocal prints and the backing. Without a qualifying passage, AA cannot verify the comparison.

In this fallback, `comparison.eq_check.overlap` is `null` and `measured_window` gives the start and exclusive end in 48 kHz frames. The selected window cannot establish masking or audibility. AA keeps this window even if it falls inside the dry control candidate. It adds the candidate as `control` only when the cues share no frames and the control fits wholly inside the main excerpt or in a separate excerpt with no shared playback frames.

Under `comparison.eq_check`, `gain_db` is the planned bell gain. `wet_change_db` compares stereo vocal levels including returns during the selected passage, enabled minus bypassed. A negative value means the processed vocal was quieter. It cannot tell you which version sounds clearer. If bypass works just as well, leave the insert off. These take roles differ from a neutral, manual and AA timing study. Keep these cards separate.

### Hear what leveling does to a softer syllable

Use a responsive Space mix with a planned leveling ReaComp, a peak and recovery cue, and at least one return. If AA skipped leveling or could not locate both sounds, the helper stops. Choose only one trial per run.

```powershell
node scripts/preview.cjs --meek .\target\debug\meek.exe --profile .\reaper-test\reaper.ini --vocal .\vocal.wav --inst .\instrumental.flac --out .\level-check --space --responsive --trial-bypass=leveling
```

Keep `session/Space.rpp` as the original. The helper bypasses only the leveling insert in `session/Trial.rpp`, even if another ReaComp handles sibilance. It checks both snapshots, verifies both full mixes and requires identical backing samples.

Wait for `trial/verified.json`. Read `trial/listen.txt` and run `trial/listen/Compare.lua` in an empty project tab. The script applies playback trims to randomized full-mix excerpts matched within 0.2 LU. The WAVs alone omit those trims. Compare the impact of the louder sound and the clarity of the next one. Record a preference or tie in the [listening card](../qa/prepare-ab.md) before looking at the order.

In `comparison.leveling_check`, `estimated_crest_reduction_db` is the plan’s steady-state estimate at a **typical qualifying crest**. The measured reductions compare stereo energy with leveling bypassed and enabled in two 40 ms windows. Positive values mean quieter with leveling. `direct` excludes returns and `wet` includes them. Both include any other vocal inserts, so the results describe the change at the chain output.

For the **marked peak**, compare `direct.peak_reduction_db` with `direct.peak_steady_state.estimated_reduction_db`. The latter uses the same 40 ms of the bypassed direct print. It averages the two channel powers, removes the verified vocal fader gain and keeps upstream EQ. The estimate is the positive part of `pre_fader_rms_dbfs − threshold_dbfs` times `(1 − 1/ratio)`, using the planned controls checked against the host. A negative `measured_minus_estimated_db` means less measured reduction than the steady-state curve predicts.

`direct.peak_steady_state` is `null` if the cue or controls disagree, a ride or selected consonant overlaps the peak, or downstream processing prevents a reliable input estimate. Attack, release and detector history can affect the measured result. This comparison does not read the compressor meter or change settings. If a soft sound disappears, compare a higher threshold or bypass on a copy. Keep the original for rollback.

The planned listening clip stays the same. After rating the clip, look in `trial/listen.txt` for a separate timestamp on the full project timeline. It marks the softer block where leveling reduced the direct vocal most. Compare that sound with the one immediately before it. This check makes no changes and leaves the listening decision to you.

`comparison.leveling_check.measured_recovery` is `null` if no positive reduction is measurable. Otherwise, `start_frame` locates the softer block at 48 kHz from project start. `eligible_drops` counts pairs of consecutive 40 ms blocks on the project grid within one phrase, excluding rides and de-essing spans. After undoing the vocal fader gain, both blocks of the bypassed direct vocal must exceed −60 dBFS RMS. The level must drop at least 6 dB from strictly above the compressor threshold to strictly below it.

For the selected softer block, `direct_db`, `wet_db` and `mix_db` give the bypassed level minus the enabled level for the direct vocal, vocal with returns and full mix. A silent wet vocal or mix gives `null` for that reading.

### Check a sharp consonant against bypass

Use a new folder for this trial. It requires responsive Space with at least one return and a planned de-esser. If the analysis skipped de-essing, the command stops without adding an insert.

```powershell
node scripts/preview.cjs --meek .\target\debug\meek.exe --profile .\reaper-test\reaper.ini --vocal .\vocal.wav --inst .\instrumental.flac --out .\consonants --space --responsive --trial-bypass=de_essing
```

The helper checks the 5 ms ramps to and from the planned Wet and bypasses only the de-essing ReaComp in `session/Trial.rpp`. The original is `session/Space.rpp`. Both keep the same automation, leveling and returns. Wait for `trial/verified.json` before using the result.

High-frequency noise between close syllables can trigger de-essing. In a short pause, a few milliseconds of timing can change which sounds AA selects. If consonants sound too soft, compare the same words in `session/Trial.rpp` or bypass only the de-essing ReaComp on the vocal track.

Read `trial/listen.txt` and run `trial/listen/Compare.lua` in a new empty project tab. The helper selects the largest absolute change in direct vocal level among the treated intervals. The randomized full mixes are matched within 0.2 LU during playback. Listen through the word with its backing. Does the edge soften while the consonant stays intelligible? If a take sounds dull or lisps, mark that on the [listening card](../qa/prepare-ab.md). A tie is useful.

Under `comparison.deess_check`, each event gives its start and exclusive end at 48 kHz. A positive `reduction_db` means the enabled version was quieter over that interval. The direct vocal must match bypass sample for sample everywhere else. Room and echo can carry a difference beyond the consonant, so the helper reports the largest outside difference separately for the wet vocal. A null wet reduction means at least one side of the window was silent. These measurements cannot establish which version sounds clearer.

Each direct event also reports `peak_5ms`. Its `start_frame` marks the loudest 5 ms of broadband stereo RMS in the bypassed vocal over the original consonant cue, including its dry edges. Its `reduction_db` compares those same 240 frames with de-essing enabled. The `position` is `before` or `after` for a dry window, `rise` or `fall` for any overlap with that ramp, and `full` for the Wet plateau. An unchanged peak can accompany a quieter interval. The measurement is `null` if the cue timing is missing or ambiguous or either window is silent. It does not change the listening excerpt.

### Try less room or echo

If a pause sounds washed out, try lowering the room send. If a repeat competes with the next word, try lowering the echo instead. Use the [offscreen setup](#print-a-fresh-aa-session-offscreen) and one new output folder per attempt.

```powershell
node scripts/preview.cjs --meek .\target\debug\meek.exe --profile .\reaper-test\reaper.ini --vocal .\vocal.wav --inst .\instrumental.flac --out .\less-room --space --trial-send=room
```

For echo, substitute `--trial-send=echo` and a fresh destination. Use the same tempo and other processing flags as the mix you want to compare. The selected send must exist. AA will never add a missing return to make the trial possible. Choose just one trial flag. Leave off `--neutral`, `--trial-section` and `--trial-vocal-db`.

The helper lowers the selected post-fader send by 3 dB in `session/Trial.rpp`. Check `original_send_db`, `trial_send_db` and `send_check` in the comparison in `trial/verified.json`. The original `session/Space.rpp` and its plan stay intact. The files in `trial/send-check` are measurement copies.

[Compare at matched loudness](../qa/prepare-ab.md#prepare-a-blind-passage) through a pause and the next phrase, then listen in mono. Keep the lower send only if the words become clearer and the vocal still fits the backing. On a tie or failed check, keep the original.

For a verified send trial, open `trial/listen.txt`. It gives a playback start for each available cue and reports the original selected return and full mix in stereo and mono. A pause covers 100 ms after a line. A phrase entry covers 80 ms at the start of a new one. Either can be absent. Both describe the send you changed, even when you check echo during a pause.

**During singing**, compare a word and the tail that follows it. The notes also show the original selected return relative to the direct vocal across the whole print. AA subtracts the vocal with that return muted from the original wet vocal, keeping the other send unchanged. The median describes the level of that return during vocal activity. It is separate from the send setting and the change in the full mix.

In `trial/verified.json`, `comparison.send_check.active_vocal` gives the active and complete block counts. A complete 100 ms block qualifies when the stereo direct vocal reaches −60 dBFS and is within 30 dB of its loudest complete block. Using the direct vocal alone keeps quiet returns in the comparison and gives stereo and mono the same times.

`stereo.median_db` and `mono.median_db` summarize the per-block return-to-direct power ratios in dB. Mono averages left and right before squaring. Fewer than five active blocks, silence at the median or strong cancellation in even one active block can make a reading unavailable (`null` with a `reason`). A failed mono fold leaves a valid stereo reading intact.

**Mix level change** compares the RMS levels of the two full mixes in dB. **Difference signal** measures the RMS level in dBFS of trial minus original. The sound can change while the two overall levels stay close. The readings cannot tell you whether the change sounds better. Silent signals have no finite dBFS value. A level comparison involving silence is unavailable.

For the unrounded measurements see `comparison.send_check.cues` in `trial/verified.json`. The bounds use 48 kHz frames with an exclusive end. `return_dbfs` measures the original selected return by subtracting the vocal with that return muted. `mix_dbfs` measures the original full mix. `mix_change_db` and `difference_dbfs` describe the change. Undefined readings are `null`. Mono uses the average of left and right before measuring power.

### Try one suggested section

If a line gets buried or jumps forward only when the backing changes, inspect the suggestions first. Use the same files and effect flags for inspection and preview. Plain `prepare --inspect` numbers the first three suggestions. To list every suggestion in order, run the following commands.

```powershell
$report = .\target\debug\meek.exe prepare --vocal .\vocal.wav --inst .\instrumental.flac --inspect --json | ConvertFrom-Json
$report.sections | Format-Table @{Name='Start (s)';Expression={$_.start / 48000}}, @{Name='End (s)';Expression={$_.end / 48000}}, audition_db
```

Count from 1 in the displayed order, the same order as `sections` in `report.json`. Do not reorder the table before choosing. If the list is empty, skip the trial. For the first suggestion, run the isolated Windows helper above with a fresh destination.

```powershell
node scripts/preview.cjs --meek .\target\debug\meek.exe --profile .\reaper-test\reaper.ini --vocal .\vocal.wav --inst .\instrumental.flac --out .\section-pass --trial-section=1
```

Use one positive section number. You can include `--foundation`, `--responsive` or `--space`. For example, on a song at 120 BPM, add `--space --bpm 120` to both commands to hear the adjustment with any planned room and echo. Omit `--bpm` when the tempo is unknown. Leave off `--trial-vocal-db` and `--neutral`.

The helper keeps the original and writes `session/Trial.rpp`. It applies the suggested change (a cut of up to 1.50 dB, or a lift of up to 9 dB for a sustained vocal drop and 1.50 dB otherwise) on the vocal's regular post-FX Volume envelope. Both 600 ms ramps fall inside the section. The original fader trim and pre-FX rides stay in place. The first print stays in the output folder. The alternative prints go in `trial`. Check `comparison` in `trial/verified.json` for `section_number`, `start_frame`, `end_frame`, `ramp_frames`, `change_db` and `rollback_project`. Listening remains pending.

With a Space project, the vocal move also changes what reaches ReaVerbate and ReaDelay. A word can still echo after the fader returns to its original level. The helper makes three extra renders to [check both the direct vocal and its decay](../qa/stock.md#verify-a-single-section-trial). In `comparison.return_check`, divide `tail_frames` by 48000 for the time from the end of the section to the last measured difference above 0.00001. This does not tell you whether you can hear it. If AA skips the returns, it checks the direct vocal alone.

Keep the verification files private. The WAVs under `trial/return-check`, `session/section-difference.wav` and `session/ReturnCheck.rpp` are for measurement only. Edit `session/Trial.rpp` or reopen the original named in `rollback_project`.

[Compare at matched loudness](../qa/prepare-ab.md#prepare-a-blind-passage) with a few seconds on either side. Listen for clearer words, a natural transition and any exposed breaths or lost emphasis. Check whether a louder echo covers the next word. On a tie, damage or a failed check, discard the trial and reopen the original project in `session`.

### Try a single vocal fader change

If words disappear against the backing in several sections, try adding `--trial-vocal-db=0.5` to the [original preview command](#print-a-fresh-aa-session-offscreen) without `--trial-section`. For a lead that sits too far forward, try `--trial-vocal-db=-0.5`. Use one change from 0.10 to 1.00 dB in either direction, within the existing fader and relative gain limits. Leave the flag off for a neutral print or when only one phrase needs help.

The preview helper requires matching envelope, effect and media checks on the reopened original before rendering. Use the CLI and preview script from the same checkout. The helper checks and saves the first mix before making a separate `session/Trial.rpp`. It reopens the copy and verifies that only the vocal fader changed. Any post-fader room and echo follow that move. Use the trial only if `trial/verified.json` passes. Its comparison lists the original and revised gains and the project to reopen if you prefer the original. The plan and first project stay intact.

For an output folder named `first-pass`, compare the two prints over seconds 30–50 like this. Adjust both boundaries in 48 kHz frames to fit your song.

```sh
node scripts/compare.cjs first-pass/mix.wav first-pass/trial/mix.wav listen 1440000 2400000
```

[Listen at matched loudness](../qa/prepare-ab.md#prepare-a-blind-passage) to the weak line and a line you already like. Keep the copy only if the words improve without pushing an exposed line or its ambience too far forward. On a tie, new damage or a failed check, keep the original. A passing render leaves the listening decision pending. No further adjustment runs automatically.

### If the importer stops

Stop playback and start with an empty, unsaved project. If setup fails after import begins, AA attempts to mute the imported tracks and bypass all effects. Read the error before closing the tab. For an optional diagnostic, run Snapshot.lua in that tab. If the AA tracks were created, `retained --text` can report why import stopped and whether the tracks still appear muted with all effects bypassed. A stopped import supplies no retained decisions. Discard a partial import without saving. Check the indicated plugin or parameter, then retry in a new empty tab. For a gain-only session use Open Meek.lua. Always start a new processing chain with the dry vocal. A wet print already contains the vocal processing and returns.
