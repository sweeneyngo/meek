from dataclasses import dataclass

import numpy as np

from .dsp import BAND_MATRIX, CENTERS, FPS, K_WEIGHT, N, SR, WIN, db, spectra
from .sections import detect
from .space import FLOOR, echo, reverb, tempo

LAG_LO, LAG_HI = int(SR / 1100), int(SR / 60)
WIN_AC = np.fft.irfft(np.abs(np.fft.rfft(WIN)) ** 2, N)
PRESENCE = (CENTERS >= 1000) & (CENTERS <= 5100)
SIBILANCE = (CENTERS >= 5000) & (CENTERS <= 10100)


@dataclass
class Track:
    k: np.ndarray
    bands: np.ndarray
    mid: np.ndarray
    side: np.ndarray
    f0: np.ndarray


def pitch(mid_power: np.ndarray) -> np.ndarray:
    ac = np.fft.irfft(mid_power, N, axis=-1) / WIN_AC
    seg = ac[:, LAG_LO:LAG_HI] / np.maximum(ac[:, :1], 1e-12)
    peak = (seg[:, 1:-1] > seg[:, :-2]) & (seg[:, 1:-1] >= seg[:, 2:]) & (seg[:, 1:-1] >= 0.85 * seg.max(-1, keepdims=True))
    first = peak.argmax(-1)
    lag = LAG_LO + 1 + first
    voiced = peak.any(-1) & (seg[np.arange(len(seg)), first + 1] > 0.5)
    return np.where(voiced, SR / lag, np.nan)


def track(x: np.ndarray, with_pitch: bool = False) -> Track:
    parts = []
    for _, s in spectra(x):
        power = (np.abs(s) ** 2).sum(0)
        mid = np.abs((s[0] + s[1]) / 2) ** 2
        side = np.abs((s[0] - s[1]) / 2) ** 2
        f0 = pitch(mid) if with_pitch else np.full(len(power), np.nan)
        parts.append((power @ K_WEIGHT, power @ BAND_MATRIX, mid.sum(-1), side.sum(-1), f0))
    return Track(*(np.concatenate(c) for c in zip(*parts)))


def smooth_db(x: np.ndarray, n: int = 5) -> np.ndarray:
    return db(np.convolve(x, np.ones(n) / n, "same"))


def bleed(residue: Track, inst: Track) -> tuple[float, np.ndarray]:
    w = int(FPS)
    count = len(inst.k) // w
    sums = lambda a: a[: count * w].reshape(count, w, *a.shape[1:]).sum(1)
    rk, ik, rb, ib = sums(residue.k), sums(inst.k), sums(residue.bands), sums(inst.bands)
    loud = db(ik) > db(ik).max() - 40
    return float(np.percentile(db(rk[loud]) - db(ik[loud]), 10)), np.percentile(db(rb[loud]) - db(ib[loud]), 10, axis=0)


def split_tails(a: int, b: int, lv: np.ndarray) -> list[tuple[int, int]]:
    """Reverb and delay can keep a wet vocal above the activity threshold between phrases; a long stretch
    12 dB under the phrase is a tail, not singing, so cut there."""
    low = lv[a:b] < np.median(lv[a:b]) - 12
    runs = np.flatnonzero(np.diff(np.r_[0, low.astype(np.int8), 0])).reshape(-1, 2)
    pieces, start = [], a
    for lo, hi in runs:
        if lo > 0 and hi < b - a and hi - lo >= 0.4 * FPS:
            pieces.append((start, a + lo))
            start = a + hi
    return [*pieces, (start, b)]


def phrases(v: Track, i: Track, floor_db: float) -> list[tuple[int, int, int]]:
    lv, li = smooth_db(v.k), smooth_db(i.k)
    active = (lv > np.percentile(lv, 95) - 20) & (lv - li > floor_db + 6)
    runs = np.flatnonzero(np.diff(np.r_[0, active.astype(np.int8), 0])).reshape(-1, 2).tolist()
    merged: list[list[int]] = []
    for a, b in runs:
        if merged and a - merged[-1][1] < 0.25 * FPS:
            merged[-1][1] = b
        else:
            merged.append([a, b])
    merged = [piece for a, b in merged for piece in split_tails(a, b, lv) if piece[1] - piece[0] >= 0.3 * FPS]
    offsets = np.array([db(v.k[a:b].mean()) - db(i.k[a:b].mean()) for a, b in merged])
    out = []
    for (a, b), off in zip(merged, offsets):
        if off < np.median(offsets) - 12:
            continue
        held = np.flatnonzero(lv[a:b] > np.median(lv[a:b]) - 12)
        out.append((a, b, a + int(held[-1]) + 1))
    return out


def profile(v: Track, i: Track, bleed_db: float = -120.0, bleed_bands=None, spans=None) -> dict:
    bleed_bands = np.full(len(CENTERS), -120.0) if bleed_bands is None else np.asarray(bleed_bands)
    spans = [tuple(s) for s in spans] if spans is not None else phrases(v, i, bleed_db)
    lv = smooth_db(v.k)
    offsets = [float(db(v.k[a:b].mean()) - db(i.k[a:b].mean())) for a, b, _ in spans]
    micro = []
    for a, _, end in spans:
        seg = lv[a:end]
        seg = seg[seg > np.median(seg) - 15]
        micro.append(np.percentile(seg, 90) - np.percentile(seg, 10))
    sung = np.zeros(len(v.k), bool)
    for a, b, _ in spans:
        sung[a:b] = True
    sung &= lv > np.percentile(lv[sung], 95) - 20
    vb, ib = v.bands[sung], i.bands[sung]
    tone = db(vb.sum(0)) - db(v.k[sung].sum())
    presence = db(vb[:, PRESENCE].sum(1)) - db(ib[:, PRESENCE].sum(1))
    sib = db(vb[:, SIBILANCE].sum(1)) - db(ib[:, SIBILANCE].sum(1))
    f0 = v.f0[sung]
    f0 = f0[np.isfinite(f0)]
    f0_pct = np.percentile(f0, [2, 50, 95]) if len(f0) else np.full(3, np.nan)
    sub = CENTERS * 2 ** (1 / 6) < 0.8 * f0_pct[0]
    return {
        "spans": [list(map(int, s)) for s in spans],
        "phrases": [[a / FPS, b / FPS, off] for (a, b, _), off in zip(spans, offsets)],
        "level": float(np.median(offsets)),
        "spread": float(np.percentile(offsets, 90) - np.percentile(offsets, 10)),
        "micro": float(np.median(micro)),
        "tone": tone.tolist(),
        "band_snr": (db(vb.sum(0)) - db(ib.sum(0))).tolist(),
        "band_power": db(vb.sum(0)).tolist(),
        "presence_p10": float(np.percentile(presence, 10)),
        "sib_peak": float(np.percentile(sib, 99)),
        "width": float(max(db(v.side[sung].sum()) - db(v.mid[sung].sum()), FLOOR)),
        "f0": [float(x) for x in f0_pct],
        "sub_bass": float(max(db(vb[:, sub].sum()) - db(vb.sum()), FLOOR)) if sub.any() else FLOOR,
        "bleed": bleed_db,
        "bleed_bands": bleed_bands.tolist(),
        "tempo": tempo(i.k),
        "sections": detect(i, [[a / FPS, b / FPS] for a, b, _ in spans]),
        **reverb(v, i, spans, bleed_db, bleed_bands),
        **echo(v, spans),
    }
