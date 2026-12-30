# Can a matched backing identify vocal processing?

In this generated example, gentle broadband compression on the stereo sum reversed all three mix-minus-backing differences. The center signal and its input level stayed fixed. The signs alone cannot identify vocal EQ or compression.

Run with Node, FFmpeg and ffprobe on the local path.

```sh
node scripts/mastering-controls.cjs
node --test --test-concurrency=1 scripts/mastering-controls.test.cjs
```

The script creates temporary 15-second stereo noise files at 48 kHz and removes them after the run. Each pair goes through [the reference CLI](references.md) using `edition`. Both timing checks must report zero lag. The backing is the same unprocessed print throughout.

## Measured differences

Each cell is the mix reading minus the backing reading in dB. Band shares are relative to full-band energy. Spread compares the 90th and 10th percentiles of active 100 ms block powers.

| Change from baseline | 250–500 Hz share | 5–10 kHz share | Spread |
| --- | ---: | ---: | ---: |
| None | −0.733 | +0.210 | +1.355 |
| Sum trimmed −6 dB | −0.733 | +0.210 | +1.355 |
| Sum trimmed +6 dB | −0.733 | +0.210 | +1.355 |
| Center raised 6 dB | −2.149 | +0.515 | +3.888 |
| Sum compressed | +0.556 | −0.201 | −1.073 |

The test verifies each trim against the rendered mix RMS and allows 0.002 dB of movement in the three differences. It checks the other rows within 0.01 dB. These bounds apply only to this fixed noise example.

The backing alternates between quiet low-pass noise and louder white noise. Independent centered noise stands in for a vocal during the bright intervals. Raising it changes how strongly those intervals contribute. Compressing the original sum gives them less weight. The compressor links both channels at 1.5:1 with a 20 ms power detector and reaches 2.543 dB of gain reduction.

This tests unequal master processing between prints. Other arrangements or processing on both prints can give different results. Use these differences as context for the full mix. They cannot isolate the voice.
