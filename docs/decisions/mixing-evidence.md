# What we know about each mixing tool

This is AA's knowledge base. For each tool it records what the tool does, what engineers use it for, how to measure the outcome, what research and records say, and the rule AA should follow. [The map of mixing](mixing-map.md) says which jobs AA takes on.

Evidence ranks in this order:

1. **Published studies**, best when listeners took part.
2. **Finished records**, measured the way a study did where possible.
3. **AA's own measures**, used only after they pass known-answer tests: they must react to the change they claim to detect and ignore the others.
4. **Common practice** from engineers and textbooks. It is a lead to test, not a rule.

[Sources behind AA's settings](sources.md) lists everything, including work that only informs AA. Each source is marked **read** (full text), **part** (some of the text, or a machine summary of it) or **abstract**.

## Level and riding

- **Does:** sets how loud the voice is, overall and from moment to moment.
- **Used for:** keeping the voice in front, making words even, lifting or holding back a section.
- **Measure:** weighted voice level against the backing.
- **Research:** eight engineers put the lead vocal 2.7 LU below the whole mix, give or take 1.6 ([read](https://archives.ismir.net/ismir2014/paper/000293.pdf)). In charting and award-nominated songs from 1990 to 2020 the voice averaged 2.7 dB above the backing in pop, 3.2 in rap, 0.2 in rock and 3.1 below in metal ([part](https://doi.org/10.1121/10.0017773)).
- **Records:** with that study's A-weighted measure, AA's records sit at 2.1 dB (middle 80%: -1.9 to 5.2). AA 1.1 sits at 1.2 dB, inside the range and a little low.
- **Phrases:** on ten songs by one real singer, an engineer took back 0.41 dB for every dB a phrase stood out, which cut the spread between phrases from 3.1 to 2.2 dB. AA 1.2 left it at 3.2. AA now gives back 0.3 dB per dB on the clip, up to 4 dB each way, and leveling takes back the rest. The spread lands at 1.9. With 0.4 it went further, to 1.7. That is one singer, one album and an unnamed mixer. Common vocal riders move up to 6 dB, and named engineers describe moves of 0.5 to 3 dB ([sources](sources.md)).
- **Still open:** inside a phrase the voice still swings more than the engineer's, 12.0 against 9.2 dB, after [earlier leveling](#compression). Two of those 10 songs stay above the range of records.
- **Rule:** automatic. Genre moves the target by several dB, so a rock song should not be held to a pop level.

## EQ

- **Does:** turns frequency ranges up or down.
- **Used for:** fixing boom, mud or harshness, adding presence and air, making room between parts, matching sections, and obvious effects such as a telephone voice.
- **Measure:** energy per band against a reference. Overlap with the backing by band and time.
- **Research:** engineers' finished mixes approached a common spectrum close to commercial recordings, though few boosts or cuts were shared ([read](https://archives.ismir.net/ismir2014/paper/000293.pdf)). Automatic EQ that reduces masking beat an amateur's mix and came close to a professional's, but existing masking measures predicted what people heard poorly ([abstract](https://aes2.org/publications/elibrary-page/?id=17637)).
- **Practice:** engineers usually lift presence at 2 to 4 kHz by up to 3 dB and air from 8 to 12 kHz. AA may lift 6 dB at 2.2 kHz and 12 dB from 4.5 kHz. The large moves match records because the evaluation voices start out dull, and [Watanabe](https://blog.onlive.studio/vocal-track-explain-watanabe-shojiro) did almost the same for a dull voice. The low shelf also lifts sibilance. The fixed cut at 350 Hz is doubtful, because three Japanese mixers lift that area. It should follow a measured build-up.
- **Rule:** automatic toward the spectrum of records, within limits. Making room in the backing needs a better masking measure first.

## Compression

- **Does:** turns down what passes a threshold. Attack and release set how fast.
- **Used for:** evening out words, thickness, more or less punch depending on attack, gluing layers, and an aggressive tone when driven hard. Blending a heavily compressed copy under the original adds body while keeping peaks.
- **Measure:** Loudness Dynamic Range (LDR), the gap between a fast and a slow loudness reading. It matched perceived fine dynamics best of six measures ([abstract](https://aes2.org/publications/elibrary-page/?id=17464), [formula read](https://dafx2020.mdw.ac.at/proceedings/papers/DAFx20in22_paper_21.pdf)).
- **Research:** most professionals in a survey said they compress mainly to steady an erratic level. When 15 people set ratio and threshold by ear they agreed more than the authors expected. The rule fitted to their choices gives four of the study's vocals ratios of about 1.8 to 2.3. Attack and release follow the signal: the spikier it is, the shorter both get. Mixes made this way matched or beat semi-professional ones ([read](https://joshreiss.github.io/documents/2015/Ma%202015%20-%20Intelligent%20Multitrack%20Compression.pdf)). On rock vocals, an aggressive sound followed distortion and ratio, not attack or release ([part](https://www.mdpi.com/2076-3417/10/7/2350)).
- **Records:** LDR is 5.1 dB (middle 80%: 3.4 to 7.5). AA 1.1 sits at 4.8. Its ratios of 1.5 to 2 agree with the study.
- **Practice:** settings recovered from 385 professional vocals centre on 3.3 to 1, and guides commonly go from 2 to 1 up to 4 to 1 ([sources](sources.md#settings-recovered-from-real-vocals)). Of [34 mixers](sources.md#how-34-mixers-treat-a-lead-vocal), 15 use two or more stages, usually a few dB each. AA's limit of 2 to 1 is a gentle start and has no support as a ceiling, and a light second stage fits better than one stronger stage. The evaluation voices are already as steady as records, so they cannot show whether more is needed. A real singer can: on ten songs the finished voice swung 14.0 dB, against 9.2 dB in an engineer's mixes and at most 13.1 dB on nine in ten records. Three settings were tried on those songs. Starting 2 to 1 compression about 5 dB earlier brought 9 of 10 into range, and 3 to 1 or a fast 4 to 1 stage brought no more, so AA starts earlier and keeps its ratio. Built in and played by REAPER, it lands at 12.0 dB with 8 of 10 in range, up from 5.
- **Rule:** automatic for steadiness, with LDR as the target range. Set attack and release from the signal instead of fixing them. Aggressive compression is a choice.

## Reverb

- **Does:** surrounds the voice with a dense tail.
- **Used for:** depth, a sense of place, blending a dry recording, sustain, and large effects.
- **Measure:** reverb loudness against the dry sound, and early decay time. Both predict how much reverb people hear.
- **Research:** listeners compared 80 mixes of 10 songs. Every mix with reverb at -9 LU or louder against the dry sound was judged too wet, and about -14 LU suited them best. Too much hurt more than too little, so a mixer should lean dry. The time until the reverb has faded by 10 dB also mattered. These were whole mixes, not single voices ([read](http://www.brechtdeman.com/publications/pdf/jaes-DREAMS-hires.pdf)). Tempo did not explain which reverb time people prefer ([abstract](https://aes.org/publications/elibrary-page/?id=18547)). In 1,400 comments on mixes, reverb was the second most common topic after the voice, and "dry" the most common descriptive word ([read](https://joshreiss.github.io/documents/2015/deman2015inmusic.pdf)).
- **Records:** 18 of 19 AA songs are inside the range but drier than the middle.
- **Practice:** reverb recovered from 385 professional vocals sits 13.7 LU under the voice, close to the -14 listeners preferred, and lasts about 2 s ([sources](sources.md#settings-recovered-from-real-vocals)). Of [34 mixers](sources.md#how-34-mixers-treat-a-lead-vocal), nine use a plate and seven use two or more reverbs. AA's single small room is therefore shorter than usual.
- **Rule:** automatic for the amount. Move toward the middle of records and stop at -14 LU. Go to -11 only for a voice still outside the range. Length and character are style.

## Delay

- **Does:** repeats the voice.
- **Used for:** depth without a wash, thickening when very short, width when the sides differ, rhythm, and throws on single words.
- **Measure:** delay time against tempo, level of the repeat, overlap with the next word.
- **Research:** preferred delay time clearly follows tempo ([abstract](https://aes.org/publications/elibrary-page/?id=18547)). The point where a delay becomes a separate echo depends on the source ([abstract](https://aes2.org/publications/elibrary-page/?id=18269)).
- **Practice:** half a beat is common in published sessions, and echoes are filtered at both ends. No source gives a level in dB.
- **Rule:** AA's tempo-based echo has support. Which note value, how many repeats and any throws are style.

## Saturation

- **Does:** adds overtones and rounds off peaks.
- **Used for:** warmth, grit, presence on small speakers, and an aggressive tone.
- **Measure:** the distortion AA adds, and roughness. Neither shows how much a finished record used.
- **Research:** in one study of rock vocals, more audible distortion made a voice sound more aggressive, but listeners could not reliably tell small amounts apart ([part](https://www.mdpi.com/2076-3417/10/7/2350)).
- **Rule:** the effect can be measured, the right amount cannot. On request only, with the added amount reported.

## De-essing

- **Does:** turns down hissy consonants when they jump out. It is compression aimed at one range. On 1,700 labelled sounds from ten UTAU voices, AA marked about half of S, 44% of SH, 41% of TS and about 30% of CH, J and Z. It marked no K, T or P, which were no sharper than vowels there.
- **Measure:** 5 to 10 kHz level against the voice, and sharpness.
- **Research:** one bachelor's thesis tested listeners ([Nordblad 2012](https://ltu.diva-portal.org/smash/record.jsf?pid=diva2:1028540), summary only, the site was down). Other studies are about speech or steady tones.
- **Practice:** named engineers and manuals describe 2 to 6 dB of reduction, mostly between 4 and 10 kHz, with a fast attack and a short release ([sources](sources.md#engineers-manuals-and-measurements)). Engineers disagree on whether it goes before or after EQ. K, T and P are left alone by default, because words depend on them.
- **Real singer:** on ten songs by one singer from [AlbumDB](https://zenodo.org/records/19683001) (CC BY 4.0), AA 1.2 made S sounds louder than on nine in ten records on 8 songs. It raised 5 to 10 kHz by about 11 dB on S sounds and vowels alike. The engineer raised vowels by 4.6 dB and S sounds by 1.8 dB. AA had caught about one S in five.
- **AA now:** a gentle setting of about 0.25 dB stays on voices that are not sharp. If S sounds in the finished mix would stand out more than on three in four records, AA marks every hissy sound from 0.05 to 0.4 seconds long and takes 3 dB off a typical one, then 6 dB. The engineer's S sounds sit at that same point. If that is not enough, AA gives back up to 4 dB of high shelf, or 6 dB while S sounds are still above nine in ten records. It stops before any other reading leaves its range.
- **Which sounds:** at least 50 ms with more power at 5 to 10 kHz than at 250 to 800 Hz, and no more than 8 dB softer than a typical one. On the labelled sounds this marks 93% of S, 99% of SH, 89% of CH, 84% of TS, and also 18% of K, 4% of T and 1% of P.
- **Records:** in the first 1.2 mixes, 12 of 15 evaluation voices were already softer than the middle of records. A stronger fixed amount would move most of them the wrong way.
- **Rule:** choose the amount from the finished mix. Aim for the calmer three quarters of records and stop at 6 dB. Lower the brightness only after that.

## Width, doubles and harmonies

- **Does:** spreads the voice or adds more voices.
- **Measure:** side against middle level, and the level and position of each part.
- **Research:** textbooks and measured mixes agree that the lead stays central ([read](https://archives.ismir.net/ismir2014/paper/000293.pdf)). Whole mixes with more side level were liked a little less ([read](https://joshreiss.github.io/documents/2015/DeMan%20Reiss%20-%20AES138.pdf)).
- **Rule:** keep the lead central. Everything else is style.

## Making words clear

- **Measure:** AA uses a measure built for speech (STOI).
- **Research:** a version adapted to singing agreed only weakly with listeners by itself, at 0.39. It reached 0.81 only with a trained model and many more features ([read](https://smcnus.comp.nus.edu.sg/archive/pdf/2019-2021/2019_SingingIntelligibility.pdf)).
- **Rule:** treat a low reading as a place to listen. Keep the automatic lift small.

## Tests on AA's own data

Known changes were applied to the 19 dry evaluation voices. A thickness measure should fall with compression and ignore the rest.

| Change | AA's own measure | Published LDR |
|---|---|---|
| Fast 4:1 compression | -0.9 | -0.9 |
| Gentle 2:1 compression | Not tested | -0.5 |
| Quiet room added | +1.1, wrong | +0.1 |
| Quiet echo added | +0.9, wrong | -0.1 |
| EQ boost | +0.3 | +0.1 |
| Separator error, typical and worst | 0.3 and 3.7 | 0.1 and 0.3 |

LDR passes and AA's own measure fails, so AA's is dropped. LDR changes little from dry voice to AA mix, 0.1 dB in the typical song. The thickness gap reported earlier came from the measure, not from AA.

## What separation does to the record numbers

Record voices are pulled out of finished songs with a learned separator, so they are not the real vocal tracks. Three sets of songs measured the error, as separated minus true, with AA's own formulas:

- **Published stems:** 17 usable songs of 20 from [MUSDB18-HQ](https://zenodo.org/records/3338373), used only to measure this error and never as a target.
- **Official instrumentals:** 6 songs where subtracting the instrumental leaves the voice almost untouched. All have one singer.
- **Known mixes:** 12 AA mixes, where the voice is known.

| Reading | Stems | Instrumentals | Known mixes | Typical, 35 songs (95%) | Taken off the records |
|---|---|---|---|---|---|
| Level, dB | +0.1 | +0.1 | 0.0 | +0.1 (0.0 to 0.1) | Nothing |
| Loudness movement, dB | -0.2 | -0.1 | -0.5 | -0.2 (-0.6 to -0.1) | Nothing |
| Presence, dB | -0.7 | -0.6 | -0.5 | -0.6 (-0.8 to -0.4) | -0.6 |
| High end, dB | -2.7 | -1.1 | -2.9 | -2.0 (-3.3 to -1.5) | -2.0 |
| Fade speed, dB/s | +7.9 | +13.4 | +13.4 | +9.1 (+6.9 to +13.2) | +9 |

Each set column is the median of its songs. Real records are wetter and brighter than their separated voices suggest, and AA's targets and ranges now allow for that.

- Limiting the stems to about -9 LUFS, as loud as many releases, barely changed the errors.
- The low end needs no correction where it matters. Separation strips lows from high voices, but the limit comes from low singers, whose error is close to zero.
- These are typical errors. A single song can be far off, so one separated record proves little.
- The separator may have been trained on some of the MUSDB songs, which would make its error look too small.
- Sharpness and stereo width moved in no steady direction, so AA sets no target from them.

Records added with `meek records add` need no correction. AA subtracts their own instrumental instead of using a learned separator.

## Still missing

- The full text of the delay, punch and LDR studies.
- Finished songs with real vocal stems. MUSDB18-HQ has 150, but most are Western, so it checks measures and cannot set targets for these covers.
- Any listener's opinion of AA's own mixes.
