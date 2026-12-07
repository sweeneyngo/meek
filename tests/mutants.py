"""Usage: python3 -m tests.mutants"""
import subprocess
import sys
from pathlib import Path

MUTANTS = [
    ("vocalfit/compare.py", "u[2] - r[2] for u, r", "r[2] - u[2] for u, r", "level sign"),
    ("vocalfit/compare.py", "-(d - level_d)) for (u, _), d", "(d - level_d)) for (u, _), d", "ride sign"),
    ("vocalfit/compare.py", "lambda r: r[mask] - r[mask].mean()", "lambda r: r[mask]", "eq shape-only fit"),
    ("vocalfit/compare.py", 'if up else "more compressed', 'if not up else "more compressed', "compression advice"),
    ("vocalfit/compare.py", '"dry" if at_floor(user, "tail_early")', '"" if at_floor(user, "tail_early")', "dry reverb advice"),
    ("vocalfit/compare.py", 'at_floor(user, "width") and not at_floor(ref, "width")', 'at_floor(user, "width")', "mono only if the original isn't"),
    ("vocalfit/features.py", '"tail_floor": float(np.median(floor))', '"tail_floor": med(floor)', "bleed floor not clamped"),
    ("vocalfit/features.py", "window(0.1, 0.3)", "window(0.0, 0.0)", "tail window"),
    ("vocalfit/features.py", "np.percentile(seg, 90) - np.percentile(seg, 10)", "np.percentile(seg, 90) - np.percentile(seg, 50)", "micro percentile"),
    ("vocalfit/features.py", "db(v.side[sung].sum()) - db(v.mid[sung].sum())", "db(v.mid[sung].sum()) - db(v.side[sung].sum())", "width"),
    ("vocalfit/features.py", "np.fft.irfft(mid_power, N, axis=-1)", "np.fft.irfft(mid_power, 2 * N, axis=-1)[:, :N]", "pitch fft length"),
    ("vocalfit/features.py", "if b - a >= 0.3 * FPS]", "if b - a >= 3 * FPS]", "phrase min length"),
    ("vocalfit/dsp.py", "yield start, f - ride[None, :, None] * gi", "yield start, f - gi", "per-frame ride"),
    ("vocalfit/dsp.py", "ride = np.median(", "ride = np.mean(", "ride is a median"),
    ("vocalfit/features.py", "if off < np.median(offsets) - 12:", "if False:", "drop bleed phrases"),
    ("vocalfit/dsp.py", "fine, _ = xcorr_lag(", "fine, _ = 0, xcorr_lag(", "fine alignment"),
    ("vocalfit/dsp.py", "BAND_MATRIX[FREQS < CENTERS[0] * 2 ** (-1 / 6)] = 0", "BAND_MATRIX[:] = BAND_MATRIX[::-1]", "band layout"),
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
            result = subprocess.run([sys.executable, "-m", "unittest", "-q", "tests.test_vocalfit"], capture_output=True, text=True)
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
