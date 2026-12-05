"""The CLI bundle is a folder with its modules outside the executable (see cli/build.py)."""

import importlib.util
import sys
from pathlib import Path

BUILD_PATH = Path(__file__).resolve().parents[2] / "cli" / "build.py"


def load_build_module():
    # cli/ is not gitignored, so importing it must not leave a __pycache__ behind.
    previous = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec = importlib.util.spec_from_file_location("zettel_cli_build", BUILD_PATH)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


def test_cli_is_a_folder_with_modules_outside_the_executable():
    args = load_build_module().pyinstaller_args()
    assert "--onedir" in args and "--onefile" not in args
    assert args[args.index("--debug") + 1] == "noarchive"
