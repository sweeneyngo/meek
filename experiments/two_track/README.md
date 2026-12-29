# Two inputs are enough to estimate a gain change

The existing Rust engine measures each track independently. A new session can start at `dsp::Audio` and `features::track(audio, false)` without a stored song, reference profile, third audio input or mixer rig. Keep the original timeline.

## Reproduce

From the repository root with Python 3.9+, Rust 1.88 and the locked dependencies cached, run

```sh
python3 experiments/two_track/run.py
```

The runner builds meek-core offline, links the standalone probe to that build and runs in a temporary directory with an empty MEEK_HOME. The test fails on unexpected gain, timing, gate behavior or a write to MEEK_HOME. It creates no recordings.

## What the result means

The probe generates three seconds of dual-mono samples at 48 kHz. A 250 Hz tone at amplitude 0.08 occupies seconds 1 to 2 over a continuous 500 Hz bed at 0.1. The input is deliberately simple so that scaling has a known answer. The measured quantities are relative K-weighted frame powers, not integrated LUFS.

| Vocal change | Detected frame interval | Vocal minus bed | Proposed vocal gain |
|---|---|---:|---:|
| 0 dB | 0.990 to 2.020 s | −2.1353 dB | +2.1353 dB |
| +6 dB | 0.990 to 2.020 s | +3.8647 dB | −3.8647 dB |

The same 103 frames pass both times. A frame represents a 10 ms hop with a 2048-sample analysis window. The measured interval starts 10 ms early and ends 20 ms late. Never use this estimate to shift media.

1. Gate the dry channel alone at 1% of peak power (−20 dB), with an absolute floor of 1e-10 in the engine's power units.
2. For active frames with a bed above that floor, subtract bed dB from vocal dB using 10 log10 of power. Require at least ten overlapping frames.
3. Negate the median difference and clamp to ±6 dB. Positive raises the vocal. A 6 dB input boost must lower the suggestion by 6 dB within 0.01 dB away from the clamps.

Both clamp directions, silent inputs, disjoint activity, a fivefold backing amplitude change and exact repeatability passed. The empty song directory stayed empty. Equal power is a test target only. No human voice, preference, masking, true peak, dynamics or clipping safety was evaluated. The peak-relative detector could miss a quiet line after a transient. Production behavior needs a more robust floor, confidence, clean controls and a headroom check.
