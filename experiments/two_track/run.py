"""Run from the root of the reviewed meek checkout with dependencies cached."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import subprocess

build = subprocess.check_output(
    ["cargo", "build", "-j", "2", "--locked", "--offline", "-p", "meek-core",
     "--message-format=json"], text=True)
lib, = (Path(f) for line in build.splitlines() if (m := json.loads(line)).get("target", {}).get("name") == "meek_core"
        for f in m.get("filenames", []) if f.endswith(".rlib"))
with TemporaryDirectory() as tmp:
    binary = Path(tmp) / "probe"
    home = Path(tmp) / "empty"
    home.mkdir()
    subprocess.run(["rustc", "--edition=2024", "-Dwarnings", str(Path(__file__).with_name("probe.rs")),
                    "--extern", f"meek_core={lib}", "-L", f"dependency={lib.parent / 'deps'}",
                    "-o", str(binary)], check=True)
    subprocess.run([binary], cwd=tmp, env=dict(os.environ, MEEK_HOME=str(home), RAYON_NUM_THREADS="2"), check=True)
    if any(home.iterdir()):
        raise RuntimeError("Probe wrote to MEEK_HOME")
    print("PASS: fresh MEEK_HOME stayed empty")
