# The checks

The workflow runs three jobs on every pull request. All are required.

| Job | What it proves |
| --- | --- |
| test | Formatting, lints, every Rust test and every Node test |
| breaks | Each planted fault makes its named test fail |
| site | The commands in the docs exist, and links between files work |

`breaks` copies the sources into a temporary folder. It runs every named test on the clean copy, then plants one fault at a time and restores the file. A compile failure or a missing test does not count as catching a fault. The faults are in `scripts/mutants.tsv`: file, original text, faulty text, what is broken, and the test, such as `cli/records::name`.

`test` uses optimization level 1 and `breaks` uses 0, which makes each rebuild shorter. Look into a check that takes more than five minutes, or a cached run over ten.

The tests use generated audio only. No private recordings are needed.

## Real singers

`./scripts/recordings.sh` mixes 27 public recordings of singers over a real song and checks how far off `reference` and `check` read them, against the limits in `tests/contracts/trust.txt`. It downloads 67 MB once and isn't part of the workflow.
