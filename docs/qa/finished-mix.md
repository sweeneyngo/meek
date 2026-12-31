# How close is the predicted mix?

AA never starts REAPER while it plans. To measure its finished mix it copies what REAPER's own effects do. The code is in `crates/core/src/prepare/render.rs`. The copy was fitted to REAPER 7.76 on Windows at 48 kHz.

## Accuracy

Each row compares the copy with a REAPER render of the same thing. Lower is closer, and -34 dB is about a 2% difference.

| Part | Test | Difference |
|---|---|---|
| ReaVerbate | One click through the room return, both channels | -74 dB |
| ReaDelay | One click at two delay times | -57 dB |
| ReaComp leveling | Steps in level, then a real voice | -56 and -41 dB of the change made |
| ReaComp de-essing | A real voice, fully wet | -40 dB of the change made |
| ReaEQ bells and shelves | Frequency response | 0.08 dB at worst |
| The whole chain | Two complete songs | -33 and -35 dB |

## Does correcting help?

Version 1.2 and version 1.1 were rendered in REAPER on 15 private evaluation songs and compared with finished records, [corrected for vocal separation](../decisions/mixing-evidence.md#what-separation-does-to-the-record-numbers). The miss is the typical distance from the middle of records.

| Reading | 1.1 | 1.2 | Songs closer in 1.2 |
|---|---|---|---|
| Dryness, fade in dB/s | 26.4 | 16.1 | 14 of 15 |
| Voice level, dB | 0.95 | 0.75 | 7 of 15 |
| Level evenness, dB | 1.34 | 1.18 | 11 of 15 |
| Presence, dB | 1.82 | 1.87 | 9 of 15 |
| Sibilance, dB | 1.83 | 1.90 | 8 of 15 |

Every reading is inside the range of records on at least 13 of the 15 songs, in both versions. Dryness is the clear gain. The rest moved little. Mixes are still drier than records because the reverb limit from the listening study comes first. The first version of the level step made level worse, because two honest ways to read level differ by up to 0.9 dB. AA now ignores the first 1 dB of an error.

The songs come from about 11 voices, all sung by software. Four other songs were dropped before these results, because their recordings were faulty or too short. No listener has judged the mixes.

## Limits

- Only two complete songs were compared, both with the same voice on left and right. A true stereo vocal is untested. The copy assumes the detectors hear the average of both sides.
- Another REAPER version could behave differently.
- The prediction reads sample peaks, not peaks between samples.
- A close prediction says nothing about whether the mix sounds good.

## Credit

ReaVerbate is based on Freeverb, written by Jezar at Dreampoint and released into the public domain. The room model follows its published structure with the version in [WDL](https://www.cockos.com/wdl/) by Cockos as reference. It is an altered version, written again in Rust and fitted to ReaVerbate's output.
