import numpy as np

from .dsp import CENTERS, FPS, db

FLOOR = -60.0
GAP = 0.8
ECHO_CORR = 0.35
LOWS = (CENTERS >= 100) & (CENTERS <= 400)
MIDS = (CENTERS >= 800) & (CENTERS <= 2600)
HIGHS = (CENTERS >= 4000) & (CENTERS <= 13000)
NOTES = {0.25: "1/16", 1 / 3: "1/8 triplet", 0.375: "dotted 1/16", 0.5: "1/8", 2 / 3: "1/4 triplet", 0.75: "dotted 1/8", 1.0: "1/4", 1.5: "dotted 1/4", 2.0: "1/2"}


def gaps(spans, length: int) -> list[tuple[int, int, int]]:
    """(phrase start, held-note end, next phrase start) for phrases followed by at least GAP seconds of silence."""
    nexts = [s[0] for s in spans[1:]] + [length]
    return [(a, end, nxt) for (a, _, end), nxt in zip(spans, nexts) if nxt - end >= GAP * FPS]


def rt60(env_db: np.ndarray, stop_db: float) -> float:
    below = np.flatnonzero(env_db < stop_db)
    n = below[0] if len(below) else len(env_db)
    if n < 0.2 * FPS or env_db[0] - env_db[n - 1] < 10:
        return np.nan
    slope = np.polyfit(np.arange(n) / FPS, env_db[:n], 1)[0]
    return -60 / slope if slope < 0 else np.nan


def reverb(v, i, spans, bleed_db: float, bleed_bands: np.ndarray) -> dict:
    lv = db(np.convolve(v.k, np.ones(5) / 5, "same"))
    early, floor, decays, tail_b, body_b, noise_b, mid, side = [], [], [], 0, 0, 0, 0.0, 0.0
    for a, end, nxt in gaps(spans, len(v.k)):
        level = db(v.k[a:end].mean())
        w = slice(end + int(0.1 * FPS), end + int(0.7 * FPS))
        early.append(db(v.k[end + int(0.1 * FPS) : end + int(0.3 * FPS)].mean()) - level)
        floor.append(db(i.k[w].mean()) + bleed_db - level)
        stop = min(nxt, end + int(2.5 * FPS))
        decays.append(rt60(lv[end + int(0.1 * FPS) : stop], max(db(i.k[end:stop].mean()) + bleed_db + 6, level - 50)))
        tail_b = tail_b + v.bands[w].sum(0)
        body_b = body_b + v.bands[a:end].sum(0)
        noise_b = noise_b + i.bands[w].sum(0) * 10 ** (bleed_bands / 10)
        mid += v.mid[w].sum()
        side += v.side[w].sum()
    if not early:
        return {k: np.nan for k in ("tail_early", "tail_floor", "tail_rt60", "tail_highs", "tail_lows", "tail_width")}
    shape = np.where(tail_b > 4 * noise_b, db(tail_b) - db(body_b), np.nan)
    rel = lambda band: float(np.nanmean(shape[band]) - np.nanmean(shape[MIDS])) if np.isfinite(shape[band]).any() and np.isfinite(shape[MIDS]).any() else np.nan
    finite = [d for d in decays if np.isfinite(d)]
    return {
        "tail_early": float(max(np.median(early), FLOOR)),
        "tail_floor": float(np.median(floor)),
        "tail_rt60": float(np.median(finite)) if finite else np.nan,
        "tail_highs": rel(HIGHS),
        "tail_lows": rel(LOWS),
        "tail_width": float(max(db(side) - db(mid), FLOOR)) if np.median(early) > FLOOR else FLOOR,
    }


def echo(v, spans, max_delay: float = 1.0) -> dict:
    """A delay shows up as the phrase's last onsets repeating in the silence after it; reverb has no onsets."""
    flux = np.diff(np.convolve(v.k, np.ones(3) / 3, "same"), prepend=0).clip(0)
    lags = np.arange(int(0.06 * FPS), int(max_delay * FPS))
    usable, scores = [], []
    for a, end, nxt in gaps(spans, len(v.k)):
        src = flux[max(a, end - int(FPS)) : end]
        hit = flux[end:nxt]
        if src.sum() > 0 and v.k[end + int(0.1 * FPS) : nxt - 5].mean() > 1e-5 * v.k[a:end].mean():
            usable.append((a, end, nxt))
            scores.append([onset_match(src, hit, lag) for lag in lags])
    none = {"delay": np.nan, "delay_level": np.nan, "delay_feedback": np.nan}
    if len(usable) < 3:
        return none
    scores = np.array(scores)
    total = scores.sum(0)
    best = int(np.argmax(total))
    if total[best] < 2 * np.median(total) or total[best] / len(scores) < ECHO_CORR:
        return none
    lag = int(lags[best])
    level, feedback = [], []
    for a, end, nxt in usable:
        if nxt - end < 2 * lag + 3 or end - a < lag:
            continue
        src = v.k[end - lag : end].mean()
        w1, w2 = v.k[end + 3 : end + lag].mean(), v.k[end + lag + 3 : end + 2 * lag].mean()
        ratio = min(w2 / max(w1, 1e-12), 0.9)
        level.append(db(w1 * (1 - ratio)) - db(src))
        feedback.append(db(ratio))
    if not level:
        return {**none, "delay": lag / FPS}
    return {"delay": lag / FPS, "delay_level": float(np.median(level)), "delay_feedback": float(np.median(feedback))}


def onset_match(src: np.ndarray, hit: np.ndarray, lag: int) -> float:
    """Correlation of `hit` with `src` delayed by `lag`, over the part of `src` whose echo lands in the gap."""
    start = max(0, len(src) - lag)
    h = hit[start + lag - len(src) :][: len(src) - start]
    s = src[start : start + len(h)]
    norm = np.sqrt((s @ s) * (h @ h))
    return float(s @ h / norm) if norm > 0 else 0.0


def tempo(inst_k: np.ndarray) -> float:
    flux = np.diff(db(inst_k), prepend=0).clip(0)
    flux -= flux.mean()
    lags = np.arange(int(FPS * 60 / 200), int(FPS * 60 / 70))
    ac = np.array([flux[:-lag] @ flux[lag:] for lag in lags])
    return float(60 * FPS / lags[np.argmax(ac)])


def note_name(seconds: float, bpm: float) -> str:
    beats = seconds * bpm / 60
    value, name = min(NOTES.items(), key=lambda kv: abs(np.log(beats / kv[0])))
    return f"{name} at {bpm:.0f} BPM" if abs(beats / value - 1) < 0.05 else f"free time ({beats:.2f} beats at {bpm:.0f} BPM)"
