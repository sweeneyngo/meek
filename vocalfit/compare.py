import numpy as np

from .dsp import CENTERS, K_BAND, SR, biquad_power, db
from .features import FLOOR

TOL = {"level": 1.0, "spread": 1.5, "micro": 1.0, "presence_p10": 2.0, "sib_peak": 2.0, "tail_early": 3.0, "tail_decay": 3.0, "width": 3.0}
RIDE_MIN = 1.5
MISSING = 20.0
SHELVES = {"low shelf": (200, 300, 400), "high shelf": (3000, 5000, 8000, 10000)}
BELL_WIDTHS = (0.5, 1.0, 2.0)


def biquad(kind: str, freq: float, gain: float, bw: float = 1.0):
    a_ = 10 ** (gain / 40)
    w = 2 * np.pi * freq / SR
    cw = np.cos(w)
    if kind == "bell":
        alpha = np.sin(w) * np.sinh(np.log(2) / 2 * bw * w / np.sin(w))
        return np.array([1 + alpha * a_, -2 * cw, 1 - alpha * a_]), np.array([1 + alpha / a_, -2 * cw, 1 - alpha / a_])
    s = np.sqrt(2 * a_) * np.sin(w)
    sign = 1 if kind == "high shelf" else -1
    b = a_ * np.array([(a_ + 1) + sign * (a_ - 1) * cw + s, -2 * sign * ((a_ - 1) + sign * (a_ + 1) * cw), (a_ + 1) + sign * (a_ - 1) * cw - s])
    a = np.array([(a_ + 1) - sign * (a_ - 1) * cw + s, 2 * sign * ((a_ - 1) - sign * (a_ + 1) * cw), (a_ + 1) - sign * (a_ - 1) * cw - s])
    return b, a


def response(band: dict, freqs=CENTERS) -> np.ndarray:
    return db(biquad_power(*biquad(band["kind"], band["freq"], band["gain"], band.get("bw", 1.0)), freqs))


def fit_eq(target: np.ndarray, mask: np.ndarray, floor_hz: float, max_bands: int = 4) -> tuple[list[dict], float, float]:
    """Shape only: overall level is applied by the level step (see eq_level_change)."""
    candidates = [{"kind": "bell", "freq": float(f), "bw": bw} for f in CENTERS[mask] for bw in BELL_WIDTHS]
    candidates += [{"kind": k, "freq": float(f)} for k, fs in SHELVES.items() for f in fs if f >= floor_hz]
    centered = lambda r: r[mask] - r[mask].mean()
    unit = [centered(response({**c, "gain": 6.0}) / 6) for c in candidates]
    rms = lambda r: float(np.sqrt(np.mean(r**2))) if r.size else 0.0
    residual = centered(target)
    start, bands = rms(residual), []
    for _ in range(max_bands):
        scored = []
        for c, u in zip(candidates, unit):
            g = float(np.clip(residual @ u / max(u @ u, 1e-9), -12, 12))
            scored.append((rms(residual - g * u), g, c))
        err, gain, best = min(scored, key=lambda t: t[0])
        if abs(gain) < 1.0 or rms(residual) - err < 0.25:
            break
        band = {**best, "gain": round(gain, 1)}
        residual = residual - centered(response(band))
        bands.append(band)
    return bands, start, rms(residual)


def eq_level_change(bands: list[dict], band_power: np.ndarray) -> float:
    weighted = 10 ** (np.asarray(band_power) / 10) * K_BAND
    gain = sum((response(b) for b in bands), np.zeros(len(CENTERS)))
    return float(db((weighted * 10 ** (gain / 10)).sum()) - db(weighted.sum()))


def bootstrap_median(x: np.ndarray, n: int = 1000) -> tuple[float, float]:
    meds = np.median(np.random.default_rng(0).choice(x, (n, len(x))), axis=1)
    return float(np.percentile(meds, 2.5)), float(np.percentile(meds, 97.5))


def stamp(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:04.1f}"


def state(key: str, ref: dict, user: dict) -> str:
    at_floor = lambda p, k: p[k] <= FLOOR + 0.5
    if key == "width":
        return "mono" if at_floor(user, "width") and not at_floor(ref, "width") else ""
    if not key.startswith("tail"):
        return ""
    if not (np.isfinite(ref["tail_early"]) and np.isfinite(user["tail_early"])):
        return "unmeasured"
    if ref["tail_early"] < ref["tail_floor"] + 6:
        return "bleedy"
    return "dry" if at_floor(user, "tail_early") and not at_floor(ref, "tail_early") else ""


