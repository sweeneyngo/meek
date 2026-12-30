"""Validate the CLI examples and repository links without a browser build."""
from pathlib import Path
import re
import subprocess

root = Path(__file__).resolve().parents[1]
files = subprocess.check_output(["git", "ls-files", "*.md"], cwd=root, text=True)
for name in files.splitlines():
    path = root / name
    for link in re.findall(r"\]\(([^)]+)\)", path.read_text(encoding="utf8")):
        if link.startswith(("https://", "http://", "#")):
            continue
        if not (path.parent / link.split("#")[0]).exists():
            raise SystemExit(f"{name} has a broken link to {link}")

for name in ("README.md", "docs/guides/prepare.md", "docs/site/index.html"):
    text = (root / name).read_text(encoding="utf8")
    for phrase in ("meek prepare --vocal", "--inst", "--out", "Open Space.lua", "Open Meek.lua", "Meek.rpp", "--light"):
        if phrase not in text:
            raise SystemExit(f"{name} is missing {phrase}")
    if "meek serve" in text:
        raise SystemExit(f"{name} mentions a removed command")
