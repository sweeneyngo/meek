# How much of the wet EQ change can one gain reproduce?

For [#174](https://github.com/sweeneyngo/meek/issues/174), use an existing [low-mid bypass preview](../guides/prepare.md#compare-low-mid-eq-with-a-fader-lift). Pass the parent folder containing the original and its `trial` subfolder.

```sh
node scripts/eq-contrast.cjs ../eq-check
```

The command reads only `verified.json` and `vocal.wav` in each folder and prints JSON. It requires successful Space and Trial reports, matching lengths, a confirmed low-mid gain, identical backing reported by the preview and a processing change confined to bypassing ReaEQ. It checks the marked stereo float prints against the saved wet level and peak difference at each cue. A mismatch fails the command. These checks cannot authenticate a file pair or detect every edit. Keep the original preview together and unchanged.

## Read one window at a time

- `overlap` uses the saved sustained cue. If present, `control` gets a separate fit. Otherwise a trial without an overlap uses `measured_window`, the half second the preview selected for the largest eligible difference. That selection favors large changes. Do not extrapolate it to the whole recording.
- Frame positions use 48 kHz and exclude the end frame. The wet prints include downstream processing and returns, before playback trims. The helper never reads the lift, listening order or ratings.
- `bell_gain_db` is the planned bell setting. `wet_change_db` compares enabled RMS with bypass RMS. `difference_dbfs` gives the RMS level of the sample difference, with null for exact equality. Check that scale before comparing fractions.
- `fit.gain_db` describes the best positive constant multiplier on the bypassed print. It can fall outside the allowed fader range. It is independent of the optional +0.5 dB listening take.

Let `x` be the bypassed samples and `y` the enabled samples. Pool both channels without summing them to mono. Fit one gain across the entire cue, with no time shift, intercept or per-channel adjustment.

```text
g                  = sum(x * y) / sum(x²)
gain_db            = 20 log10(g)
residual_fraction  = sum((y - g*x)²) / sum((y - x)²)
explained_fraction = 1 - residual_fraction
```

A residual of 0.60 means that 60% of the original **difference energy** remains after fitting. Phase, timing, dynamics and returns can all contribute. The fractions cannot establish masking, audibility, clarity, vowel body or preference. Keep the listening comparison separate.

The preview's existing measurement rejects silent inputs and an unchanged primary cue. For otherwise valid cues, the helper withholds the fit if either vocal is at or below −60 dBFS RMS, the difference is at or below −100 dBFS RMS, or normalized correlation is at most 1e−12. These numerical guards keep quiet, negligible and nonpositive cases separate from a measured zero residual. They are local to this check.

## Generated controls

Run `node --test --test-concurrency=1 scripts/eq-contrast.test.cjs`. The half-second tone fixtures contain whole cycles. Percentages below are rounded.

| Change applied to bypass | Fitted gain | Explained | Remaining |
| --- | ---: | ---: | ---: |
| −1 dB scalar with opposite stereo polarities | −1.000 dB | 100% | 0% |
| +0.5 dB scalar with opposite stereo polarities | +0.500 dB | 100% | 0% |
| 350 Hz shifted by 60° at the same RMS | −6.021 dB | 25% | 75% |
| Multiply 350 Hz by 0.75 and keep an equal-energy 1400 Hz tone unchanged | −1.160 dB | 50% | 50% |
| Silence on either side or identical samples | Withheld | — | — |

The phase example leaves a larger residual than the two-tone change even though its magnitude spectrum is unchanged. Use the result only to describe how well one scalar reproduces the observed samples. For a future independent comparison, keep the sustained cue and less crowded control separate and record blind listening outcomes before reviewing the fit.