def advise(key: str, d: float, r: float, ratio: float, why: str) -> str:
    if why:
        return {
            "unmeasured": "no phrase gaps of 0.8 s or more to measure",
            "bleedy": "reference too bleedy to judge reverb",
            "dry": f"yours is dry: add reverb until the tail sits ~{-r:.0f} dB under the phrase" if key == "tail_early" else "n/a until there's a tail",
            "mono": f"yours is mono: add stereo returns (original side/mid {r:.0f} dB)",
        }[why]
    if abs(d) < TOL[key]:
        return "ok"
    up = d > 0
    return {
        "level": f"{'lower' if up else 'raise'} the vocal {abs(d):.1f} dB",
        "spread": "phrase levels swing more than the original: ride the phrases below" if up else "phrase levels are flatter than the original: ease the leveling",
        "micro": f"compress harder: ~{ratio:.1f}x your current ratio, or ~{d:.0f} dB more gain reduction on peaks" if up else "more compressed than the original: ease ratio or threshold",
        "presence_p10": "pokes out of 1-5 kHz more than the original" if up else "buried in 1-5 kHz at its quietest moments: apply the EQ, then duck the inst's 1-5 kHz under the vocal",
        "sib_peak": f"esses {d:.1f} dB hotter than the original: de-ess more" if up else "esses duller than the original: ease the de-esser or add air",
        "tail_early": f"{'lower' if up else 'raise'} reverb sends ~{abs(d):.0f} dB",
        "tail_decay": "tail rings longer than the original: shorten decay" if up else "tail dies faster than the original: lengthen decay",
        "width": "wider than the original: narrow the returns" if up else "narrower than the original: wider/stereo returns or doubles",
    }[key]


