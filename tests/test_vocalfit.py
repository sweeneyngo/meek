import unittest

import numpy as np

from tests import fx
from vocalfit import dsp
from vocalfit.compare import fit_eq, report, response
from vocalfit.dsp import spectra
from vocalfit.features import FLOOR, pitch, profile, track

INST, VOCAL, PHRASES = fx.synth_song()
IT = track(INST)
REF = profile(track(VOCAL, True), IT)


def check(user: np.ndarray, ref: dict = REF) -> tuple[dict, str]:
    prof = profile(track(user, True), IT, spans=ref["spans"])
    return prof, report("test", ref, prof, None, 0, 0.0, 1.0)


def row(text: str, label: str) -> str:
    return next(line for line in text.splitlines() if line.startswith(label))


class Separation(unittest.TestCase):
    def test_subtract_recovers_vocal_from_shifted_eqd_full(self):
        full = dsp.shift(fx.eq(INST, [{"kind": "bell", "freq": 1000, "gain": 1.5, "bw": 2.0}]) * 0.9 + VOCAL, 1234, INST.shape[1] + 1234)
        env = dsp.envelope(track(full).k)
        coarse, _ = dsp.coarse_lag(dsp.envelope(IT.k), env)
        lag = dsp.fine_lag(INST, full, coarse, env)
        self.assertEqual(lag, -1234)
        vocal = dsp.subtract(dsp.shift(full, lag, INST.shape[1]), INST)
        err = dsp.db(((vocal - VOCAL) ** 2).mean()) - dsp.db((VOCAL**2).mean())
        self.assertLess(err, -30)

    def test_subtract_tracks_a_gain_ride(self):
        ride = np.repeat(10 ** (np.sin(np.linspace(0, 20, INST.shape[1] // 480 + 1)) / 20), 480)[: INST.shape[1]]
        vocal = dsp.subtract((INST + VOCAL) * ride, INST)
        err = dsp.db(((vocal - VOCAL * ride) ** 2).mean()) - dsp.db((VOCAL**2).mean())
        self.assertLess(err, -25)


    def test_quiet_bleed_is_not_a_phrase(self):
        bleed = VOCAL.copy()
        a, b = int(36.5 * dsp.SR), int(38.5 * dsp.SR)
        bleed[:, a:b] += INST[:, a:b] * 10 ** (-14 / 20)
        self.assertEqual(len(profile(track(bleed, True), IT)["phrases"]), len(PHRASES))


class Features(unittest.TestCase):
    def test_pitch_of_harmonic_tone(self):
        t = np.arange(dsp.SR) / dsp.SR
        tone = sum(np.sin(2 * np.pi * 150 * h * t) / h for h in range(1, 10)).astype(np.float32)
        _, s = next(spectra(np.stack([tone, tone])))
        f0 = pitch(np.abs(s[0]) ** 2)
        self.assertAlmostEqual(float(np.nanmedian(f0)), 150, delta=3)

    def test_phrases_match_the_synth(self):
        self.assertEqual(len(REF["phrases"]), len(PHRASES))
        for (a, b, _), (ta, tb) in zip(REF["phrases"], PHRASES):
            self.assertAlmostEqual(a, ta, delta=0.1)
            self.assertAlmostEqual(b, tb, delta=0.15)

    def test_dry_vocal_has_floor_tail_and_mono_width(self):
        self.assertEqual(REF["tail_early"], FLOOR)
        self.assertEqual(REF["width"], FLOOR)

    def test_shelf_and_bell_responses(self):
        hs = response({"kind": "high shelf", "freq": 3000, "gain": 6.0})
        self.assertAlmostEqual(hs[-1], 6.0, delta=0.3)
        self.assertAlmostEqual(hs[0], 0.0, delta=0.1)
        ls = response({"kind": "low shelf", "freq": 300, "gain": -6.0})
        self.assertAlmostEqual(ls[0], -6.0, delta=0.6)
        self.assertAlmostEqual(ls[-1], 0.0, delta=0.1)
        bell = response({"kind": "bell", "freq": 2000, "gain": 4.0, "bw": 1.0})
        self.assertAlmostEqual(bell[list(dsp.CENTERS.round()).index(2000)], 4.0, delta=0.1)


class KnownChangeAdvice(unittest.TestCase):

    def test_identity_is_all_ok(self):
        _, text = check(VOCAL)
        table = text.split("\n\n")[2]
        self.assertNotIn("dB rms ->", table)
        for line in table.splitlines()[1:]:
            self.assertTrue(line.rstrip().endswith("ok"), line)
        self.assertIn("none needed", text)
        self.assertIn("(0 off by", text)

    def test_gain(self):
        _, text = check(VOCAL * 10 ** (3 / 20))
        self.assertIn("lower the vocal 3.0 dB", row(text, "Level"))
        self.assertTrue(row(text, "Esses").endswith("ok"))
        self.assertTrue(row(text, "Presence").endswith("ok"))

    def test_eq(self):
        boosted = fx.eq(VOCAL, [{"kind": "bell", "freq": 3150, "gain": 6.0, "bw": 1.0}])
        prof, text = check(boosted)
        target = np.array(REF["tone"]) - np.array(prof["tone"])
        mask = dsp.CENTERS >= 400
        bands, before, after = fit_eq(target, mask, 400)
        self.assertGreater(before, 1.5)
        self.assertLess(after, 0.5)
        main = max(bands, key=lambda b: abs(b["gain"]))
        self.assertEqual(main["kind"], "bell")
        self.assertLess(abs(np.log2(main["freq"] / 3150)), 0.34)
        self.assertAlmostEqual(main["gain"], -6.0, delta=1.5)
        self.assertIn("Level vs inst", text)

    def test_phrase_ride(self):
        a, b = (int(t * dsp.SR) for t in PHRASES[3])
        ridden = VOCAL.copy()
        ridden[:, a:b] *= 10 ** (4 / 20)
        _, text = check(ridden)
        rides = text.split("Phrase rides")[1].splitlines()[1:]
        self.assertEqual(len(rides), 1, rides)
        self.assertIn("-4.0 dB", rides[0])

    def test_missing_phrase_is_skipped_not_ridden(self):
        a, b = (int(t * dsp.SR) for t in PHRASES[2])
        gapped = VOCAL.copy()
        gapped[:, a:b] = 0
        _, text = check(gapped)
        self.assertIn("skipped 1 phrases", text)
        self.assertIn("(0 off by", text)
        self.assertTrue(row(text, "Level").endswith("ok"))
        self.assertTrue(row(text, "Phrase-to-phrase").endswith("ok"))

    def test_compression(self):
        squashed = fx.compress(VOCAL, dsp.db(np.percentile(VOCAL[0] ** 2, 99)) - 15, 6.0)
        prof, text = check(squashed)
        self.assertLess(prof["micro"], REF["micro"] - 1.0)
        self.assertIn("more compressed than the original", row(text, "Syllable"))
        _, text = check(VOCAL, ref=profile(track(squashed, True), IT))
        self.assertIn("compress harder", row(text, "Syllable"))

    def test_reverb_and_width(self):
        wet_ref = profile(track(fx.reverb(VOCAL, 1.5, -10), True), IT)
        self.assertGreater(wet_ref["tail_early"], -30)
        self.assertGreater(wet_ref["width"], -25)
        _, text = check(VOCAL, ref=wet_ref)
        self.assertIn("yours is dry: add reverb", row(text, "Reverb level"))
        self.assertIn("yours is mono", row(text, "Stereo"))
        _, text = check(fx.reverb(VOCAL, 1.5, -20), ref=wet_ref)
        self.assertIn("raise reverb sends ~10 dB", row(text, "Reverb level"))


if __name__ == "__main__":
    unittest.main()
