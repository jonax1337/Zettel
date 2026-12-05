"""
Build the Zettel CLI as a PyInstaller folder (stdlib only).

Usage (from the repo root, with pyinstaller installed):
    python cli/build.py

Output: cli/dist/zettel-cli/zettel-cli(.exe) with its modules in _internal/,
bundled by tauri.bundle.conf.json to <install>/cli/.
At runtime the frozen CLI finds the PDF sidecar at ../sidecar/ (see resolve_sidecar).

A folder instead of a single file, and modules as .pyc files instead of an
archive inside the executable: a single file unpacks itself on every start,
and Windows scans the executable again on each of the many imports that read
from the archive. --version took 13 s as a single file, 3 s like this.
"""
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def pyinstaller_args() -> list[str]:
    return [
        sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir", "--console",
        "--debug", "noarchive",
        "--name", "zettel-cli", "--specpath", str(ROOT / "build"), "--workpath", str(ROOT / "build"),
        "--distpath", str(ROOT / "dist"), str(ROOT / "zettel.py"),
    ]


def main() -> None:
    for d in (ROOT / "dist", ROOT / "build"):
        shutil.rmtree(d, ignore_errors=True)
    subprocess.run(pyinstaller_args(), check=True)


if __name__ == "__main__":
    main()