def report(name: str, ref: dict, user: dict, house: dict | None, house_n: int, lag_ms: float, corr: float) -> str:
    pairs = list(zip(user["phrases"], ref["phrases"]))
    missing = [u for u, r in pairs if u[2] - r[2] < -MISSING]
    pairs = [(u, r) for u, r in pairs if u[2] - r[2] >= -MISSING]
    diffs = np.array([u[2] - r[2] for u, r in pairs])
    level_d = float(np.median(diffs))
    swing = lambda offs: float(np.percentile(offs, 90) - np.percentile(offs, 10))
    ref_level, ref_swing = float(np.median([r[2] for _, r in pairs])), swing([r[2] for _, r in pairs])

    rf0, uf0 = ref["f0"], user["f0"]
    pitched = bool(np.isfinite(rf0[1]) and np.isfinite(uf0[1]))
    floor_hz = 1.5 * max(rf0[1], uf0[1]) if pitched else 500.0
    target = np.array(ref["tone"]) - np.array(user["tone"])
    mask = (CENTERS >= floor_hz) & (np.array(ref["band_snr"]) - np.array(ref["bleed_bands"]) >= 6)
    bands, before, after = fit_eq(target, mask, floor_hz)
    level_after_eq = level_d + eq_level_change(bands, user["band_power"])

    decay = lambda p: p["tail_late"] - p["tail_early"]
    h = house or {}
    get = lambda p, k: p[k] if k in p else float("nan")
    metrics = [
        ("level", "Level vs inst, after the EQ below", ref_level, ref_level + level_d, get(h, "level"), level_after_eq),
        ("spread", "Phrase-to-phrase swing (p90-p10)", ref_swing, swing([u[2] for u, _ in pairs]), get(h, "spread"), None),
        ("micro", "Syllable dynamics (p90-p10)", ref["micro"], user["micro"], get(h, "micro"), None),
        ("presence_p10", "Presence 1-5k, worst 10%, level-matched", ref["presence_p10"], user["presence_p10"], get(h, "presence_p10"), user["presence_p10"] - ref["presence_p10"] - level_d),
        ("sib_peak", "Esses 5-10k vs inst p99, level-matched", ref["sib_peak"], user["sib_peak"], get(h, "sib_peak"), user["sib_peak"] - ref["sib_peak"] - level_d),
        ("tail_early", "Reverb level 0.1-0.3 s after phrase", ref["tail_early"], user["tail_early"], get(h, "tail_early"), None),
        ("tail_decay", "Reverb decay (0.3-0.7 s vs 0.1-0.3 s)", decay(ref), decay(user), decay(h) if house else float("nan"), None),
        ("width", "Stereo width (side/mid)", ref["width"], user["width"], get(h, "width"), None),
    ]

    lines = [f"vocalfit: {name}: your vocal vs the original", ""]
    lines.append(f"alignment: your vocal shifted {lag_ms:+.0f} ms (onset match {corr:.2f}); measured over {len(diffs)} of the original's {len(ref['phrases'])} phrases")
    if missing:
        stamps = ", ".join(f"{stamp(u[0])}-{stamp(u[1])}" for u in missing[:8]) + (" ..." if len(missing) > 8 else "")
        lines.append(f"skipped {len(missing)} phrases where yours is >{MISSING:.0f} dB quieter than the original (missing line, or bleed in the reference): {stamps}")
    lines.append(f"reference bleed: {ref['bleed']:.0f} dB vs inst (lower is cleaner)")
    lo, hi = bootstrap_median(diffs)
    lines.append(f"level difference before EQ: {level_d:+.1f} dB (95% interval {lo:+.1f} to {hi:+.1f})")
    lines += ["", f"{'':42} {'orig':>7} {'yours':>7} {'house':>7} {'diff':>6}  action"]
    for key, label, r, u, hv, delta in metrics:
        d = u - r if delta is None else delta
        advice = advise(key, d, r, user["micro"] / max(ref["micro"], 0.1), state(key, ref, user))
        lines.append(f"{label:42} {r:7.1f} {u:7.1f} {hv:7.1f} {d:+6.1f}  {advice}")
    if house:
        lines.append(f"(house = median of your {house_n} reference songs)")

    if not pitched:
        lines += ["", "No pitch found in one of the vocals, so the EQ fit starts at a fixed 500 Hz."]
    if not mask.any():
        lines += ["", "Tone: no bands where the original vocal clears the reference bleed by 6 dB; can't fit an EQ"]
    else:
        lines += ["", f"Tone: EQ to match the original's balance, fitted {floor_hz:.0f} Hz-{CENTERS[mask].max() / 1000:.1f} kHz"]
        lines.append(f"  shape mismatch {before:.1f} dB rms -> {after:.1f} dB rms with these bands (ReaEQ):")
        for b in bands:
            width = f"  bandwidth {b['bw']:.1f} oct" if b["kind"] == "bell" else ""
            lines.append(f"    {b['kind']:10} {b['freq']:7.0f} Hz  {b['gain']:+5.1f} dB{width}")
        if not bands:
            lines.append("    none needed")
    label = lambda f: f"{f / 1000:.3g}k" if f >= 1000 else f"{f:.0f}"
    lines.append("  yours minus original by band (dB): " + " ".join(f"{label(f)}:{-t:+.0f}" for f, t, m in zip(CENTERS, target - target[mask].mean(), mask) if m))

    semis = 12 * np.log2(uf0[1] / rf0[1]) if np.isfinite(rf0[1]) and np.isfinite(uf0[1]) else float("nan")
    lines += ["", f"Voice: original {rf0[0]:.0f}-{rf0[2]:.0f} Hz, yours {uf0[0]:.0f}-{uf0[2]:.0f} Hz ({semis:+.0f} semitones); below {floor_hz:.0f} Hz tone depends on the voice, so it isn't matched"]
    if np.isfinite(uf0[0]):
        lines.append(f"  high-pass around {0.8 * uf0[0]:.0f} Hz (your lowest note is {uf0[0]:.0f} Hz; energy below it is {user['sub_bass']:.0f} dB of the vocal)")

    rides = [(u[0], u[1], -(d - level_d)) for (u, _), d in zip(pairs, diffs) if abs(d - level_d) >= RIDE_MIN]
    lines += ["", f"Phrase rides to apply after the level change ({len(rides)} off by >= {RIDE_MIN} dB):"]
    lines += [f"  {stamp(s)}-{stamp(e)}  {d:+.1f} dB" for s, e, d in rides] or ["  none"]
    return "\n".join(lines)
