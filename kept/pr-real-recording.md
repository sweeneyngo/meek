Test real recordings every week

Until now, every test that runs by itself used made-up songs. Now meek also has to find the mix in real recordings: 27 singers over a real song, mixed in four known ways, as lossless files and as mp3s. GitHub does this every Monday and Thursday, and on every pull request that changes core. It fails when a number in its table gets worse, or when meek goes silent where it says something today. meek and its page don't change.

**What it shows today,** at worst over the four mixes:

| | lossless | lossless, loud | mp3 and lossless | two mp3s |
|---|---|---|---|---|
| music left over | -30.8 dB | -31.7 dB | -26.8 dB | -19.1 dB |
| the reverb is off by (3 dB is close enough) | 0.1 dB | 0.4 dB | 3.5 dB | 8.5 dB |
| readings left out, of 48 in all | 2 | 6 | 10 | 14 |

Both kinds with mp3s are mastered loud too. [How far to trust it](https://github.com/sweeneyngo/meek/blob/real-recording/docs/guides/trust.md#real-recordings-every-week) has all 17 rows, both licenses, and where the recordings come from. It also says why 16-bit files are not in the table: from those, meek read the reverb up to 11 dB off.

**For whoever reads the code**
- `./scripts/recordings.sh` shows the new numbers beside the limits. `./scripts/recordings.sh set` lists what got worse and what got better, and makes the new numbers the limits. That is for changes that are meant to move them (#44, #59, #45, #5). It takes about two minutes and 7 GB of memory, and fetches 67 MB the first time.
- The limits are the table in `trust.md` and nothing else. A number may be worse by the room at the end of its row. That is the most that a number came out differently between two computers. `trust.md` says how to measure it again.
- Only the worst of the four mixes counts. One that gets worse and still isn't the worst goes unnoticed.
- A number that turns into a dash fails, and so does a dash that turns into a number. That only works if no mix is near the 16 dB of reverb where meek goes silent, so how loud each mix is was chosen for that. The next change to core can move a mix there. Then its loudness in `SONGS` has to move too.
- The right answer is what meek reads in the voice alone, as in `oracle.rs`. So the test shows what the music and the files do to a reading, not a reading that is wrong for any voice.
- `crates/cli/tests/recordings.rs` is the test. Reading and writing files and the chain of the mix came out of `oracle.rs` into `crates/cli/tests/mixing/mod.rs`, and both use them.
- The limiter in there is new. The gain of the old one jumped every millisecond, and meek heard that in the rests. So the loud files of `oracle.rs` come out differently now, and `trust.md` says that its two loud rows are from the old one.
- **A choice:** it also runs on pull requests that change `crates/core/src/**`. That is about three minutes for each push, and `master` doesn't wait for it. Without it, #44, #59, #45 and #5 would only be judged after they are merged. To undo it, take the first line under `paths:` out of `recordings.yml`.
- A download has to fit its checksum in `scripts/recordings.tsv`, and stays in GitHub's cache. When a site is down or a file has changed, the run says "Not a mistake in meek" and why.
- No recording gets into the code, onto the site or into a file that a run keeps.
- It runs on two days because GitHub throws a cache away that nobody has used for seven days. It also runs by hand.
- GitHub stops it after 60 days without a change to the repo. `trust.md` says where to start it again.

**How it was checked**
- Every step of the workflow ran on GitHub, on a trial branch: in 3 min 21 s from an empty cache, and in 2 to 3 minutes with the recordings in it. Those runs were red, because the rooms in the table were still the old ones.
- On ten of GitHub's machines and one more, every number stays within its room: Linux with AMD, Intel and ARM processors, Macs with an M1 and with Intel, and six versions of ffmpeg from 4.2 to 8.0. On none of them does a reading come or go with the computer, and every mix is at least 1.2 dB away from where meek goes silent. The rooms were measured in these same runs, and put in afterwards. GitHub hasn't run it with them yet, so this pull request's own run is the first.
- Run twice on the same computer, each time from no recordings at all, it passes with the same numbers, in about a minute and a half and with 6.5 GB of memory.
- What `/verify` asks for passes: all tests, clippy, the page, the guides in Chrome, and the demo song, whose reports are the same as with `master`. That and the two runs were one commit before the last, which only changes one room in `trust.md`.
- Of 23 things broken on purpose in core, 17 break the table, such as the off-vocal laid one sample beside the song, its gain not followed from moment to moment, the music taken out 1 dB too loud above 8 kHz, lines that end too early, and no delay read when the music left over is near. One had no effect: the music taken out 1 dB too loud everywhere, because the gain per moment makes up for it. The other five are wrong in the same way for any voice, the right answer too. Core's own tests notice those, and all five are in `scripts/mutants.tsv`.
- With a wrong address, a changed file, a damaged list, or a site that answers and sends nothing, it says in a sentence what is wrong, here and on GitHub. It gives up on a silent site within three minutes. No network, a download that breaks off, no `unzip`, an ffmpeg that can't write mp3s, and Ctrl-C were tried on an earlier version of the script, and not again.
- The test by hand still runs, tried on this test's recordings. Its six files that don't go through the limiter are the same as before, byte for byte. meek now reads the loud lossless one much better: the tone is 0.14 dB off instead of 0.97, and the width 0.1 dB instead of 1.4.

**Not checked**
- The schedule and the button to run it by hand. Both only work once the workflow is on `master`.
- The two loud rows of the test by hand, with the new limiter. That needs the files of Snow Halation.
- A computer that the room wasn't measured on. If a run is just over a limit and nothing in meek has changed, look at the room first.
- Windows.

**After the merge:** GitHub emails a failed scheduled run to the account that last changed its schedule ([GitHub's words, quoted here](https://github.com/orgs/community/discussions/18039)), and the commit here isn't by yours. If you want those emails, press **Disable workflow** and then **Enable workflow** once on [its page](https://github.com/sweeneyngo/meek/actions/workflows/recordings.yml).

Closes #43
