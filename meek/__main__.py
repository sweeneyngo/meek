import argparse

from . import pipeline


def main() -> None:
    ap = argparse.ArgumentParser(prog="meek", description="Measure how a vocal sits on an instrumental, against the original release.")
    sub = ap.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("reference", help="measure the original: full version minus off-vocal")
    r.add_argument("song")
    r.add_argument("--full", required=True, help="original full version")
    r.add_argument("--inst", required=True, help="off-vocal (the same file you mix on)")
    r.add_argument("--stem", help="original vocal stem, if you have it (skips subtraction)")
    r.add_argument("--save-vocal", help="write the recovered original vocal here to listen to it")
    r.add_argument("--sections", help="name the sections yourself: '0:00 Intro, 0:14 Verse 1, 0:45 Chorus' (default: detected)")

    c = sub.add_parser("check", help="compare your vocal against the song's reference")
    c.add_argument("song")
    src = c.add_mutually_exclusive_group(required=True)
    src.add_argument("--vocal", help="your processed vocal bus (with FX returns), rendered on the off-vocal's timeline")
    src.add_argument("--mix", help="your full mix before mastering; the off-vocal is subtracted")
    c.add_argument("--save-vocal")

    sub.add_parser("baseline", help="table of every song's original and your latest check")

    a = ap.parse_args()
    if a.cmd == "reference":
        out = pipeline.reference(a.song, a.full, a.inst, a.stem, a.save_vocal, a.sections)
        p, m = out["profile"], out["meta"]
        print(f"{a.song}: full aligned {m['lag_ms']:+.1f} ms, bleed {p['bleed']:.0f} dB, {len(p['phrases'])} phrases, vocal {p['level']:+.1f} dB vs inst, voice {p['f0'][0]:.0f}-{p['f0'][2]:.0f} Hz")
    elif a.cmd == "check":
        print(pipeline.check(a.song, a.vocal, a.mix, a.save_vocal))
    else:
        print(pipeline.baseline())


if __name__ == "__main__":
    main()
