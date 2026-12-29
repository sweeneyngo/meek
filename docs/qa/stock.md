# Verify saved settings and edits in REAPER

This integration check uses generated tones and a disposable project. It tests host behavior independently of the AA planner. The settings below are test values, not recommendations. Use a separate English REAPER profile. Stop playback and keep monitoring down.

## Reproduce the two-track fixture

In an empty temporary directory outside the checkout, use FFmpeg and the current CLI. These commands work in PowerShell and Bash.

```sh
ffmpeg -n -v error -f lavfi -i 'aevalsrc=0.08*sin(2*PI*250*t)*gt(t\,0.4)*(1+2*between(t\,1.2\,1.4)):s=44100:d=3' vocal.wav
ffmpeg -n -v error -f lavfi -i 'aevalsrc=0.1*sin(2*PI*500*t)|0.1*sin(2*PI*500*t):s=48000:d=4' bed.flac
meek prepare --vocal vocal.wav --inst bed.flac --out fixture
```

1. Run the generated importer once in a blank project, then close the project. Inside the fixture folder, copy Meek.rpp to AA-stock-test.rpp. Copy [check-stock.lua](../../scripts/check-stock.lua) beside it.
2. Open AA-stock-test.rpp and run that copy of the script. It expects the fixture's two tracks, local media, gains and five pre-FX points. It inserts ReaEQ and ReaComp, checks the exact parameter labels, searches normalized values using the displayed numbers and saves AA-stock-saved.rpp. If a check fails, discard the disposable project without saving and start fresh.
3. Close the project, move the whole folder and open AA-stock-saved.rpp. Load the script from the moved folder. It now checks the saved settings without setting them again. Compare configured.txt and reopened.txt. Check media hashes and the saved project hash before and after readback.

## Observed on Windows, English REAPER 7.76 x64

| Effect and state | Parameter | Display | Normalized readback |
| --- | --- | --- | --- |
| ReaEQ active | Band 2 frequency | 420 Hz | 0.33993530 |
| ReaEQ active | Band 2 gain | −2 dB | 0.39843750 |
| ReaEQ active | Band 2 bandwidth | 1.5 octaves | 0.37500000 |
| ReaComp bypassed | Threshold | −18 dB | 0.06298828 |
| ReaComp bypassed | Ratio | 2.5 to 1 | 0.01513672 |
| ReaComp bypassed | Attack | 18 ms | 0.03601074 |
| ReaComp bypassed | Release | 125 ms | 0.02490234 |

The configured and relocated readings matched. Both media hashes and the project hash during readback stayed unchanged. The vocal was +2.14 dB and backing 0 dB. The active pre-FX envelope had unity at 0 and 1.20 s, −3 dB at 1.22 and 1.39 s, then unity at 1.41 s. Tolerances were one sample at 48 kHz and 0.01 dB.

Normalized values are observations at single settings. The display rounds values. Verify the mapping on the target host and across the supported range before enabling processing. The check does not establish audible improvement, compression behavior, other plugin editions or other languages.

## Snapshot controls

In the relocated project, run Snapshot.lua twice. Compare the saved bytes and project state. Rename the vocal and swap the two effects, snapshot again, then remove the first effect, reset the vocal fader to unity and move one −3 dB point to −2 dB. Take another snapshot. Test duplicate and absent vocal identifiers on disposable copies only. Use `meek retained --bundle fixture --snapshot fixture/snapshot-1.json --text` with the actual folder and snapshot numbers.

Repeated snapshots matched byte for byte. The ordered effect IDs and enabled states followed the reorder and deletion. Renaming preserved the match. Resetting the fader reported removed and moving the point reported adjusted. Duplicate and absent vocal IDs produced unknown for that role. Snapshot capture left the project state change count, dirty flag and saved project bytes unchanged. The CLI compares gain decisions only. Effect IDs and enabled states remain in the snapshot for inspection.
