import json
import os
import time
from dataclasses import asdict
from pathlib import Path

import numpy as np

from . import dsp, sections
from .compare import report
from .plot import timeline
from .features import Track, bleed, profile, track

HOME = Path(os.environ.get("MEEK_HOME", Path.home() / ".local/share/meek"))
SCALARS = ("level", "spread", "micro", "presence_p10", "sib_peak", "tail_early", "tail_rt60", "tail_highs", "tail_lows", "tail_width", "width")


def song_dir(name: str) -> Path:
    return HOME / "songs" / name


def align_to(target: np.ndarray, target_k: np.ndarray, x: np.ndarray, fine: bool) -> tuple[np.ndarray, int, float]:
    x_env = dsp.envelope(track(x).k)
    lag, corr = dsp.coarse_lag(dsp.envelope(target_k), x_env)
    if fine:
        lag = dsp.fine_lag(target, x, lag, x_env)
    return dsp.shift(x, lag, target.shape[1]), lag, corr


def separate(mix: np.ndarray, inst: np.ndarray, inst_track: Track) -> tuple[np.ndarray, Track, float, np.ndarray, int, float]:
    aligned, lag, corr = align_to(inst, inst_track.k, mix, fine=True)
    vocal = dsp.subtract(aligned, inst)
    vt = track(vocal, with_pitch=True)
    return vocal, vt, *bleed(vt, inst_track), lag, corr


def reference(name: str, full: str, inst_path: str, stem: str | None, save_vocal: str | None, section_marks: str | None) -> dict:
    inst = dsp.load(inst_path)
    it = track(inst)
    if stem:
        full_aligned, lag, corr = align_to(inst, it.k, dsp.load(full), fine=True)
        vocal, _, _ = align_to(full_aligned, track(full_aligned).k, dsp.load(stem), fine=True)
        vt, bleed_db, bleed_bands = track(vocal, with_pitch=True), -120.0, None
    else:
        vocal, vt, bleed_db, bleed_bands, lag, corr = separate(dsp.load(full), inst, it)
    if save_vocal:
        dsp.save(save_vocal, vocal)
    prof = profile(vt, it, bleed_db, bleed_bands)
    if section_marks:
        prof["sections"] = sections.parse(section_marks, it)
    meta = {"full": str(Path(full).resolve()), "inst": str(Path(inst_path).resolve()), "stem": stem, "lag_ms": 1000 * lag / dsp.SR, "onset_corr": corr}
    out = song_dir(name)
    out.mkdir(parents=True, exist_ok=True)
    (out / "reference.json").write_text(json.dumps({"meta": meta, "profile": prof}, indent=1))
    np.savez(out / "tracks.npz", **{f"inst_{k}": v for k, v in asdict(it).items()}, ref_k=vt.k)
    return {"meta": meta, "profile": prof}


def load_reference(name: str) -> tuple[dict, Track, np.ndarray]:
    d = song_dir(name)
    if not (d / "reference.json").exists():
        raise SystemExit(f"no reference for '{name}': run `meek reference {name} --full ... --inst ...` first")
    ref = json.loads((d / "reference.json").read_text())
    arrays = np.load(d / "tracks.npz")
    it = Track(**{k.removeprefix("inst_"): arrays[k] for k in arrays.files if k.startswith("inst_")})
    return ref, it, arrays["ref_k"]


def house() -> tuple[dict | None, int]:
    refs = [json.loads(p.read_text())["profile"] for p in (HOME / "songs").glob("*/reference.json")]
    if len(refs) < 2:
        return None, len(refs)
    return {k: float(np.nanmedian([r[k] for r in refs])) for k in SCALARS}, len(refs)


def check(name: str, vocal_path: str | None, mix_path: str | None, save_vocal: str | None) -> str:
    ref, it, ref_k = load_reference(name)
    if mix_path:
        inst = dsp.load(ref["meta"]["inst"])
        vocal, vt, bleed_db, bleed_bands, lag, corr = separate(dsp.load(mix_path), inst, it)
    else:
        raw = dsp.load(vocal_path)
        length = dsp.HOP * (len(it.k) - 1)
        lag, corr = dsp.coarse_lag(dsp.envelope(ref_k), dsp.envelope(track(raw).k))
        vocal = dsp.shift(raw, lag, length)
        vt, bleed_db, bleed_bands = track(vocal, with_pitch=True), -120.0, None
    if save_vocal:
        dsp.save(save_vocal, vocal)
    prof = profile(vt, it, bleed_db, bleed_bands, spans=ref["profile"]["spans"])
    h, n = house()
    text, data = report(name, ref["profile"], prof, h, n, 1000 * lag / dsp.SR, corr)
    plot = song_dir(name) / "timeline.html"
    plot.write_text(timeline(name, data))
    text += f"\n\nTimeline chart: {plot}"
    entry = {"time": time.strftime("%Y-%m-%dT%H:%M:%S"), "input": str(Path(mix_path or vocal_path).resolve()), **{k: prof[k] for k in SCALARS}}
    with open(song_dir(name) / "checks.jsonl", "a") as f:
        f.write(json.dumps(entry) + "\n")
    return text


def baseline() -> str:
    lines = [f"{'song':24} {'':6} " + " ".join(f"{k:>12}" for k in SCALARS)]
    for d in sorted((HOME / "songs").glob("*")):
        prof = json.loads((d / "reference.json").read_text())["profile"]
        lines.append(f"{d.name:24} {'orig':6} " + " ".join(f"{prof[k]:12.1f}" for k in SCALARS))
        checks = (d / "checks.jsonl").read_text().splitlines() if (d / "checks.jsonl").exists() else []
        if checks:
            last = json.loads(checks[-1])
            lines.append(f"{'':24} {'yours':6} " + " ".join(f"{last[k]:12.1f}" for k in SCALARS))
    h, n = house()
    if h:
        lines.append(f"{'house median':24} {f'n={n}':6} " + " ".join(f"{h[k]:12.1f}" for k in SCALARS))
    return "\n".join(lines)
