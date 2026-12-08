"""Usage: python3 -m tests.mutants"""
import subprocess
import sys
from pathlib import Path

MUTANTS = [
    ("meek/compare.py", "u[2] - r[2] for u, r", "r[2] - u[2] for u, r", "level sign"),
    ("meek/compare.py", "-(d - level_d)) for (u, _), d", "(d - level_d)) for (u, _), d", "ride sign"),
    ("meek/compare.py", "lambda r: r[mask] - r[mask].mean()", "lambda r: r[mask]", "eq shape-only fit"),
    ("meek/compare.py", 'if up else "more compressed', 'if not up else "more compressed', "compression advice"),
    ("meek/compare.py", 'if at_floor(ref, "tail_early") else "dry"', 'if at_floor(ref, "tail_early") else ""', "dry reverb advice"),
    ("meek/compare.py", 'at_floor(user, "width") and not at_floor(ref, "width")', 'at_floor(user, "width")', "mono only if the original isn't"),
    ("meek/space.py", '"tail_floor": float(np.median(floor))', '"tail_floor": float(max(np.median(floor), FLOOR))', "bleed floor not clamped"),
    ("meek/space.py", "end + int(0.3 * FPS)].mean()) - level)", "end + int(0.1 * FPS) + 1].mean()) - level)", "tail window"),
    ("meek/features.py", "np.percentile(seg, 90) - np.percentile(seg, 10)", "np.percentile(seg, 90) - np.percentile(seg, 50)", "micro percentile"),
    ("meek/features.py", "db(v.side[sung].sum()) - db(v.mid[sung].sum())", "db(v.mid[sung].sum()) - db(v.side[sung].sum())", "width"),
    ("meek/features.py", "np.fft.irfft(mid_power, N, axis=-1)", "np.fft.irfft(mid_power, 2 * N, axis=-1)[:, :N]", "pitch fft length"),
    ("meek/features.py", "if piece[1] - piece[0] >= 0.3 * FPS]", "if piece[1] - piece[0] >= 3 * FPS]", "phrase min length"),
    ("meek/dsp.py", "yield start, f - ride[None, :, None] * gi", "yield start, f - gi", "per-frame ride"),
    ("meek/dsp.py", "ride = np.median(", "ride = np.mean(", "ride is a median"),
    ("meek/features.py", "if off < np.median(offsets) - 12:", "if False:", "drop bleed phrases"),
    ("meek/features.py", "if lo > 0 and hi < b - a and hi - lo >= 0.4 * FPS:", "if False:", "split phrases on tails"),
    ("meek/space.py", "return -60 / slope if slope < 0", "return 60 / slope if slope < 0", "rt60 sign"),
    ("meek/space.py", "np.nanmean(shape[band]) - np.nanmean(shape[MIDS])", "np.nanmean(shape[band])", "reverb tone relative to mids"),
    ("meek/space.py", "ECHO_CORR = 0.35", "ECHO_CORR = 0.0", "delay needs echoes that correlate with the phrase"),
    ("meek/compare.py", "TAIL_ROOM = 16.0", "TAIL_ROOM = 6.0", "decay, tone and delay need tail room over the bleed"),
    ("meek/space.py", "lag = int(lags[best])", "lag = int(lags[best]) + 5", "delay time"),
    ("meek/sections.py", "SAME = 0.3", "SAME = 3.0", "section labels"),
    ("meek/sections.py", "if merged and merged[-1][2] == name:", "if False:", "merge same sections"),
    ("meek/compare.py", "yours = float(np.median([u for u, _ in inside])) - level_d", "yours = float(np.median([u for u, _ in inside]))", "section after level change"),
    ("meek/plot.py", 'for (a, b), p in zip(pts, ph):', 'for (a, b), p in zip(pts[1:], ph):', "chart markers"),
    ("meek/dsp.py", "fine, _ = xcorr_lag(", "fine, _ = 0, xcorr_lag(", "fine alignment"),
    ("meek/dsp.py", "BAND_MATRIX[FREQS < CENTERS[0] * 2 ** (-1 / 6)] = 0", "BAND_MATRIX[:] = BAND_MATRIX[::-1]", "band layout"),
]


def main() -> int:
    survivors = []
    for path, old, new, name in MUTANTS:
        p = Path(path)
        original = p.read_text()
        if old not in original:
            print(f"STALE  {name}: pattern not found")
            survivors.append(name)
            continue
        p.write_text(original.replace(old, new, 1))
        try:
            result = subprocess.run([sys.executable, "-m", "unittest", "-q", "tests.test_meek"], capture_output=True, text=True)
        finally:
            p.write_text(original)
        caught = result.returncode != 0
        print(f"{'caught' if caught else 'MISSED'} {name}")
        if not caught:
            survivors.append(name)
    print(f"{len(MUTANTS) - len(survivors)}/{len(MUTANTS)} mutants caught")
    return 1 if survivors else 0


if __name__ == "__main__":
    sys.exit(main())
