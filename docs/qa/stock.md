# Verify saved settings and edits in REAPER

This integration check uses generated tones and a disposable project. It tests host behavior independently of the AA planner. The settings below are test values, not recommendations. Use a separate English REAPER profile. Stop playback and keep monitoring down.

## Gain recovery controls

Run `cargo test --locked -p meek-core --test aa recovery -- --nocapture`. The recovery-v1 fixture uses seed `0x154a2026` at 48 kHz. Its undamaged stereo channels swap sides in the backing, keeping energy equal. For a ±4.5 dB global fault, require residual error within 0.02 dB, allowing two hundredths of a dB for rounded settings. Keep the backing at unity. For a 200 ms jump of +9 dB, expect +6 dB on the central 120 ms within the same tolerance. The 3 dB cap limits damage to deliberate accents. Allow at most one 20 ms ramp per side outside the event and a mean absolute change below 0.05 dB across clean frames, even charging spill at full depth. The margin covers two ramps at the cap.

These are plan measurements. Verify printed audio separately and use listening trials for perceived improvement. Include a clean control and a neighboring-region check when adding a processor. Keep longer sweeps manual.

## Reproduce the two-track fixture

In an empty temporary directory outside the checkout, use FFmpeg and the current CLI. These commands work in PowerShell and Bash.

