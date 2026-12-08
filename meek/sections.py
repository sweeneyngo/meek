import re

import numpy as np

from .dsp import FPS, db

BLOCK = 0.5
KERNEL = 6.0
MIN_SECTION = 8.0
SAME = 0.3


def block_features(inst) -> np.ndarray:
    blk = int(BLOCK * FPS)
    n = len(inst.k) // blk
    bands = db(inst.bands[: n * blk].reshape(n, blk, -1).mean(1))
    loud = db(inst.k[: n * blk].reshape(n, blk).mean(1))
    x = np.c_[bands - bands.mean(1, keepdims=True), loud]
    return (x - x.mean(0)) / (x.std(0) + 1e-9)


def unit(x: np.ndarray) -> np.ndarray:
    return x / (np.linalg.norm(x, axis=-1, keepdims=True) + 1e-9)


def novelty(x: np.ndarray) -> np.ndarray:
    """Foote novelty: a checkerboard kernel slid along the self-similarity diagonal."""
    half = int(KERNEL / BLOCK)
    taper = np.exp(-0.5 * (np.linspace(-2, 2, 2 * half)) ** 2)
    sign = np.sign(np.r_[-np.ones(half), np.ones(half)])
    kernel = np.outer(sign, sign) * np.outer(taper, taper)
    u = unit(x)
    sim = np.pad(u @ u.T, half)
    return np.array([(kernel * sim[t : t + 2 * half, t : t + 2 * half]).sum() for t in range(len(x))])


def boundaries(nov: np.ndarray) -> list[int]:
    gap = int(MIN_SECTION / BLOCK)
    threshold = nov.mean() + 0.5 * nov.std()
    picked: list[int] = []
    for t in np.argsort(nov)[::-1]:
        if nov[t] < threshold:
            break
        if gap <= t <= len(nov) - gap and all(abs(t - p) >= gap for p in picked):
            picked.append(int(t))
    return sorted(picked)


def snap(t: float, phrases: list) -> float:
    for start, end, *_ in phrases:
        if start < t < end:
            return start if t - start <= end - t else end
    return t


def label(x: np.ndarray, cuts: list[int]) -> list[str]:
    edges = [0, *cuts, len(x)]
    means = [x[a:b].mean(0) for a, b in zip(edges, edges[1:])]
    names: list[str] = []
    for m in means:
        match = next((names[j] for j in range(len(names)) if np.sqrt(np.mean((means[j] - m) ** 2)) <= SAME), None)
        names.append(match or chr(ord("A") + len(set(names))))
    return names


def detect(inst, phrases: list) -> list[list]:
    x = block_features(inst)
    cuts = boundaries(novelty(x))
    names = label(x, cuts)
    times = [0.0, *(snap(c * BLOCK, phrases) for c in cuts), len(inst.k) / FPS]
    return annotate(inst, merge(times, names))


def merge(times: list[float], names: list[str]) -> list[list]:
    merged: list[list] = []
    for a, b, name in zip(times, times[1:], names):
        if merged and merged[-1][2] == name:
            merged[-1][1] = b
        elif b - a > 1.0:
            merged.append([a, b, name])
    return merged


def parse(text: str, inst) -> list[list]:
    """'0:00 Intro, 0:14 Verse 1, 0:45 Chorus' -> sections; each runs until the next one starts."""
    marks = []
    for part in text.split(","):
        m = re.fullmatch(r"\s*(?:(\d+):)?(\d+(?:\.\d+)?)\s*(.*?)\s*", part)
        if not m:
            raise SystemExit(f"can't read section marker '{part.strip()}': use 'm:ss name'")
        marks.append((60 * int(m.group(1) or 0) + float(m.group(2)), m.group(3) or f"section {len(marks) + 1}"))
    marks.sort()
    song = len(inst.k) / FPS
    if marks[-1][0] >= song:
        raise SystemExit(f"section marker at {marks[-1][0]:.1f} s is past the end of the song ({song:.1f} s)")
    ends = [t for t, _ in marks[1:]] + [len(inst.k) / FPS]
    return annotate(inst, [(t, e, name) for (t, name), e in zip(marks, ends)])


def annotate(inst, sections) -> list[list]:
    overall = db(inst.k.mean())
    return [[a, b, name, float(db(inst.k[int(a * FPS) : int(b * FPS)].mean()) - overall)] for a, b, name in sections]
