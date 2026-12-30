# Measuring CLI checks

The workflow runs all three jobs on every pull request. Keep that default when changed files are unknown. A clean checkout needs Rust, Node, Python, FFmpeg and ffprobe. The CLI builds without a frontend or REAPER installation. The mutation job copies the workspace sources, logo and two-track fixtures into a temporary directory. The regular test job runs the two-file decoder round trip. The fault job exercises run attribution with a fixed plan and locally hashed bytes, so it can run without downloading FFmpeg. No private recordings are needed.

| Change | test | breaks | site |
| --- | --- | --- | --- |
| Shared audio code or CLI | required | required | required |
| Instructions or examples | required | required | required |
| Other or unknown paths | required | required | required |

The fault job runs all named baseline tests together once per package on the clean copy. Every named test must pass before the first edit. It then plants one fault at a time, runs its exact test and restores the original bytes. Each fault must fail its named test. A compile failure or a missing test cannot satisfy that condition. With ten faults in two packages this takes 12 Cargo invocations instead of 20.

The main tests retain optimization level 1. The disposable fault checks use level 0 to reduce recompilation. Remove the step-level override to return to level 1 if timings or fault detection regress. Keep the complete suite on both paths.

## Baseline in seconds

Measure elapsed log time from the first to last timestamp of each successful job. Classify the Rust cache by the restore message. The fault job always starts with an empty target directory, even on a cache hit. Compare that job separately. Investigate focused checks over five minutes or warm runs over ten minutes. Examine installation, baseline compilation and each planted fault before changing coverage.

| Run | Rust cache | test | breaks |
| --- | --- | ---: | ---: |
| [52475347791](https://github.com/sweeneyngo/meek/actions/runs/52475347791) | miss | 149 | 145 |
| [52493289525](https://github.com/sweeneyngo/meek/actions/runs/52493289525) | hit | 120 | 277 |
| [52496204230](https://github.com/sweeneyngo/meek/actions/runs/52496204230) | hit | 120 | 601 |
| [52499928662](https://github.com/sweeneyngo/meek/actions/runs/52499928662) | hit | 115 | 338 |
| [52502788173](https://github.com/sweeneyngo/meek/actions/runs/52502788173) | hit | 135 | 269 |
| [52504819359](https://github.com/sweeneyngo/meek/actions/runs/52504819359) | hit | 153 | 275 |
| [52505874340](https://github.com/sweeneyngo/meek/actions/runs/52505874340) | hit | 128 | 265 |
| [52507377126](https://github.com/sweeneyngo/meek/actions/runs/52507377126) | hit | 141 | 300 |
| [52508783461](https://github.com/sweeneyngo/meek/actions/runs/52508783461) | hit | 163 | 886 |
| [52510155164](https://github.com/sweeneyngo/meek/actions/runs/52510155164) | hit | 131 | 408 |
| [52511330187](https://github.com/sweeneyngo/meek/actions/runs/52511330187) | hit | 173 | 279 |

Ten cache hits had median job times of 133 s for test and 289.5 s for breaks. The single cache miss used an earlier, smaller suite. It cannot isolate the cache effect. Two breaks jobs exceeded ten minutes. The slowest spent 571 s on FFmpeg setup. Setup is now bounded. The median time from starting the fault script to job completion was 260.5 s on the ten cache hits. Check new per-case timings against this baseline.
