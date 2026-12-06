"""How build.py runs PyInstaller: modules stay out of the executable, macOS finds Homebrew's libraries."""

import build


def test_modules_are_not_archived_inside_the_executable():
    args = build.pyinstaller_args()
    assert args[args.index("--debug") + 1] == "noarchive"


def test_pyinstaller_finds_homebrews_libraries_on_macos_unless_the_environment_sets_a_path():
    assert build.pyinstaller_env("darwin", {})["DYLD_FALLBACK_LIBRARY_PATH"] == "/opt/homebrew/lib:/usr/local/lib:/usr/lib"
    assert build.pyinstaller_env("darwin", {"DYLD_FALLBACK_LIBRARY_PATH": ""})["DYLD_FALLBACK_LIBRARY_PATH"] == build.MACOS_LIBRARY_FALLBACK
    assert build.pyinstaller_env("darwin", {"DYLD_FALLBACK_LIBRARY_PATH": "/custom"})["DYLD_FALLBACK_LIBRARY_PATH"] == "/custom"
    assert "DYLD_FALLBACK_LIBRARY_PATH" not in build.pyinstaller_env("linux", {"PATH": "/bin"})
    assert build.pyinstaller_env("win32", {"PATH": "x"}) == {"PATH": "x"}
