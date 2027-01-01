# The whole of mixing, and where AA fits

This page lists the jobs a mix engineer does on a vocal cover. For each one it says what the word means, how it can be measured and who should decide. It exists so that a gap in AA is a decision on the roadmap and never a surprise. The research and tests behind it are in [what we know about each mixing tool](mixing-evidence.md).

## Three kinds of decision

- **Objective.** It can be measured, and finished records agree closely enough to give a target. AA should do it by an explicit rule.
- **Style.** It can be measured, but good records differ widely or the reason for a reading is unclear. AA can show the range and offer choices. The mixer picks.
- **Creative.** There is no right answer to measure. AA can carry out a request, but should never make the choice by itself.

A rule should aim for a result, not a setting. In a [study of eight engineers mixing eight songs](https://archives.ismir.net/ismir2014/paper/000293.pdf), processing amounts varied more between engineers than between songs, while most finished results varied more between songs than between engineers. Lead vocal level was among the closest agreements, at 2.7 LU below the whole mix, give or take 1.6.

AA 1.1 followed this only in part. It chose level and EQ from the dry voice and never measured the finished mix. AA 1.2 predicts that mix, corrects level, tone and dryness, and measures again. AA 1.3 does the same for S sounds. The kind of reverb and echo is still fixed.

## The map

Status: **done**, **partly**, **missing**. "Tested" means the measure was tried on the records in this repository's private evaluation set. "Untested" means it is a proposal.

| Job | What it means | How to measure it | Kind | AA today |
|---|---|---|---|---|
| Vocal level | How far the voice sits from the backing | K-weighted voice minus backing, tested | Objective | Done |
| Level through the song | The voice keeps its place as the backing changes | The same over four seconds, tested | Objective | Done |
| Even phrases | Loud and soft lines sit closer together | Level of each phrase against the usual one, tested on ten songs | Objective | Done, 0.3 dB back per dB, up to 4 dB, before leveling |
| Words stay clear | The backing does not hide syllables | Short-time intelligibility, tested but weak for singing | Objective | Done, with a small lift |
| Brightness and boom | Balance of highs and lows against the low mids | Band levels, tested | Objective | Done |
| Harsh S sounds | S sounds jump out | 5 to 10 kHz peaks against voice level, tested | Objective | Yes, from the finished mix. 3 or 6 dB, then less high shelf |
| Mud and resonance | A build-up or ring that clouds the voice | Shared band energy, narrow peaks that stay put | Objective | Partly. Fixed rule for mud, a note for ringing |
| Dryness | How much space surrounds the voice | How fast it fades after loud moments, tested | Objective | Done, up to a limit from a listening study |
| Steadiness and thickness | Words stay full and even | Loudness Dynamic Range (LDR), published and tested | Objective | Reported against records |
| Punch | The start of a word hits harder than its body | First 40 ms against the following 80 to 220 ms, tested | Objective | Lands near records without aiming for it |
| Room for the voice | The backing gives way where the voice needs space | Overlap by band and time, untested | Objective | Missing |
| Clicks, breaths, noise | Faults in the recording | Short bursts and noise floor, untested | Objective | Missing |
| Timing and tuning | Notes land where intended | Onsets and pitch against the score, untested | Style | Missing. Belongs before the mix |
| Reverb length and size | A small room or a long hall | Late fade, untested. A record blends reverb and echo | Style | Fixed choice |
| Echo time and repeats | A slap, or repeats in tempo | Repeats at tempo intervals, untested on records | Style | Fixed choice |
| Width | How far the voice spreads left and right | Side against middle level, tested | Style | Narrow. See below |
| Doubles and harmonies | How far extra voices sit behind and beside the lead | Level and pan of each part, untested | Style | Missing. One lead only |
| Section contrast | The chorus feels bigger than the verse | Level of the voice and fade of its tail against the backing, tested on 22 songs | Style | Level follows the backing as an engineer's did, 0.16 dB per dB against 0.15. Space and width stay put: neither that engineer nor 12 records changed space in a common direction |
| Colour, warmth, grit | Saturation adds overtones that were not recorded | Distortion and roughness AA adds. A record cannot show how much it used, tested | Creative | Missing |
| Delay throws, filters, telephone voice, stutters | An effect for one moment | None | Creative | Missing |
| Deliberately loud, buried or crushed vocals | A chosen character | Only how far it strays from records | Creative | Reported, never chosen |

Compression, EQ and saturation are tools, not jobs. Compression alone serves level, thickness, punch and colour. Each job needs its own measure, or one tool gets judged by the wrong one. AA 1.1 made that mistake: it used compression for loud words and checked nothing else.

## What the tests found

Measured on 140 record excerpts from 34 artists and on AA 1.1's finished vocals for 19 songs.

| Measure | Dry | AA 1.1 | Middle of records | Middle 80% | AA against the middle |
|---|---|---|---|---|---|
| Punch, dB | -7.0 | -3.7 | -3.4 | -7.2 to -0.5 | Below on 10 of 19 |
| LDR, dB. Less is steadier | 5.2 | 4.8 | 5.1 | 3.4 to 7.5 | Inside the range on 17 of 19 |
| Side against middle, dB | – | -21.9 | -16.0 | -25.1 to -8.0 | Narrower on 19 of 19 |

- **Punch is not missing.** AA already lands near the records. Compression for its own sake is not justified by this measure.
- **Thickness is not a gap.** An early measure said it was, but that measure reacted to reverb. A published one that ignores reverb puts AA near the middle of the records.
- **Width needs care.** AA is narrower every time, but voices separated from records can include doubles and harmonies. Width must not become an automatic target until those are told apart. In one [listening study](https://joshreiss.github.io/documents/2015/DeMan%20Reiss%20-%20AES138.pdf), wider whole mixes were liked slightly less.
- **Colour has no target.** Saturation changed the crest of a voice in 19 of 19 tests, but so did EQ, and records vary for many other reasons. The measure built for overtones barely moved. A finished record cannot say how much was added.

Limits of these tests: record voices come from a separator. On 12 mixes with a known voice it shifted punch by 0.4 dB, LDR by 0.1 dB and width by 0.8 dB in a typical case, but by as much as 2.4, 0.3 and 8.6 dB in the worst. The punch measure is simpler than [published models](https://pure.hud.ac.uk/en/publications/a-perceptual-model-of-punch-based-on-weighted-transient-loudness/) fitted to listening tests, and it also reacts to brightness. No listener has checked any of these numbers.

## How far to trust each measure

| Measure | Confidence | Why |
|---|---|---|
| Level | High | Standard loudness, and studies and records agree. The target depends on genre |
| Steadiness (LDR) | High to medium | Published, matched listeners best of six, and passed AA's tests |
| Brightness and boom | High as a measurement, medium as a target | Studies support a common spectrum. The bands and limits are AA's own |
| Dryness | Medium | Studies support a range. AA's fade speed is its own measure |
| Punch | Medium to low | AA's is simpler than the [published model](https://pure.hud.ac.uk/en/publications/a-perceptual-model-of-punch-based-on-weighted-transient-loudness/), whose formula was not available |
| Clarity | Low to medium | Built for speech. The closest singing version agreed weakly with listeners |
| Sibilance | Low to medium | One small student listening test, not read yet |

Records give AA a range to stay inside, not a middle to hit.

## What 1.2 does

1. **Checks the result.** It predicts the finished mix, corrects level, tone and dryness within limits and measures again.
2. **Dryness.** Room rises toward the middle of records and stops at the reverb loudness listeners preferred. It gives room back when words lose clarity.
3. **Compression from the signal.** Attack and release follow how spiky the voice is, as published. On the 8 evaluation songs that use this compressor, steadiness changed by less than 0.1 dB, so expect no large difference.
4. **Honest reports.** The report lists what is in range, how sure AA is and what it never checked.

[How the finished mix is predicted](../qa/finished-mix.md) has the accuracy tests.

Adopt a published measure wherever one can be reproduced. Drop AA's own when it fails a known-answer test.

## After 1.2

- **Objective:** room for the voice in the backing, stronger compression for uneven voices, chosen from the finished mix, a better clarity measure, level by genre, clicks and noise.
- **Style:** reverb length, echo, width, doubles and section contrast, offered as options with the range records use.
- **On request only:** colour, aggressive compression and one-off effects.
