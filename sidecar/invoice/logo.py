"""The company logo a document embeds: only a file whose content is an image.

The sheet returns the logo to the webview as a data: URI, so a logo path that names another file must
not hand back that file's content; the format comes from the bytes, never from the file name.
"""
from __future__ import annotations

import sys
from pathlib import Path

# How far into a file the root element of an SVG may start (comments, a doctype or an XML
# declaration can come first). `is_svg` in `zettel_core::files` takes the same rule; both run the
# cases of tests/fixtures/svg-sniff.json.
SVG_SNIFF_BYTES = 64 * 1024
_UTF8_BOM = b"\xef\xbb\xbf"
# What Rust's `u8::is_ascii_whitespace` counts, so both sides skip the same bytes.
_SPACE = b" \t\n\x0c\r"
_IMAGE_SIGNATURES = (
    (b"\x89PNG\r\n\x1a\n", "png"),
    (b"\xff\xd8\xff", "jpg"),
    (b"GIF87a", "gif"),
    (b"GIF89a", "gif"),
)


def image_format(data: bytes) -> str | None:
    """The format of an image by its content, or None for anything that is not one."""
    for signature, found in _IMAGE_SIGNATURES:
        if data.startswith(signature):
            return found
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return "svg" if is_svg(data) else None


def is_svg(data: bytes) -> bool:
    """Whether the first element of `data`, after an optional BOM, XML declaration, comments and
    doctype, is `<svg`, starting within the first `SVG_SNIFF_BYTES`."""
    rest = data[:SVG_SNIFF_BYTES].removeprefix(_UTF8_BOM)
    while True:
        rest = rest.lstrip(_SPACE)
        if rest.startswith(b"<?"):
            skipped = _after(rest, 2, b"?>")
        elif rest.startswith(b"<!--"):
            skipped = _after(rest, 4, b"-->")
        elif rest.startswith(b"<!DOCTYPE"):
            skipped = _after_doctype(rest)
        else:
            return rest.startswith(b"<svg") and len(rest) > 4 and rest[4] in _SPACE + b">/"
        if skipped is None:
            return False
        rest = skipped


def _after(data: bytes, start: int, end: bytes) -> bytes | None:
    at = data.find(end, start)
    return None if at < 0 else data[at + len(end):]


def _after_doctype(data: bytes) -> bytes | None:
    """What follows the doctype at the start of `data`; one with an internal subset ends after its `]`."""
    close = next((i for i, byte in enumerate(data) if byte in b">["), None)
    if close is None:
        return None
    if data[close : close + 1] == b">":
        return data[close + 1 :]
    subset_end = _after(data, close, b"]")
    return None if subset_end is None else _after(subset_end, 0, b">")


def read_logo(logo_path: str | None) -> tuple[bytes, str] | None:
    """The content and format of the logo at `logo_path`, or None to leave it out.

    A logo the settings name but the document leaves out says so in one line on stderr; stdout
    carries the answers to the app.
    """
    if not logo_path:
        return None
    path = Path(logo_path).expanduser()
    if not path.is_file():
        _left_out(logo_path, "no file")
        return None
    data = path.read_bytes()
    found = image_format(data)
    if found is None:
        _left_out(logo_path, "not an image")
        return None
    return data, found


def _left_out(logo_path: str, why: str) -> None:
    print(f"[logo] left out of the document, {why}: {logo_path}", file=sys.stderr)
