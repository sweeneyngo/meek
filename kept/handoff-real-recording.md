# Handoff: issue 43, a weekly test on real recordings
**Last commit:** `real-recording` at `b72bc36`, pushed, nothing left over, from `master` at `d3826d1`. No pull request is open. Its text is `pr-real-recording.md` and belongs to this commit.
**The review, point by point** (all 11 were so, and all are fixed):
1. The limiter (`crates/cli/tests/mixing/mod.rs`) has a smooth gain now, and gives nearly the same numbers as ffmpeg's own. `trust.md` says that the two loud rows of the test by hand are from the old one. The song for them (Snow Halation) isn't here.
2. A number that becomes a dash fails, and a dash that becomes a number too, each in its own words. Then one mix failed on an M1 Mac without a change in meek, because it sat at meek's 16 dB edge. So I also changed how loud the four mixes are (`SONGS` in `recordings.rs`).
3. `set` lists what got worse. 4, 5, 7: `trust.md` says that both mp3 columns are loud masters, that only the worst mix counts, and how to measure the rooms. 6: new row "lines that end elsewhere".
4. 8: a damaged list stops the run. 9: a silent site is given up after 165 s. 10: runs on `crates/core/src/**` too, as a choice with its cost. 11: the help works from any folder.
**The table and the rooms are final.** Fourteen runs (ten GitHub machines, four here) all fit them, by `try-table.py judge` on their logs. No reading comes or goes with the computer.
**Checks on `61f12db`** (same code, old rooms), on GitHub, run 51691171657: 10 computers; 23 breaks, of which 17 break the final table (not echo-any, gain-1db, lines-whole, micro, tone-of-reverb, width); 4 broken downloads, all stopped in plain words.
**Checks on `c3bd063`** (one room and nothing else is different in `b72bc36`): all of `/verify`'s "Every change", the demo song (same reports as `master`), the guides in Chrome, 18 tries of the script, twice from no recordings with the same numbers, and the test by hand. All passed. **On `b72bc36`:** only the table's quick test, `trust.mjs`, `map.mjs` and `ears.mjs`. All passed.
**Not run:** the workflow with the final rooms on GitHub. Nothing of mine is running there or here.
**Open, in this order:**
1. Open the pull request. Its own `recordings` run is the first with the final rooms and should be green. The tightest is evenness from mp3 and lossless, about 0.8 of 0.9.
2. `CLAUDE.md` and `.claude/` are untouched: the exception for the branch `recordings` is the coordinator's edit.
3. When #44 (`cleaner-original`) meets this: see how near its mixes are to 16 and 6 dB, then `./scripts/recordings.sh set`. At `7d12c4b`, on one machine, all stayed 1.3 dB or more away, but with the high voices at +0.5 dB, not the final +1. Not tried with `f4e75c5`.
4. After the merge: Disable and Enable the workflow once, so that its emails reach the owner. Then `try-real-recording` can go.
**To trip over:** ffmpeg 4.2 to 7.0 on Linux with AMD or Intel all give the same numbers. Ubuntu's 8.0, ARM and Macs differ, so one green computer proves little.
- `try-real-recording` (`46dc2e5`, never merge) has the trial and its scripts: `try-logs.sh <run>`, then `try-table.py rooms|judge`, `try-edges.py` and `try-bymix.py` on those logs. Its last commit says `[skip ci]`. The next push starts everything. An M1 Mac often isn't free: start that job again.
- `try-breaks.py` looks for exact lines of core and of `SONGS`, so it has to change with them. One run needs 7 GB of memory: don't run two at once.
- www.joshwoodward.com refuses scripts, and the Free Music Archive forbids direct links. The song only comes from the branch `recordings`. His `.flac` files are sold: never fetch them.
