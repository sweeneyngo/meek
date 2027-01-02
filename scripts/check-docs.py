"""Validate the CLI examples and repository links without a browser build."""
from pathlib import Path
import re
import subprocess

root = Path(__file__).resolve().parents[1]
files = subprocess.check_output(["git", "ls-files", "*.md"], cwd=root, text=True)
for name in files.splitlines():
    path = root / name
    if not path.exists():
        continue
    for link in re.findall(r"\]\(([^)]+)\)", path.read_text(encoding="utf8")):
        if link.startswith(("https://", "http://", "#")):
            continue
        if not (path.parent / link.split("#")[0]).exists():
            raise SystemExit(f"{name} has a broken link to {link}")

for name in ("README.md", "docs/guides/diagnose.md", "docs/site/index.html", "scripts/package.cjs"):
    text = (root / name).read_text(encoding="utf8")
    if 'diagnose --mix "my mix.wav" --inst "instrumental.wav"' not in text:
        raise SystemExit(f"{name} is missing the command that diagnoses a mix")

# Only commands that the program has may be in the docs.
source = (root / "crates/cli/src/main.rs").read_text(encoding="utf8")
known = {name.lower() for name in re.findall(r"^    (\w+)[ ({,]", source[source.index("enum Cmd"):].split("\n}")[0], re.M)}
for name in [*files.splitlines(), "docs/site/index.html"]:
    if not (root / name).exists():
        continue
    for command in re.findall(r"(?:^|`|<code>)meek (?!-)([a-z-]+)", (root / name).read_text(encoding="utf8"), re.M):
        if command not in known:
            raise SystemExit(f"{name} mentions meek {command}, which doesn't exist")
