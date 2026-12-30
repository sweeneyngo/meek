"""Require the AA tests to catch each planted fault in a disposable source copy."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from time import monotonic

ROOT = Path(__file__).resolve().parents[1]


def run(folder, package, *tests):
    return subprocess.run(
        ["cargo", "test", "--locked", "-p", package, "--test", "aa", "--", "--exact", *tests],
        cwd=folder, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={**os.environ, "CARGO_TARGET_DIR": str(folder / "target")},
    )


def check(folder):
    cases = (ROOT / "scripts/mutants.tsv").read_text(encoding="utf8").splitlines()
    if not cases:
        raise SystemExit("Missing AA mutation cases")
    groups = {}
    for line in cases:
        name, old, new, reason, case = line.split("\t")
        package = {"cli": "meek", "core": "meek-core"}[Path(name).parts[1]]
        test = case.removeprefix("aa::")
        path = (folder / name).resolve()
        if not path.is_relative_to(folder.resolve()) or not test or not old or old == new:
            raise SystemExit(f"Invalid mutation for {reason}")
        if path.read_bytes().count(old.encode()) != 1:
            raise SystemExit(f"Stale pattern for {reason}")
        groups.setdefault(package, []).append((test, path, old.encode(), new.encode(), reason))

    # Run every named baseline while the entire tree is still clean.
    for package, group in groups.items():
        tests = list(dict.fromkeys(case[0] for case in group))
        start = monotonic()
        before = run(folder, package, *tests)
        lines = before.stdout.splitlines()
        missing = [test for test in tests if f"test {test} ... ok" not in lines]
        if before.returncode or missing:
            raise SystemExit(f"Baseline failed for {package}, missing passes: {missing}\n{before.stdout}")
        print(f"{package}: {len(tests)} clean tests passed in {monotonic() - start:.1f}s", flush=True)

    # Finish CLI faults before any core edit invalidates the CLI dependencies.
    for package in sorted(groups):
        for test, path, old, new, reason in groups[package]:
            original = path.read_bytes()
            start = monotonic()
            try:
                path.write_bytes(original.replace(old, new))
                after = run(folder, package, test)
            finally:
                path.write_bytes(original)
            if not after.returncode or f"test {test} ... FAILED" not in after.stdout.splitlines():
                raise SystemExit(f"Expected {test} to catch {reason}\n{after.stdout}")
            print(f"{test} caught {reason} (fault {monotonic() - start:.1f}s)", flush=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        folder = Path(directory)
        for name in ("Cargo.toml", "Cargo.lock", "rust-toolchain.toml"):
            shutil.copy2(ROOT / name, folder)
        for name in ("crates", "docs/logo", "experiments/two_track"):
            shutil.copytree(ROOT / name, folder / name)
        check(folder)
