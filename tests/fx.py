import numpy as np

from meek.compare import biquad
from meek.dsp import SR, biquad_power, db


def eq(x: np.ndarray, bands: list[dict]) -> np.ndarray:
    f = np.fft.rfftfreq(x.shape[-1], 1 / SR)
    h = np.ones_like(f)
    for b in bands:
        h *= np.sqrt(biquad_power(*biquad(b["kind"], b["freq"], b["gain"], b.get("bw", 1.0)), f))
    return np.fft.irfft(np.fft.rfft(x, axis=-1) * h, x.shape[-1], axis=-1).astype(np.float32)


def compress(x: np.ndarray, threshold_db: float, ratio: float, attack: float = 0.005, release: float = 0.08) -> np.ndarray:
    blk = SR // 1000
    n = x.shape[-1] // blk
    level = db((x[:, : n * blk].reshape(2, n, blk) ** 2).mean((0, 2)))
    target = np.minimum(0.0, (threshold_db - level) * (1 - 1 / ratio))
    gain = np.empty(n)
    g = 0.0
    ka, kr = np.exp(-1 / (attack * 1000)), np.exp(-1 / (release * 1000))
    for j, t in enumerate(target):
        k = ka if t < g else kr
        g = k * g + (1 - k) * t
        gain[j] = g
    lin = np.repeat(10 ** (gain / 20), blk)
    lin = np.pad(lin, (0, x.shape[-1] - len(lin)), mode="edge")
    return (x * lin).astype(np.float32)


def reverb(x: np.ndarray, rt60: float, wet_db: float, seed: int = 1, highs_db: float = 0.0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    t = np.arange(int(SR * min(3 * rt60, 4))) / SR
    ir = rng.standard_normal((2, len(t))) * np.exp(-6.91 * t / rt60)
    ir[:, : int(0.02 * SR)] = 0
    ir /= np.sqrt((ir**2).sum(-1, keepdims=True))
    mono = x.mean(0)
    size = 1 << int(np.ceil(np.log2(len(mono) + len(t))))
    wet = np.fft.irfft(np.fft.rfft(mono, size) * np.fft.rfft(ir, size, axis=-1), size, axis=-1)[:, : len(mono)]
    if highs_db:
        wet = eq(wet, [{"kind": "high shelf", "freq": 3000, "gain": highs_db}])
    return (x + 10 ** (wet_db / 20) * wet).astype(np.float32)


def delay(x: np.ndarray, seconds: float, level_db: float, feedback_db: float, repeats: int = 6) -> np.ndarray:
    out = x.astype(np.float64).copy()
    step = int(seconds * SR)
    for k in range(1, repeats + 1):
        if k * step >= x.shape[-1]:
            break
        out[:, k * step :] += x[:, : -k * step] * 10 ** ((level_db + (k - 1) * feedback_db) / 20)
    return out.astype(np.float32)


def limit(x: np.ndarray, ceiling_db: float = -1.0, release: float = 0.05) -> np.ndarray:
    blk = SR // 1000
    n = x.shape[-1] // blk + 1
    padded = np.pad(np.abs(x).max(0), (0, n * blk - x.shape[-1]))
    peak = padded.reshape(n, blk).max(1)
    peak = np.maximum.reduce([np.roll(peak, -j) for j in range(5)])
    target = np.minimum(1.0, 10 ** (ceiling_db / 20) / np.maximum(peak, 1e-9))
    gain = np.empty(n)
    g, kr = 1.0, np.exp(-1 / (release * 1000))
    for j, t in enumerate(target):
        g = t if t < g else kr * g + (1 - kr) * t
        gain[j] = g
    lin = np.repeat(gain, blk)[: x.shape[-1]]
    return (x * lin).astype(np.float32)


def synth_song(seconds: float = 40.0, seed: int = 0) -> tuple[np.ndarray, np.ndarray, list[tuple[float, float]]]:
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal((2, n))
    spec = np.fft.rfft(noise, axis=-1)
    f = np.fft.rfftfreq(n, 1 / SR)
    spec /= np.sqrt(np.maximum(f, 30))
    inst = np.fft.irfft(spec, n, axis=-1)
    inst *= 0.1 / inst.std()
    inst += 0.05 * np.sin(2 * np.pi * 110 * t) * (1 + 0.5 * np.sin(2 * np.pi * 2 * t))
    vocal = np.zeros(n)
    phrases = []
    at = 2.0
    while at + 3 < seconds - 2:
        dur = rng.uniform(2.0, 3.5)
        f0 = rng.uniform(180, 330)
        m = (t >= at) & (t < at + dur)
        tt = t[m] - at
        phase = 2 * np.pi * np.cumsum(f0 * (1 + 0.01 * np.sin(2 * np.pi * 5.5 * tt))) / SR
        env = np.minimum(1, tt / 0.05) * np.minimum(1, (dur - tt) / 0.08) * (0.7 + 0.3 * np.sin(2 * np.pi * 1.3 * tt) ** 2)
        tone = sum(np.sin(h * phase) / h * np.exp(-((h * f0 - 2800) ** 2) / 2e6) * 3 + np.sin(h * phase) / h for h in range(1, 40) if h * f0 < 16000)
        vocal[m] = 0.08 * env * tone
        phrases.append((at, at + dur))
        at += dur + rng.uniform(1.0, 1.6)
    return inst.astype(np.float32), np.stack([vocal, vocal]).astype(np.float32), phrases
