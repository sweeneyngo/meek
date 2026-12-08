"""Usage: python3 -m tests.oracle_real OFFVOCAL VOCAL WORKDIR"""
import json
import os
import subprocess
import sys

import numpy as np

from tests import fx
from meek import dsp, features

CHAIN_EQ = [{"kind": "bell", "freq": 400, "gain": -3.0, "bw": 1.0}, {"kind": "bell", "freq": 3150, "gain": 4.0, "bw": 1.0}, {"kind": "high shelf", "freq": 8000, "gain": 3.0}]


CHAIN_SPACE = {"rt60": 1.6, "reverb_highs_db": -4.0, "delay": 0.4, "delay_db": -16.0, "feedback_db": -6.0}


def chain(v: np.ndarray) -> np.ndarray:
    level = dsp.db(np.percentile(v[0] ** 2, 99.5))
    dry = fx.compress(fx.eq(v, CHAIN_EQ), level - 12, 4.0)
    c = CHAIN_SPACE
    echoes = fx.delay(dry, c["delay"], c["delay_db"], c["feedback_db"]) - dry
    return fx.reverb(dry, rt60=c["rt60"], wet_db=-12, highs_db=c["reverb_highs_db"]) + echoes


def run(*args: str) -> str:
    return subprocess.run([sys.executable, "-m", "meek", *args], capture_output=True, text=True, check=True).stdout


def main(off_path: str, vocal_path: str, work: str) -> None:
    os.makedirs(work, exist_ok=True)
    os.environ["MEEK_HOME"] = os.path.join(work, "home")
    inst = dsp.load(off_path)
    dry = dsp.shift(dsp.load(vocal_path), 0, inst.shape[1])
    wet = chain(dry)
    it = features.track(inst)
    level = features.profile(features.track(wet, True), it)["level"]
    gain = 10 ** ((-4 - level) / 20)
    wet, dry = wet * gain, dry * gain
    truth = features.profile(features.track(wet, True), it)
    paths = {k: os.path.join(work, f"{k}.wav") for k in ("off", "full", "wet", "dry", "wet_plus3", "wet_ride", "off_m", "full_m")}
    ride_at = truth["phrases"][5]
    ride = wet.copy()
    a, b = int(ride_at[0] * dsp.SR), int(ride_at[1] * dsp.SR)
    ride[:, a:b] *= 10 ** (4 / 20)
    mastered_inst = fx.limit(inst * 1.6)
    for k, x in {"off": inst, "full": inst + wet, "wet": wet, "dry": dry, "wet_plus3": wet * 10 ** (3 / 20), "wet_ride": ride, "off_m": mastered_inst, "full_m": fx.limit(inst * 1.6 + wet)}.items():
        dsp.save(paths[k], x)
    full_mp3 = os.path.join(work, "full_m.mp3")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", paths["full_m"], "-ar", "44100", "-b:a", "320k", full_mp3], check=True)

    keys = ("level", "spread", "micro", "tail_early", "tail_rt60", "tail_highs", "tail_width", "width", "sib_peak", "presence_p10", "delay", "delay_level", "delay_feedback")
    print("truth:", {k: round(truth[k], 2) for k in keys})
    refs = {"ideal": (paths["full"], paths["off"]), "mastered": (full_mp3, paths["off_m"]), "mastered_wav": (paths["full_m"], paths["off_m"])}
    pre_limiter = {"ideal": inst, "mastered": inst * 1.6, "mastered_wav": inst * 1.6}
    for song, (full, off) in refs.items():
        print(run("reference", song, "--full", full, "--inst", off).strip())
        prof = json.load(open(os.path.join(work, "home/songs", song, "reference.json")))["profile"]
        same = features.profile(features.track(wet, True), features.track(pre_limiter[song]), spans=prof["spans"])
        print("  error vs truth on same phrases:", {k: round(prof[k] - same[k], 2) for k in keys})
        print("  tone error rms dB (>=300 Hz):", round(float(np.sqrt(np.mean((np.array(prof["tone"]) - np.array(same["tone"]))[dsp.CENTERS >= 300] ** 2))), 2))
    for name in ("wet", "wet_plus3", "wet_ride", "dry"):
        print(f"\n===== check ideal --vocal {name}")
        print(run("check", "ideal", "--vocal", paths[name]))
    print("\n===== check mastered --vocal dry")
    print(run("check", "mastered", "--vocal", paths["dry"]))
    print(f"\nride phrase: {ride_at[0]:.1f}-{ride_at[1]:.1f} s +4 dB; chain EQ: {CHAIN_EQ}; space: {CHAIN_SPACE}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
