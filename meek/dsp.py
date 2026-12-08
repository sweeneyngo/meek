import subprocess

import numpy as np

SR = 48000
N = 2048
HOP = 480
FPS = SR / HOP
CHUNK = 1024
FREQS = np.fft.rfftfreq(N, 1 / SR)
WIN = np.hanning(N + 1)[:N].astype(np.float32)

CENTERS = 1000 * 2 ** (np.arange(-11, 13) / 3)
BAND_OF_BIN = np.searchsorted(CENTERS * 2 ** (1 / 6), FREQS)
BAND_MATRIX = (BAND_OF_BIN[:, None] == np.arange(len(CENTERS))[None, :]).astype(np.float32)
BAND_MATRIX[FREQS < CENTERS[0] * 2 ** (-1 / 6)] = 0


def load(path: str) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"],
        capture_output=True,
        check=True,
    ).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).T.copy()


def save(path: str, x: np.ndarray) -> None:
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-c:a", "pcm_s24le", path],
        input=np.ascontiguousarray(x.T, np.float32).tobytes(),
        check=True,
    )


def db(x):
    return 10 * np.log10(np.maximum(x, 1e-12))


def biquad_power(b, a, f):
    z = np.exp(-2j * np.pi * f / SR)
    return np.abs(np.polyval(b[::-1], z) / np.polyval(a[::-1], z)) ** 2


K_WEIGHT = (
    biquad_power(np.array([1.53512485958697, -2.69169618940638, 1.19839281085285]), np.array([1, -1.69065929318241, 0.73248077421585]), FREQS)
    * biquad_power(np.array([1.0, -2.0, 1.0]), np.array([1, -1.99004745483398, 0.99007225036621]), FREQS)
).astype(np.float32)


K_BAND = (K_WEIGHT @ BAND_MATRIX) / BAND_MATRIX.sum(0)


def n_frames(length: int) -> int:
    return length // HOP + 1


def spectra(x: np.ndarray):
    count = n_frames(x.shape[-1])
    padded = np.pad(x, [(0, 0), (N // 2, N // 2 + HOP)])
    view = np.lib.stride_tricks.sliding_window_view(padded, N, axis=-1)[:, ::HOP][:, :count]
    for start in range(0, count, CHUNK):
        yield start, np.fft.rfft(view[:, start : start + CHUNK] * WIN, axis=-1)


def overlap_add(chunks, length: int) -> np.ndarray:
    out = np.zeros((2, length + N + HOP), np.float64)
    norm = np.zeros(length + N + HOP)
    for start, spec in chunks:
        frames = np.fft.irfft(spec, N, axis=-1) * WIN
        for i in range(frames.shape[1]):
            at = (start + i) * HOP
            out[:, at : at + N] += frames[:, i]
            norm[at : at + N] += WIN**2
    return (out / np.maximum(norm, 1e-3))[:, N // 2 : N // 2 + length].astype(np.float32)


def shift(x: np.ndarray, lag: int, length: int) -> np.ndarray:
    out = np.zeros((x.shape[0], length), np.float32)
    src = x[:, max(0, -lag) :]
    at = max(0, lag)
    take = min(src.shape[1], length - at)
    if take <= 0:
        raise ValueError(f"shifting by {lag / SR:+.1f} s leaves no overlap")
    out[:, at : at + take] = src[:, :take]
    return out


def xcorr_lag(a: np.ndarray, b: np.ndarray, max_lag: int) -> tuple[int, float]:
    size = 1 << int(np.ceil(np.log2(len(a) + len(b))))
    c = np.fft.irfft(np.fft.rfft(a, size) * np.conj(np.fft.rfft(b, size)), size)
    lags = np.r_[np.arange(0, max_lag + 1), np.arange(-max_lag, 0)]
    best = lags[np.argmax(c[lags])]
    return int(best), float(c[best] / np.sqrt((a**2).sum() * (b**2).sum() + 1e-12))


def envelope(k: np.ndarray) -> np.ndarray:
    level = db(k)
    return np.maximum(level, np.percentile(level, 95) - 40)


def coarse_lag(target_env: np.ndarray, x_env: np.ndarray, max_seconds: float = 20.0) -> tuple[int, float]:
    onset = lambda e: np.diff(e, prepend=e[0]).clip(0)
    lag, corr = xcorr_lag(onset(target_env), onset(x_env), int(max_seconds * FPS))
    return lag * HOP, corr


def fine_lag(target: np.ndarray, x: np.ndarray, coarse: int, x_env: np.ndarray) -> int:
    seg = int(15 * FPS)
    power = np.cumsum(10 ** (x_env / 10))
    at = max(0, int(np.argmax(power[seg:] - power[:-seg]) * HOP) + coarse)
    moved = shift(x, coarse, target.shape[1]).mean(0)[at : at + seg * HOP]
    fine, _ = xcorr_lag(target.mean(0)[at : at + seg * HOP], moved, 2 * HOP)
    return coarse + fine


def subtract(full: np.ndarray, inst: np.ndarray) -> np.ndarray:
    """The per-frame ride tracks the mastering limiter; it's a median over bins so vocal-dominated bins can't drag it."""
    cross = np.zeros((2, N // 2 + 1), np.complex128)
    auto = np.zeros((2, N // 2 + 1))
    for (_, f), (_, i) in zip(spectra(full), spectra(inst)):
        cross += (f * np.conj(i)).sum(1)
        auto += (np.abs(i) ** 2).sum(1)
    gain = (cross / np.maximum(auto, 1e-9))[:, None, :]

    def residual():
        for (start, f), (_, i) in zip(spectra(full), spectra(inst)):
            gi = gain * i
            ratio = np.real(f / np.where(gi == 0, 1, gi))
            ride = np.median(np.moveaxis(ratio, 1, 0).reshape(f.shape[1], -1), axis=1)
            yield start, f - ride[None, :, None] * gi

    return overlap_add(residual(), full.shape[1])
