import re
import unittest

import numpy as np

from tests import fx
from meek import dsp, sections
from meek.compare import fit_eq, report, response
from meek.plot import timeline
from meek.dsp import spectra
from meek.features import FLOOR, pitch, profile, track

INST, VOCAL, PHRASES = fx.synth_song()
IT = track(INST)
REF = profile(track(VOCAL, True), IT)


def check(user: np.ndarray, ref: dict = REF) -> tuple[dict, str]:
    prof = profile(track(user, True), IT, spans=ref["spans"])
    return prof, report("test", ref, prof, None, 0, 0.0, 1.0)[0]


def row(text: str, label: str) -> str:
    return next(line.strip() for line in text.splitlines() if line.strip().startswith(label))


def table_rows(text: str) -> list[str]:
    body = text.split("Level and dynamics")[1].split("Delay:")[0]
    return [line.strip() for line in body.splitlines() if line.startswith("  ") and not line.rstrip().endswith("action")]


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

    def test_wet_tails_do_not_merge_phrases(self):
        wet = profile(track(fx.reverb(fx.delay(VOCAL, 0.4, -8, -6), 3.0, -2), True), IT)
        self.assertEqual(len(wet["phrases"]), len(PHRASES))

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
        for line in table_rows(text):
            self.assertTrue(line.endswith("ok") or line.endswith("ok (both dry)"), line)
        self.assertIn("Delay: neither has audible echoes", text)
        self.assertIn("none needed", text)
        self.assertIn("(0 off by", text)

    def test_gain(self):
        _, text = check(VOCAL * 10 ** (3 / 20))
        self.assertIn("lower the vocal 3.0 dB", row(text, "Level vs inst"))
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
        self.assertTrue(row(text, "Level vs inst").endswith("ok"))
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
        self.assertIn("yours is mono", row(text, "Vocal width"))
        _, text = check(fx.reverb(VOCAL, 1.5, -20), ref=wet_ref)
        self.assertIn("raise reverb sends ~10 dB", row(text, "Reverb level"))

    def test_reverb_decay_and_tone(self):
        ref = profile(track(fx.reverb(VOCAL, 1.0, -12, highs_db=-6), True), IT)
        self.assertAlmostEqual(ref["tail_rt60"], 1.0, delta=0.15)
        self.assertLess(ref["tail_highs"], -3)
        _, text = check(fx.reverb(VOCAL, 2.0, -12), ref=ref)
        self.assertIn("shorten reverb decay to ~1.0 s", row(text, "Reverb decay"))
        self.assertIn("brighter above 4 kHz", row(text, "Reverb tone: highs"))
        self.assertTrue(row(text, "Reverb tone: lows").endswith("ok"))
        self.assertIn("Delay: neither has audible echoes", text)

    def test_delay(self):
        ref = profile(track(fx.delay(VOCAL, 0.45, -12, -6), True), IT)
        self.assertAlmostEqual(ref["delay"], 0.45, delta=0.015)
        self.assertAlmostEqual(ref["delay_feedback"], -6, delta=2)
        _, text = check(VOCAL, ref=ref)
        self.assertIn("yours has none: add a delay send", text)
        _, text = check(fx.delay(VOCAL, 0.6, -12, -6), ref=ref)
        self.assertIn("set time to 450 ms", text)
        self.assertIsNone(re.search(r"Delay:.*\n.*\n.*(send|feedback)", text))

    def test_bleedy_reference_withholds_decay_tone_and_delay(self):
        ref = profile(track(fx.reverb(VOCAL, 1.0, -12), True), IT)
        ref = {**ref, "tail_floor": ref["tail_early"] - 10}
        _, text = check(fx.reverb(VOCAL, 2.0, -12), ref=ref)
        self.assertIn("too bleedy", row(text, "Reverb decay"))
        self.assertIn("too bleedy", row(text, "Reverb tone: highs"))
        self.assertFalse(row(text, "Reverb level").endswith("too bleedy to judge this"))
        self.assertIn("set the delay by ear", text)

    def test_section_ride(self):
        section = REF["sections"][-1]
        louder = VOCAL * 10 ** (2 / 20)
        louder[:, int(section[0] * dsp.SR) :] *= 10 ** (3 / 20)
        _, text = check(louder)
        last = [line for line in text.splitlines() if line.strip().startswith(section[2])][-1]
        self.assertIn("lower this section 3.0 dB", last)


class Chart(unittest.TestCase):
    def test_timeline_has_a_marker_per_phrase_per_series(self):
        prof = profile(track(VOCAL, True), IT, spans=REF["spans"])
        page = timeline("test", report("test", REF, prof, None, 0, 0.0, 1.0)[1])
        self.assertEqual(page.count("<circle"), 2 * len(REF["phrases"]))
        self.assertEqual(page.count("data-tip="), len(REF["phrases"]))


class Sections(unittest.TestCase):
    def test_detects_repeated_structure(self):
        rng = np.random.default_rng(3)

        def block(seconds, tilt, gain):
            n = int(seconds * dsp.SR)
            spec = np.fft.rfft(rng.standard_normal((2, n)), axis=-1) / np.maximum(np.fft.rfftfreq(n, 1 / dsp.SR), 30) ** tilt
            y = np.fft.irfft(spec, n, axis=-1)
            return (y / y.std() * gain).astype(np.float32)

        plan = [("A", 12, 0.5, 0.05), ("B", 12, 0.2, 0.12), ("A", 12, 0.5, 0.05), ("B", 12, 0.2, 0.12), ("C", 10, 0.8, 0.08), ("B", 12, 0.2, 0.12)]
        found = sections.detect(track(np.concatenate([block(*p[1:]) for p in plan], axis=1)), [])
        self.assertEqual([s[2] for s in found], [p[0] for p in plan])
        for s, start in zip(found, np.cumsum([0] + [p[1] for p in plan])):
            self.assertAlmostEqual(s[0], start, delta=1.0)

    def test_adjacent_same_sections_merge(self):
        self.assertEqual(sections.merge([0, 10, 20, 30, 30.5, 40], ["A", "B", "B", "C", "A"]), [[0, 10, "A"], [10, 30, "B"], [30.5, 40, "A"]])

    def test_parse_markers(self):
        found = sections.parse("0:00 Intro, 0:14 Verse 1, 0:31.5 Chorus", IT)
        self.assertEqual([(s[0], s[2]) for s in found], [(0.0, "Intro"), (14.0, "Verse 1"), (31.5, "Chorus")])
        self.assertEqual(found[1][1], 31.5)
        with self.assertRaises(SystemExit):
            sections.parse("0:00 Intro, 9:00 Outro", IT)


if __name__ == "__main__":
    unittest.main()
