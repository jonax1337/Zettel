"""The CLI bundle is a folder with its modules outside the executable (see cli/build.py)."""

import importlib.util
import sys
from pathlib import Path

import pytest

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


def test_the_cli_build_fails_when_the_executable_carries_modules(bundle_executable):
    exe = bundle_executable(["zettel"])
    with pytest.raises(SystemExit, match="1 Python modules inside the executable"):
        load_build_module().check_modules_outside_executable(exe)


def test_the_cli_build_passes_when_the_modules_are_outside_the_executable(bundle_executable):
    load_build_module().check_modules_outside_executable(bundle_executable([]))


def test_the_cli_build_passes_when_the_executable_has_no_module_archive(bundle_executable):
    load_build_module().check_modules_outside_executable(bundle_executable(None))
