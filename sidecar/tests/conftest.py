import json
from pathlib import Path

import pytest

PAYLOAD_DIR = Path(__file__).parent.parent / "test-payloads"


def pytest_addoption(parser):
    parser.addoption(
        "--record",
        action="store_true",
        default=False,
        help="Re-record golden XML files instead of asserting against them.",
    )


@pytest.fixture
def bundle_executable(tmp_path):
    """Builds an archive laid out like a PyInstaller executable, its PYZ holding the given modules (None: no PYZ at all)."""
    writers = pytest.importorskip("PyInstaller.archive.writers")

    def _build(module_names: list[str] | None) -> Path:
        entries = []
        if module_names is not None:
            pyz = tmp_path / "PYZ.pyz"
            writers.ZlibArchiveWriter(
                str(pyz),
                [(name, str(tmp_path / f"{name}.py"), "PYMODULE") for name in module_names],
                {name: compile("", f"{name}.py", "exec") for name in module_names},
            )
            entries.append(("PYZ.pyz", str(pyz), False, "z"))
        exe = tmp_path / "bundle.exe"
        writers.CArchiveWriter(str(exe), entries, "python312.dll")
        return exe
    return _build


@pytest.fixture
def payloads():
    def _load(name: str) -> dict:
        with open(PAYLOAD_DIR / name, encoding="utf-8") as f:
            return json.load(f)["payload"]
    return _load
