# Compare private passages

Use Node 22 or later with FFmpeg and ffprobe. Start from a recording you have locally. Select a comparable passage of 1 to 300 seconds in each file. Times are seconds from the start. Match arrangement and vocal activity as well as the section label. Exclude long fades and unrelated intros.

```sh
node scripts/reference.cjs --library ./private add --file ./source.flac --id take01 --type master --section chorus --start 60 --end 80
node scripts/reference.cjs --library ./private list
node scripts/reference.cjs --library ./private inspect --id take01
node scripts/reference.cjs --library ./private compare --file ./trial/mix.wav --type master --section chorus --start 45 --end 65
node scripts/reference.cjs --library ./private remove --id take01
```

Use a private library outside version control. Choose **master** for a finished release, **personal** for a working mix and **estimate** for a separated source. Compare an estimated vocal only against similar vocals in its own library. The supported labels are verse, chorus, bridge and other. Local list and inspect show the IDs. Removal deletes the selected measurement and leaves the audio alone. The tool stores measurements and selection details in a versioned subdirectory. It does not retain audio or source filenames. Direct local paths are required. Links and parent traversal are refused.

The comparison omits IDs and paths. It reports each source category separately, filtered by section, with the number of examples, median and candidate minus median. An empty group provides no evidence. A single example describes that particular passage. No automatic mix adjustments are made. The two-file preparation workflow never reads this library.

## Interpreting version 1

The 250–500 Hz and 5–10 kHz measurements compare filtered RMS to full-band RMS, in dB. These filters have gradual slopes. Side level compares half the stereo difference to the full signal. A mono input has no side energy. The floor is −120 dB. Dynamics uses the 90th minus the 10th percentile of non-overlapping 100 ms block levels within 60 dB of the strongest block. Constant gain cancels from these measurements. The generated tests check a 6.02 dB change to within 0.1 dB.

A positive high-band difference could come from percussion. Check the instrumental alone at the same times before changing the vocal. Stereo width alone cannot establish reverb depth. Editing, arrangement, mastering and uncertain release versions can all change the results. Check any suggested change at [matched listening levels](../qa/prepare-ab.md).
