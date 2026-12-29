"""Require the AA tests to catch each planted fault in a disposable source copy."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from time import monotonic

ROOT = Path(__file__).resolve().parents[1]


def run(folder, package, test):
    return subprocess.run(
        ["cargo", "test", "--locked", "-p", package, "--test", "aa", "--", "--exact", test],
        cwd=folder, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={**os.environ, "CARGO_TARGET_DIR": str(folder / "target")},
    )


def check(folder):
    cases = (ROOT / "scripts/mutants.tsv").read_text(encoding="utf8").splitlines()
    if not cases:
        raise SystemExit("Missing AA mutation cases")
    for line in cases:
        name, old, new, reason, case = line.split("\t")
        package = {"cli": "meek", "core": "meek-core"}[Path(name).parts[1]]
        test = case.removeprefix("aa::")
        path = folder / name
        text = path.read_text(encoding="utf8")
        if text.count(old) != 1:
            raise SystemExit(f"Stale pattern for {reason}")
        start = monotonic()
        before = run(folder, package, test)
        if before.returncode or f"test {test} ... ok" not in before.stdout:
            raise SystemExit(f"Baseline failed for {test}\n{before.stdout}")
        baseline = monotonic() - start
        path.write_text(text.replace(old, new), encoding="utf8")
        start = monotonic()
        after = run(folder, package, test)
        path.write_text(text, encoding="utf8")
        if not after.returncode or f"test {test} ... FAILED" not in after.stdout:
            raise SystemExit(f"Expected {test} to catch {reason}\n{after.stdout}")
        print(f"{test} caught {reason} (baseline {baseline:.1f}s, fault {monotonic() - start:.1f}s)", flush=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        folder = Path(directory)
        for name in ("Cargo.toml", "Cargo.lock", "rust-toolchain.toml"):
            shutil.copy2(ROOT / name, folder)
        for name in ("crates", "docs/logo", "experiments/two_track"):
            shutil.copytree(ROOT / name, folder / name)
        check(folder)
