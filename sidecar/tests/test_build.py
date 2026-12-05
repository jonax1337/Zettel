"""The PyInstaller bundle keeps its modules out of the executable (see build.py)."""

import build


def test_modules_are_not_archived_inside_the_executable():
    args = build.pyinstaller_args()
    assert args[args.index("--debug") + 1] == "noarchive"