```sh
ffmpeg -n -v error -f lavfi -i 'aevalsrc=0.08*sin(2*PI*250*t)*gt(t\,0.4)*(1+2*between(t\,1.2\,1.4)):s=44100:d=3' vocal.wav
ffmpeg -n -v error -f lavfi -i 'aevalsrc=0.1*sin(2*PI*500*t)|0.1*sin(2*PI*500*t):s=48000:d=4' bed.flac
meek prepare --light --vocal vocal.wav --inst bed.flac --out fixture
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

Repeated snapshots matched byte for byte. The ordered effect IDs and enabled states followed the reorder and deletion. Renaming preserved the match. Resetting the fader reported removed and moving the point reported adjusted. Duplicate and absent vocal IDs produced unknown for that role. Snapshot capture left the project state change count, dirty flag and saved project bytes unchanged. That fixture covers gain decisions. Use a fresh Space project to verify native effects.

## Check three raw prints

Use a fresh directory and the same saved AA session. Disable master processing, normalization and dithering. Set one explicit time range from zero through the last decay, including trailing silence. Keep that range for all three stereo 48 kHz 32-bit floating-point WAV renders from the master. Use ordinary RIFF with IEEE float format tag 3. Keep faders, pan and automation unchanged.

1. Render the full mix.
2. Mute only Instrumental. Render the vocal including all returns.
3. Unmute Instrumental. Mute Vocal and both vocal returns if present. Render the backing. Restore the original mutes. Keep the prints outside the session.

```sh
meek verify-render --mix mix.wav --vocal vocal.wav --backing backing.wav
```

Exit zero requires equal nonzero lengths, finite samples, signal above 0.00001 in each file, all sample peaks below 1 and absolute mix minus summed stems at most 0.00001 per sample on both channels (-100 dBFS). This allows float rounding. The JSON includes linear sample peaks and RMS, zero-based first frame above that threshold on either channel, mix minus sum onset and RMS differences, first residual above tolerance and maximum errors overall and over the last second. Null indicates no crossing. Malformed files and failed checks return nonzero. Reports omit paths.

A pass checks consistency. Shared mistakes such as a trimmed decay, identical timing errors or the wrong fader on every print can pass. Check the saved controls and decay separately. This does not measure true peaks or listening quality. Nonlinear processing on the master or variable FX across renders can break summation. Never feed a processed print through the same chain again.

## Offscreen host regression

Run the [Windows preview setup](../guides/prepare.md#print-a-fresh-aa-session-offscreen) first. From the checkout use a new fixture directory.

```powershell
node scripts/check-preview.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-prints
```

The fixture generates a mono 48 kHz WAV with one jump and an asymmetric stereo FLAC. It checks unity, fader only, pre-FX envelope only and both. It also substitutes a wrong fader and requires host readback to reject it. With the fader enabled, the gain outside the ride must match `vocal_db` in `both/session/plan.json`. The [host check](../../scripts/check-preview.cjs) asserts the expected fader value before comparing samples. The ride alone cuts 3 dB on its plateau. For the two 20 ms ramps the test queries REAPER's Envelope_Evaluate and ScaleFromEnvelopeMode. Interpolating amplitudes directly would ignore REAPER's fader scaling.

On Windows REAPER 7.76 x64 the first vocal sample above 0.00001 was frame 19201 in all cases. Absolute plateau error was below 0.001 dB. Maximum residual was below 0.00001 including ramps and the last second. One-return and two-return stock FX trials separately passed host readback and stem summation. These checks establish timing and consistency. No listening preference is inferred.

CI runs `node --test scripts/preview.test.cjs` for project transformations and refusal cases, plus the Rust print tests for signal errors. Actual REAPER runs remain local.

## Check relative fader changes

Use the [isolated Windows profile](../guides/prepare.md#print-a-fresh-aa-session-offscreen) with English action names and a new folder.

```powershell
node scripts/check-faders.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-faders
```

The check imports two generated tones, reopens the project and takes 27 snapshots without playback. The initial difference and a shared −3 dB trim must each give zero change. Lifting the vocal by 0.5 dB must give +0.5 dB. The difference must disappear when the backing is muted or soloed and when a simulated transport reports playback. Restoring a stopped, unmuted state must recover it. A post-FX Volume envelope on the lead and a Mute envelope on the backing must each invalidate the corresponding reading. Snapshots 11 and 12 restore the +0.5 dB change, add a vocal pre-FX point and then insert stock ReaEQ on the backing. Check that [Other edits](../guides/prepare.md#what-else-changed-alongside-the-faders) identifies each addition while the fader difference stays at +0.5 dB.

Snapshots 13–20 compare live edits with the same edits after saving and reopening. Check the opposing item and take gains, track and take pans, pan automation, take envelopes, item mute and take ReaEQ on both tracks. The media changes should agree within the precision of the saved project. Splitting the vocal at 1.5 seconds makes its media reading unknown. Adding a second backing take makes both unknown. Reopening the untouched fader trial must restore both matches. The fader difference stays at +0.5 dB throughout these edits.

Snapshots 24 and 25 move the lead one sample later and trim one sample from its length. They also offset the backing by one sample and set its playback rate to 0.99. Snapshots 26 and 27 use the backing file on the lead track with the original placement. Check the five placement fields on both tracks before and after reopening. Only the changed properties should differ. No source paths should appear in the snapshots.

## Verify a single fader trial

Use the [same isolated Windows profile](../guides/prepare.md#print-a-fresh-aa-session-offscreen) and a fresh folder. The generated fixture deliberately exceeds the true peak limit on a copy. Keep failed prints out of playback.

```powershell
node scripts/check-trial.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-trial
```

The first run puts a short 12 kHz burst between sample peaks. The original measured −0.4 dBTP in REAPER 7.76 x64 prints checked with FFmpeg. Raising the lead by 1 dB left the mix sample peak at 0.7782 and raised the measured true peak to +0.6 dBTP. The raw summation check passed. The preview refused to write a trial receipt and preserved the verified original. The separate attenuation run starts from the same inputs and checks a 0.5 dB reduction. It must reproduce the original verification results before the trial.

For either direction the reopened trial must match the original snapshot apart from the fader. A passing trial also requires identical backing samples and absolute vocal error at most 0.00001 against the original vocal times the fader ratio, including returns. Separate generated room and echo checks at ±0.5 dB found maximum vocal errors below 0.00000001 in both directions. No listening judgment follows from these measurements.

## Verify one send trim

Run the [send audition](../guides/prepare.md#try-less-room-or-echo) controls on the isolated Windows profile.

```powershell
node scripts/check-send.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-send
```

Check room alone and echo with room, a nonzero vocal fader and a pre-FX ride. The first and revised direct vocal prints must be identical, as must the two backing prints. Subtract a copy with the chosen return muted from the original wet vocal. Multiply this contribution by `10^(-3/20) - 1` and compare against trial minus original through the entire decay. Require a measurable change and at most 0.00001 absolute error on either channel and their mono average. A match confirms the routing change. Clarity still needs listening.

## Verify a single section trial

Run the generated control with the [isolated Windows profile](../guides/prepare.md#print-a-fresh-aa-session-offscreen), English REAPER 7.76 x64 and a fresh destination.

```powershell
node scripts/check-section.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-section
```

Check the [selected suggestion](../guides/prepare.md#try-one-suggested-section) against `trial/verified.json`. On reopening `session/Trial.rpp`, the regular vocal Volume envelope must carry the suggested offset with 28,800-frame ramps inside both ends. Enabling this envelope can transfer the original trim into the first point. Verify that the helper restores the fader trim and preserves pre-FX rides. Reject extra edits.

Require a bit-identical backing and identical direct vocal samples outside the section. Inside, check the direct vocal against the original scaled by the reopened envelope, including both ramp curves. Check both mixes for true peaks below 0 dBTP. A failed trial must leave the verified original available. These checks do not establish a listening preference.

Use a separate destination for the two 28-second Space controls.

```powershell
node scripts/check-section-space.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-space-section
```

Both raise the vocal by 1.5 dB at 16–24 seconds. The first uses ReaVerbate alone. The second adds a tempo-based ReaDelay tap, nonzero fader trim and a pre-FX ride inside the section. Both should leave a measurable return after 24 seconds.

Mute the returns to get each direct vocal. Subtract the original from the trial and feed that difference through a fresh unity-gain track into the same stock returns at the same send levels. The difference already includes the inserts and rides. Applying them again invalidates the check. Reopen the verification project and compare this prediction, including its direct path, to the change in the two vocal prints with returns. Check every stereo sample through the five extra seconds. Require a bit-identical vocal before the section, peak absolute errors at most 0.00001 on both checks and an unchanged original project. Only the checked linear routing supports this test.

## Moved bundle check

Copy only the two media files, manifest, report, plan, Open Meek.lua, Snapshot.lua and saved Meek.rpp from the generated gain fixture into a different directory. Close the original first. Reopen the moved project and verify the resolved source paths point inside the new directory. Check both role IDs, source rates, channels, positions, lengths and envelope activation. Try importing again in the loaded project and in an empty tab with the existing .rpp. Both attempts should stop. Take two consecutive snapshots before making edits and run `meek retained` on the moved session.

Windows REAPER 7.76 x64 passed with the synthetic three-second mono and four-second stereo 48 kHz inputs. Both started at zero, played once at native speed with no fades and resolved locally. The +1.34 and 0 dB faders and five active pre-FX points survived relocation. Two snapshots matched byte for byte. Both repeated imports were refused and the eight original files were unchanged. The snapshot comparison classified both faders and the ride as kept.

## Native control readback

On Windows REAPER 7.76 x64, the initial Space snapshot confirmed ReaEQ, both ReaComp instances, ReaVerbate and ReaDelay. Bypass the EQ, change the leveling threshold and alter the room routing. Take another snapshot and compare with `meek retained --bundle cover --snapshot cover/snapshot-2.json --text`. The second run reported bypassed EQ, adjusted leveling and unavailable room routing. De-essing and echo stayed confirmed. Faders and rides were unchanged. This checks the captured settings only.

## Failed imports

On Windows run `node scripts/check-import.cjs path/to/meek.exe path/to/test/reaper.ini fresh-directory` with the dedicated offscreen test profile and FFmpeg. The test creates fresh tones and runs the generated Space importer with one REAPER API response changed at a time. It simulates a missing ReaDelay, an unexpected ReaEQ control name, a different filter type, a changed parameter mapping and a persistently incorrect bandwidth display. It also tries an occupied project without injecting an API failure. The temporary test harness saves its disposable state separately so REAPER can exit without prompting.

Windows REAPER 7.76 x64 caught all five injected failures, saved no Space project and left zero active effects with all newly imported tracks muted. A pre-existing test track stayed unmuted. A separate local test with a mismatched ReaComp threshold name also left zero active effects. These simulations do not require changing installed plugins.

## Import and print safeguards

The Windows 7.76 x64 failure checks also snapshot the failed project before and after deliberately re-enabling an insert. The five failed imports reported their cause and confirmed mute and bypass only on the first capture. The occupied-project branch left the original track unmuted. On a valid reopening, changing only the reported ReaEQ label at index 3 changed the stage from confirmed to unavailable. The snapshot suppresses values from that mismatched stage.

| Setting | Readback check |
| --- | --- |
| ReaEQ frequency, gain and width | Band 2 labels and displayed Hz, dB and octaves within 0.001 |
| ReaEQ filter | Physical slot 1, named type 8, enabled. EQ parameter API type 2, ordinal 0. Other bands neutral, high-pass off, global gain zero, Wet 100% and Delta normal. |
| ReaComp threshold, ratio, attack and release | Control labels and displayed dB, ratio and ms within 0.001 |
| Hipass and Lowpass | Up to 1 Hz of display rounding |
| Room and echo sends | Less than 0.01 dB error plus verified post-fader routing |

Run the offscreen preview regression to verify that renamed mix, vocal and backing WAVs cannot become fresh inputs. The marker is the top-level RIFF chunk `aaPr` with the 16-byte payload `meek-aa-print-v1`. It identifies files from the current helpers. Ordinary session media remain byte copies. On one local Space trial, all three marked prints passed summation, all three were refused by prepare, and subtracting each previous decoded print yielded zero peak residual.

## Measure the low-mid bell

Use a fresh directory and the isolated Windows profile. Pass `-` instead of the profile for planning checks only.

```powershell
node scripts/check-eq.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-eq
```

The generated lead steps through 16 half-second tones. A 1 kHz backing should leave the chain empty. Change the backing to 350 Hz and require one ReaEQ. Verify the reopened project, then bypass that insert in a disposable copy and reopen it. Compare the middle 400 ms of each tone at identical fader settings. Check that the backing matches its source at the planned gain and that bypass restores the vocal.

Windows REAPER 7.76 x64 displayed 350 Hz, −1.5 dB and 1.00 octave. Both 350 Hz windows measured −1.476 dB against bypass. Interpolation on a log-frequency axis put half the measured cut in dB at 247.44 and 494.89 Hz. This gives a width of 1.000 octave and a half-gain Q of about 1.41, calculated as 350 divided by the distance between the crossings in Hz. This estimate applies to the measured curve. Use the displayed bandwidth when reproducing the setting. The test allows 0.05 dB at the center and 0.05 octave in width.

If the displayed value disagrees during ReaEQ setup, the importer retries the search once. It still requires two matching reads within the same tolerance. One injected conflicting bandwidth value recovered. A persistently incorrect display stopped the import.

The reopened import test also disables the band alone, edits bandwidth to 1.50 octaves and bypasses the plugin or the track FX. It changes the reported type without renaming controls to isolate the shape check. Missing type information, an extra high-pass filter or an EQ envelope must prevent confirmation. To judge whether a cut helps, compare against a small fader change and bypass at matched loudness in the full mix. A static cut also affects clear passages.

## Check two bells together

This diagnostic adds a second native ReaEQ to a **generated test project only**. It checks how two cuts combine. AA leaves stationary peaks and persistent tones as listening cues. Neither cue writes a filter.

Use the same offscreen Windows setup and a fresh output directory. Allow several minutes for the sequential host runs. Pass `-` for the profile to check just the generated input and initial AA plan without starting REAPER.

```powershell
node scripts/check-bells.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-bells
```

The original 350 Hz bell stays in place. In separate copies the diagnostic adds one −1 dB bell with a displayed width of 0.25 octaves, first at 2,340 Hz and then at 375 Hz. The 375 Hz case deliberately overlaps the first bell to expose cumulative cuts. It is outside the whistle detector’s range.

For a second run, append `--edges` and choose a new output folder. This checks 1,000 and 4,500 Hz, the limits of AA’s search for fixed high tones. Neither mode accepts a correction from a user project.

For each frequency the diagnostic saves and reopens both bypassed, low only, narrow only, both enabled and low only again. It checks the two insert identities, controls and bypass states. It also tests whether nine deliberate setting changes fail verification, restoring each change before the next. Each state gets independent mix, vocal and backing prints with a sum, tail and true peak check. The backing must match across all states. Restoring the low bell alone must reproduce the original vocal print exactly.

Read each frequency folder’s `response.json` for the per-channel measurements. The diagnostic checks 41 half-second steps by default and 55 with `--edges`. It measures the inner 400 ms of each step. Its limits apply to these test frequencies.

- Each center must be within 0.05 dB of its setting. The combined response must agree with the sum of the individual dB changes within 0.025 dB. Allow at most 0.05 dB beyond the sum of the planned cut depths and no boost above 0.025 dB.
- At 375 Hz require at least 0.5 dB more attenuation than the deeper of the two planned cuts. Outside that overlap test the added bell may change the 350 Hz center by at most 0.05 dB. The 350 Hz bell may contribute up to 0.15 dB at 1,000 Hz and 0.05 dB at the higher centers.
- Interpolate crossings at half the measured dB cut on the narrow-only response. Require width within 0.04 octave of the display and a measured half-gain Q no higher than 8. Both distant endpoints must stay within 0.05 dB of bypass.

The scoring check requires the same −1 dB and 0.25 octave settings as the host test. Changing both a requested setting and its measured response does not qualify a different filter. These measurements verify the test chain only at the sampled frequencies on this host. Listen in context before deciding whether a cut would improve the voice.

## Measure leveling against bypass

Use the same isolated Windows preview setup and a fresh directory.

```powershell
node scripts/check-leveling.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-leveling
```

The test starts with a steady vocal tone and then four isolated short accents. Both must skip compression. The second control gets four pre-FX rides. A third adds four longer rises with 100 ms crests. It must keep exactly the same rides and add one leveling ReaComp with automatic makeup off. The test checks the enabled project, bypasses the insert on a disposable copy and reopens that copy to verify bypass.

The file `reduction.json` separates an ideal steady-state prediction from the measured difference in vocal RMS. The prediction uses the level above threshold before the track fader, multiplied by one minus the reciprocal of the ratio. Each comparison uses the last 30 ms of the crest, after the attack. Allow 0.25 dB error and less than 0.1 dB change on each quiet recovery and ridden plateau. Bypass must recover the fader and ride gains within 0.00001 absolute sample error outside ramps. The separate envelope test covers the ramps.

Windows REAPER 7.76 x64 measured 3.363 dB reduction against 3.407 dB predicted on each crest. The quiet and ridden windows had zero additional attenuation. Bypass error was below 0.000000002. This generated signal checks one compressor configuration. Keep compression optional until a matched listening trial covers real performances.

### Separate peaks beside a gain ride

Append `--boundary` to the leveling check and choose a new output directory. The shorter accent now crosses a one-second boundary. The longer rise lasts 400 ms at a constant peak amplitude of 0.12. Removing each full second touched by a ride would leave no evidence for compression. Require four independent peak windows out of eight, the same four rides as in the accent-only control, and no leveling on that control.

Check `listening_check` in `reduction.json` separately. The dry input drop and the two on-versus-bypass measurements use the exact 40 ms windows from the report. The first window ends at 0.500 s in the original fixture and 0.700 s in the boundary fixture. The second starts immediately afterward. The stronger crest should leave more than 2 dB of attenuation on that first soft sound, while the boundary fixture should leave less than 0.15 dB at the original level and less than 0.20 dB in the two quieter tests. The later quiet plateau must recover in both.

The final 30 ms of the longer rise are steady here. The measured reduction should be within 0.05 dB of the static prediction. In the original fixture the last 100 ms have a higher level than the rest of the rise. Its settled 30 ms reduction and the planner's 90th percentile estimate describe different parts of the signal.

### Quieter versions of the same performance

In place of `--boundary`, run `--quiet` and `--limit` in separate fresh directories. Each turns down both inputs and checks the same four peak windows, four gain rides, ratio of 1.95 to 1 and recovery timing. Pass `-` in place of the test profile to inspect only the plans. A host check requires the isolated REAPER profile.

| Generated case | Shared trim | Threshold | Predicted reduction | Measured reduction | Next 40 ms |
|---|---:|---:|---:|---:|---:|
| `--boundary` | 0 dB | −22.4 dB | 0.474 dB | 0.456 dB | 0.147 dB |
| `--quiet` | −14 dB | −36.4 dB | 0.474 dB | 0.474 dB | 0.157 dB |
| `--limit` | −14.55 dB | −37 dB | 0.499 dB | 0.488 dB | 0.165 dB |

These measurements used Windows REAPER 7.76 x64 with the responsive trial. The later quiet and ridden plateaus matched bypass. The two quieter tests also inspect a control at −14.6 dB. Its four crests remain detectable but the 85th percentile falls to about −36.03 dBFS. The control must keep the rides and omit the leveling insert and recovery cue. These checks do not establish a listener preference.

## Selective de-essing

Use the same isolated Windows test profile and a fresh output directory. Pass `-` in place of the profile to check planning only.

```powershell
node scripts/check-sibilance.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-sibilance
```

A generated lead contains six short 7 kHz bursts and one sustained tone at the same frequency and level as the strongest bursts. The responsive trial should select five bursts, skip the quietest one and keep the sustained tone unchanged. Separate controls check a steady tone, sustained brightness, two isolated bursts, a low multitone breath proxy and weak events. These signals test selectivity. They do not measure recognition of real consonants.

The offline `-` check also generates `gap.wav`. Only its three 7 kHz bursts should get a cue. A 760 ms harmonic vowel should get a brightness cue and stay dry. A 160 ms burst of 5–10 kHz noise at the same RMS has 120 ms of silence on each side. It gets no cue, because it could be a breath, but the full cut lowers it with the other three. On ten songs by a real singer, 2 of 674 marked sounds stood alone like this, both about as loud as a usual S.

Separate offline controls repeat three noise bursts in either the 5–10 kHz or 6.5–7.5 kHz band. With 60 ms of silence on each side, Wet should cover each burst center and stop before the adjacent voice. With 80 ms, all three should stay dry. Both checks also run with a 5 ms shift. Intermediate gaps are sensitive to timing. These fixtures cannot establish a general gap threshold or identify breaths.

For the six-burst lead, the reopened project on Windows REAPER 7.76 x64 confirmed all 21 Wet points. These S sounds stand out more than on most records, so they get the full cut at 2 to 1. The three moderate bursts fell by 6.23 dB and the two stronger ones by 8.27 dB. The sixth burst, sustained tone and every complete 10 ms block outside the selected cues showed zero RMS change against bypass. The peak absolute error between bypass and the fader-scaled input was below 0.000000004. Check real consonants against the backing before deciding how much processing to keep.

Repeat the command with a new folder and append `--quiet` to turn both generated inputs down 12 dB, or `--limit` to turn them down 15 dB. The test compares the selected intervals, Wet points and other controls to the original plan before opening REAPER. The proposed threshold should move from −39 dB to −51 dB and then to −54 dB. In all three versions, the five selected bursts should stay at the same times. Every direct vocal sample outside their Wet intervals must match bypass.

On isolated Windows REAPER 7.76 x64 the three moderate bursts measured 6.22–6.25 dB of attenuation across these runs and the two stronger bursts measured 8.27–8.29 dB. The weak burst and sustained tone showed zero attenuation. These results test preset translation and timing on generated signals. A louder copy of a weak burst should also stay unselected. See the [generated level controls](../../crates/core/tests/aa.rs).

### Check de-essing with the returns active

Reuse the untrimmed generated pair from the preceding check. Run this from the repository root with a new destination.

```powershell
node scripts/preview.cjs --meek .\target\debug\meek.exe --profile .\reaper-test\reaper.ini --vocal .\test-sibilance\series.wav --inst .\test-sibilance\bed.wav --out .\test-consonants --space --responsive --trial-bypass=de_essing
```

Check `trial/verified.json`. Require identical backing, five direct events and zero direct `outside_peak_difference`. Check that the weak burst and sustained tone remain outside every selected interval. The full mix includes a return, so changes can continue into its decay. Compare the complete intervals including the ramps separately from the plateau measurements above. A generated signal can verify routing and timing only.

## Check post-fader room and echo

Use a new directory and the isolated Windows test profile. For planning checks alone replace the profile argument with `-`.

```powershell
node scripts/check-space.cjs .\target\debug\meek.exe .\reaper-test\reaper.ini .\test-space
```

The generated lead contains eight 450 ms tones over a steady backing. At 40 BPM, a 750 ms repeat overlaps all seven later entries and the planner leaves out echo. At 120 BPM, a 250 ms repeat clears every entry and the planner offers a −18 dB room send and a −26 dB echo send.

The test verifies the reopened Space mix and then mutes the two sends separately and together in disposable copies. Subtract the direct signal to measure each return. Repeat with the vocal fader at half its original gain. Each return should fall 6.02 dB within 0.01 dB. A pre-fader send would fail this test. The test also changes tap volume and return gain and simulates an unexpected parameter count. Each case must prevent echo confirmation while leaving room confirmed. Check restoration after each change.

Windows REAPER 7.76 x64 produced these measurements in `returns.json`. The last audible sample cannot be determined from a threshold alone. The tail column uses the last sample at least 0.1% of the return's own peak, timed from the final dry tone ending. Mono change compares the power of the channel average with the mean of left and right power.

| Isolated return | Relative to direct | Onset after direct | Tail | Mono change | Fader change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Room | −27.92 dB | 50.85 ms | 344.06 ms | −1.21 dB | −6.02 dB |
| Echo | −25.61 dB | 250.04 ms | 251.65 ms | 0.00 dB | −6.02 dB |

The room used a 25 ms pre-delay. Its measured onset includes the reverb response. In the first 80 ms of the seven later entries, room measured −47.33 dB relative to the direct vocal. Echo had zero energy there, so its ratio is null. Both returns were silent in the last second. Muting both sends recovered the direct vocal exactly. Adding the isolated returns back differed from the enabled vocal by less than 0.000000004 at peak.

These checks establish signal behavior on generated tones. Listen for obscured words and distracting tails on real songs before deciding how much space to keep.
