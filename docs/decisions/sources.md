# Sources

Everything read for Meek, including work that only informs it. [The evidence](mixing-evidence.md) says what follows from it. Engineers' advice here can suggest a test and is never the reason for a claim. **Read** means the full text, **part** some of it, and **summary** a search result or machine summary.

## What a finished vocal can reveal

No source tested the whole problem: a real record, a voice separated from it, and known settings. Together they say that the result can be measured and the settings mostly cannot.

| Effect | From a separated finished voice |
|---|---|
| Level, tone, steadiness, width | The result, not the settings |
| Reverb length, echo time | Roughly, when phrases end cleanly |
| Reverb amount | Roughly, with several dB of error |
| Reverb type, two reverbs, saturation, order of effects | No |

A setting found by matching a record is an equivalent setting. It is never what the record used.

| Source | Read | What it is good for |
|---|---|---|
| [DiffVox: A Differentiable Model for Capturing and Analysing Vocal Effects Distributions](https://arxiv.org/abs/2504.14735) | part | the closest existing recipe. Its public presets give plausible ranges. Measure space before compression, since delay and reverb change the dynamics reading. |
| [Improving Inference-Time Optimisation for Vocal Effects Style Transfer with a Gaussian Prior](https://arxiv.org/abs/2505.11315) | read | solve for the sound, starting from ordinary settings and penalising odd ones. This works with plain formulas: their simple tone (MFCC) features also improved when given the prior. |
| [ST-ITO: Controlling Audio Effects for Style Transfer with Inference-Time Optimization](https://arxiv.org/abs/2410.21233) | part | render, measure, adjust is sound. Compression is the hard one. |
| [Blind Estimation of Audio Processing Graph](https://arxiv.org/abs/2303.08610) | read | direct evidence on singing that a similar sound does not mean the same chain. |
| [Audio Effect Estimation with DNN-Based Prediction and Search Algorithm](https://arxiv.org/abs/2604.22276) | read | background, and more support for render-and-compare. |
| [Reverse Engineering of a Mix](https://joshreiss.github.io/documents/2010/BarchiesiReiss-ReverseEngineeringofaMix.pdf) | part | a fixed-formula checker for test songs where the dry voice exists. |
| [Fx-Encoder++: Extracting Instrument-Wise Audio Effects Representations from Mixtures](https://arxiv.org/abs/2507.02273) | part | direct evidence that separation damages traces of effects. Background for offline study. |
| [Black-Box Optimization for Identifying and Inverting Audio Dynamic Range Control Effects](https://arxiv.org/abs/2607.19645) | part | loudness-histogram shape is a useful fixed-formula feature. Do not report a recovered ratio or threshold. |
| [Hybrid Model-Driven Inversion of Audio Dynamic Range Compression and Expansion](https://arxiv.org/abs/2411.04337) | part | "equivalent setting" is the honest term. |
| [Model-Based Inversion of Dynamic Range Compression](https://joshreiss.github.io/documents/2013/Gorlow%20Reiss%20-%20IEEE%20TASLP%202013.pdf) | part | background only. |
| [ACE Challenge Results Technical Report](https://arxiv.org/abs/1606.03365) | part | the best case to expect. Reverb length is more measurable than reverb amount. |
| [Blind Estimation of Reverberation Time](https://www.ee.columbia.edu/~dpwe/papers/Ratnam03-reverb.pdf) | part | the best base for a reverb-length measure. Leftover backing is exactly its weak point. |
| [Joint Blind Room Acoustic Characterization from Speech and Music Signals](https://arxiv.org/abs/2010.11167) | read | expect singing to be harder than speech. Refuse to answer without clean endings. |
| [Neural Network for Multi-Exponential Sound Energy Decay Analysis (DecayFitNet)](https://arxiv.org/abs/2205.09644) | part | use the two-speed-plus-noise formula, and check it on impulse responses first. |
| [Unsupervised Blind Joint Dereverberation and Room Acoustics Estimation with Diffusion Models (BUDDy)](https://arxiv.org/abs/2408.07472) | part | offline second opinion on records only. |
| [ReverbFX](https://arxiv.org/abs/2505.20533) | part | known answers for the reverb tests. |
| [Recognizing Guitar Effects and Their Parameter Settings](https://dafx2020.mdw.ac.at/Proceedings/papers/DAFx2020_paper_2.pdf) | part | finding the second onset is the right idea. Report nothing for faint or very short delays. |
| [CNNs for the Classification of Guitar Effects and Extraction of the Parameter Settings … from Instrument Mixes](https://doi.org/10.1186/s13636-022-00257-4) | part | treat feedback as unknown unless at least two repeats are visible. |
| [Estimation and Restoration of Unknown Nonlinear Distortion Using Diffusion](https://arxiv.org/abs/2501.05959) | part | saturation cannot be read from a finished mix. |
| [Beyond SDR: How Music Source Separation Reshapes Rhythm-Relevant Signal Properties](https://arxiv.org/abs/2609.04224) | read | always use the same separator, version and excerpt length. Measure its bias for every measure Meek uses. |
| [Estimating the Loudness Balance of Musical Mixtures Using Audio Source Separation](https://hagenw.github.io/pubs/ward_et_al-2017-estimating_loudness_balance_of_music_mixtures_using_source_separation.pdf) | read | level is recoverable. Copy the method: measure the bias, then subtract it. |
| [Do Music Source Separation Models Preserve Spatial Information in Binaural Audio?](https://arxiv.org/abs/2507.00155) | part | trust pan more than fine left-right timing. |
| [Long-Term Reverberation Modeling for Under-Determined Audio Source Separation](https://archives.ismir.net/ismir2016/paper/000196.pdf) | part | that gap must be closed with Meek's own test (step 0). |
| [MedleyVox: An Evaluation Dataset for Multiple Singing Voices Separation](https://arxiv.org/abs/2211.07302) | part | labelled examples for a doubles detector. Splitting a double from its lead is not realistic. |
| [How to Process Lead Vocals: Mark Needham](https://puremix.com/blog/how-to-process-lead-vocals-mark-needham) | summary | a real released song with partly known answers. Use it as a final exam, never for tuning. |
| [Managing Sibilance](https://www.soundonsound.com/techniques/managing-sibilance) | summary | 5 to 10 kHz may miss part of some voices' S sounds. Worth testing a band that follows the voice. |

## Settings recovered from real vocals

[DiffVox](https://arxiv.org/abs/2504.14735) fitted one fixed chain to professional vocals whose dry and finished versions were both known. Its [published numbers](https://github.com/SonyResearch/diffvox) (MIT) were converted to real units here. They are equivalents, and the music is mostly modern Western pop.

| 385 professional vocals | Lowest quarter | Middle | Highest quarter |
|---|---|---|---|
| Compression ratio | 2.4 | 3.3 | 4.8 |
| Reduction on words 4 dB above average, dB | 3.7 | 5.5 | 7.2 |
| Reverb time at 1 kHz, s | 1.2 | 2.0 | 2.7 |
| Reverb loudness against the voice, LU | -16.2 | -13.7 | -11.0 |
| Echo loudness against the voice, LU | -37 | -25 | -20 |
| Echo time, ms | 209 | 271 | 402 |

The loudness rows are computed from the fitted effects and the average spectrum of dry singing, so allow a few dB. The 70 MedleyDB vocals in the same work read lower: ratio 3.2, reverb time 1.4 s and reverb at -16.7 LU.

## Engineers, manuals and measurements

These back the common practice notes. Most were read in part.

- <https://zenodo.org/records/19683001> (AlbumDB, CC BY 4.0: dry vocals with an engineer's mix of the same songs)
- <https://pmc.ncbi.nlm.nih.gov/articles/PMC3985959>
- <https://www.soundonsound.com/techniques/secrets-mix-engineers-tom-elmhirst>
- <https://www.soundonsound.com/techniques/inside-track-taylor-swift-willow>
- <https://www.soundonsound.com/techniques/mix-rescue-tom-mckenzie>
- <https://www.soundonsound.com/techniques/vocal-production>
- <https://vintageking.com/cdn/shop/files/waves_audio_renaissance-deesser.pdf>
- <https://vintageking.com/cdn/shop/files/waves_audio_deesser.pdf>
- <https://support.apple.com/en-vn/102006>
- <https://www.soundonsound.com/techniques/techniques-vocal-de-essing>
- <https://www.soundonsound.com/techniques/managing-sibilance>
- <https://www.fabfilter.com/help/pro-ds/using/basiccontrols>
- <https://www.mixonline.com/recording/beyond-de-essing-375623>
- <https://www.mixonline.com/recording/inside-track-mixing-vocals-365804>
- <https://www.soundonsound.com/techniques/tom-elmhirst-recording-adele-rolling-deep>
- <https://www.soundonsound.com/techniques/inside-track-billie-eilish-bad-guy>
- <https://www.soundonsound.com/techniques/secrets-mix-engineers-bob-clearmountain>
- <https://pmc.ncbi.nlm.nih.gov/articles/PMC3460988>
- <https://www.ling.ohio-state.edu/pdlg/MaysHonorsThesis2010.pdf>
- <https://www.ling.ohio-state.edu/pdlg/LiICPhS2007.pdf>
- <https://www.soundonsound.com/reviews/drawmer-mx50>
- <https://www.soundonsound.com/techniques/inside-track-doja-cat-ft-nicki-minaj-say-so>
- <https://www.soundonsound.com/techniques/secrets-mix-engineers-kevin-davis>
- <https://www.soundonsound.com/techniques/dave-ogilvie-mixing-call-me-maybe>
- <https://www.soundonsound.com/techniques/secrets-mix-engineers-mark-spike-stent>
- <https://www.soundonsound.com/techniques/secrets-mix-engineers-mark-endert>
- <https://www.soundonsound.com/techniques/inside-track-kesha-praying>
- <https://www.soundonsound.com/techniques/inside-track-pentatonix>
- <https://www.reaper.fm/guides/ReaEffectsGuide.pdf>
- <https://www.soundonsound.com/techniques/inside-track-joel-corry-head-heart?page=2>
- <https://www.soundonsound.com/techniques/mixing-pop-vocals>
- <https://www.internationalphoneticassociation.org/icphs-proceedings/ICPhS2023/full_papers/433.pdf>
- <https://www.soundonsound.com/techniques/mix-rescue-wronguns>
- <https://www.phon.ox.ac.uk/jcoleman/consonant_acoustics.htm>
- <https://www.soundonsound.com/techniques/how-make-your-vocals-twice-good-part-2>
- <http://www.brechtdeman.com/publications/pdf/PhD-thesis.pdf>
- <https://www.soundonsound.com/techniques/compression-made-easy>
- <https://www.soundonsound.com/techniques/multi-stage-compression>
- <https://www.mixonline.com/recording/producer-3>
- <https://www.soundonsound.com/techniques/inside-track-selena-gomez-rare?page=2>
- <https://www.soundonsound.com/techniques/inside-track-lady-gaga-rain-me>
- <https://www.soundonsound.com/techniques/inside-track-hamilton-american-musical?page=3>
- <https://www.soundonsound.com/techniques/inside-track-bts-fake-love>
- <https://www.soundonsound.com/techniques/inside-track-tones-and-dance-monkey?page=2>
- <https://www.soundonsound.com/techniques/inside-track-cat-burns-go>
- <https://www.soundonsound.com/techniques/inside-track-abba-mamma-mia-here-we-go-again>
- <https://www.soundonsound.com/techniques/inside-track-chris-brown-heat>
- <https://www.soundonsound.com/techniques/inside-track-chainsmokers-closer>
- <https://www.soundonsound.com/techniques/inside-track-burna-boy-time-flies>
- <https://www.soundonsound.com/techniques/how-use-reverb-pro-1?page=2>
- <https://www.soundonsound.com/techniques/mix-rescue-mixing-metal>
- <https://www.soundonsound.com/techniques/improving-sound-your-reverb>
- <https://www.soundonsound.com/techniques/choosing-right-reverb>
- <https://www.mixonline.com/live-sound/vocals-road-368501>
- <https://www.soundonsound.com/techniques/cubase-vocal-delay-treatments>
- <https://www.soundonsound.com/techniques/mix-rescue-rearranging>
- <https://www.soundonsound.com/techniques/vocal-processing>
- <https://assets.wavescdn.com/pdf/plugins/vocal-rider.pdf>
- <https://sonicscoop.com/in-depth-review-geoff-sanoff-on-the-waves-vocal-rider/>

## How 34 mixers treat a lead vocal

13 are Japanese, 20 Western and one Korean. Counts are minimums, because most articles skip steps. Many entries describe one song, some were read in part and seven are second-hand. Several articles come from plug-in sellers.

| Practice | Mixers |
|---|---|
| Lift the high end | 15 |
| Treat sections or kinds of singing differently | 15 |
| Two or more compression or limiting stages | 15 |
| Add colour on purpose | 14 |
| Set level by rides, drawing or clip gain | 13 |
| Plate reverb | 9 |
| Echo in time with the song | 8, six at half a beat |
| Two or more reverbs | 7 |
| Make room in the backing | 7 |

They split on:

- **EQ size.** [Shojiro Watanabe](https://blog.onlive.studio/vocal-track-explain-watanabe-shojiro) lifted a dull voice 12 dB from about 5 kHz. [Sho Uehara](https://kohrogi.com/?p=5198) suspects the backing when a voice needs more than 2 dB.
- **Low mids.** Three Japanese mixers lift 220 to 300 Hz. Five mixers cut between 200 and 500 Hz.
- **De-esser position.** Seven place it after compression and three before.

No first-hand account was found from the mixers of YOASOBI or back number. The main Japanese recording magazine does not allow automated reading, so it is missing.

- <https://blog.onlive.studio/vocal-track-explain-watanabe-shojiro>
- <https://hookup.co.jp/blog/1505727>
- <https://lp.p.pia.jp/article/news/170217/index.html>
- <https://lp.p.pia.jp/article/news/171397/index.html>
- <https://hookup.co.jp/blog/1575659>
- <https://lp.p.pia.jp/article/news/111382/index.html>
- <https://lp.p.pia.jp/article/news/112497/index.html>
- <https://lp.p.pia.jp/article/news/65255/index.html>
- <https://lp.p.pia.jp/article/news/67163/index.html>
- <https://note.com/kuvizm/n/nde716a08cc10>
- <https://lp.p.pia.jp/article/news/84677/index.html>
- <https://lp.p.pia.jp/article/news/85942/index.html>
- <https://lp.p.pia.jp/article/news/94941/index.html>
- <https://www.minet.jp/contents/article/production-mix-with-waves-tofubeats-01-vocal/>
- <https://saburousan32630055.wixsite.com/music-blog/single-post/2017/12/10/%E6%AD%8C%E3%81%A3%E3%81%A6%E3%81%BF%E3%81%9F%E3%81%AE%E3%83%9F%E3%83%83%E3%82%AF%E3%82%B9%E8%A7%A3%E8%AA%AC>
- <https://saburousan32630055.wixsite.com/music-blog/single-post/2017/11/26/%E3%83%9F%E3%83%83%E3%82%AF%E3%82%B9%E3%83%9E%E3%82%B9%E3%82%BF%E3%83%AA%E3%83%B3%E3%82%B0%E8%A7%A3%E8%AA%AC%E3%83%9C%E3%83%BC%E3%82%AB%E3%83%AB%E7%B7%A8>
- <https://www.billboard-japan.com/special/detail/3868>
- <https://kohrogi.com/?p=5198>
- <https://kohrogi.com/?p=5218>
- <https://kohrogi.com/?p=5178>
- <https://hookup.co.jp/blog/1234103>
- <https://hookup.co.jp/blog/1428585>
- <https://www.dtmstation.com/archives/51874169.html>
- <https://lp.p.pia.jp/article/news/72768/index.html>
- <https://sonicwire.com/news/blog/2020/10/harumakigohan-vocal-fx-chain>
- <https://sonicwire.com/news/blog/2020/11/aqu3ra-vocal-fx-chain>
- <https://sonicwire.com/news/blog/2021/09/inabakumori-vocal-fx-chain>
- <https://sonicwire.com/news/blog/2021/03/r-sound-design-vocal-fx-chain>
- <https://sonicwire.com/news/blog/2022/05/cosmo-bousou-p-vocal-fx-chain>
- <https://sonicwire.com/news/blog/2021/07/chinozo-vocal-fx-chain>
- <https://sonicwire.com/news/blog/2021/02/divela-vocal-fx-chain>
- <https://sonicwire.com/news/blog/2023/02/oster-project-vocal-fx-chain>
- <https://sonicwire.com/news/blog/2021/12/minus-p-vocal-fx-chain>
- <https://www.vocaloid.com/creator/creator_002/>
- <https://note.com/cowshi504/n/n0247154bb446>
- <https://www.soundonsound.com/techniques/secrets-mix-engineers-manny-marroquin>
- <https://www.soundonsound.com/techniques/secrets-mix-engineers-chris-lord-alge>
- <https://puremix.com/blog/chris-lord-alge-mixing-vocals-in-the-box>
- <https://www.soundonsound.com/techniques/secrets-mix-engineers-david-pensado>
- <https://www.soundonsound.com/techniques/secrets-mix-engineers-jaycen-joshua>
- <https://www.soundonsound.com/techniques/inside-track-justin-bieber-purpose>
- <https://www.soundonsound.com/techniques/secrets-mix-engineers-michael-brauer>
- <https://www.soundonsound.com/techniques/how-got-sound-michael-brauer>
- <https://www.puremix.com/blog/michael-brauers-parallel-vocal-compression-technique>
- <https://www.soundonsound.com/techniques/inside-track-greatest-showman-rewrite-stars>
- <https://www.puremix.com/blog/what-is-the-andrew-scheps-vocal-air-trick-a-step-by-step-guide>
- <https://www.uaudio.com/blogs/ua/artist-interview-andrew-scheps>
- <https://www.soundonsound.com/techniques/al-schmitt-recording-bob-dylans-shadows-night>
- <https://www.leapwingaudio.com/blog/how-we-developed-the-al-schmitt-signature-plugin/>
- <https://www.uaudio.com/blogs/ua/10-questions-with-mick-guzauski>
- <https://producelikeapro.com/blog/four-perspectives-on-mixing-vocals-insights-from-marc-daniel-nelson-bob-horn-darrell-thorp-and-ariel-chobaz/>
- <https://www.mizonote-m.com/amazing-vocal-chain-for-pop-itb/>
- <https://www.mizonote-m.com/rap-vocal-mixing-leslie-1/>
- <https://www.soundonsound.com/techniques/how-engineers-get-vocals-sit-right-mix>
- <https://www.soundonsound.com/techniques/inside-track-twice-scientist>
- <https://sleepfreaks-dtm.com/dtm-mix-technique/reverb-teq/>
