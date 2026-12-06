"""How build.py runs PyInstaller: modules stay out of the executable, macOS finds Homebrew's libraries."""

import build


def test_modules_are_not_archived_inside_the_executable():
    args = build.pyinstaller_args()
    assert args[args.index("--debug") + 1] == "noarchive"


def test_pyinstaller_finds_homebrews_libraries_on_macos_whatever_the_environment_sets():
    def path(environ):
        return build.pyinstaller_env("darwin", environ)["DYLD_FALLBACK_LIBRARY_PATH"]

    fallback = "/opt/homebrew/lib:/usr/local/lib:/usr/lib"
    assert path({}) == fallback
    assert path({"DYLD_FALLBACK_LIBRARY_PATH": ""}) == fallback
    assert path({"DYLD_FALLBACK_LIBRARY_PATH": "/work/target/debug:/usr/local/lib"}) == "/work/target/debug:/usr/local/lib:/opt/homebrew/lib:/usr/lib"
    assert path({"DYLD_FALLBACK_LIBRARY_PATH": "/usr/lib:/opt/homebrew/lib:/usr/local/lib"}) == "/usr/lib:/opt/homebrew/lib:/usr/local/lib"


def test_pyinstaller_leaves_the_environment_alone_off_macos():
    assert build.pyinstaller_env("linux", {"PATH": "/bin"}) == {"PATH": "/bin"}
    assert build.pyinstaller_env("win32", {"PATH": "x"}) == {"PATH": "x"}
