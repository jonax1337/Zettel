"""Only an image goes into a document as its logo: the sheet returns the logo to the webview as a
data: URI, so a logo path that names another file must not hand back that file's content."""
from __future__ import annotations

import base64
from pathlib import Path

import segno

from invoice.pdf import _logo_data_uri
from invoice.typst_pdf import _stage_logo


def _png(tmp_path: Path) -> Path:
    logo = tmp_path / "logo.png"
    segno.make("Logo").save(logo, kind="png", scale=2)
    return logo


def test_an_image_becomes_a_data_uri_of_its_actual_type(tmp_path: Path):
    logo = _png(tmp_path)
    misnamed = tmp_path / "logo.txt"
    misnamed.write_bytes(logo.read_bytes())

    uri = _logo_data_uri(str(misnamed))

    assert uri is not None
    assert uri.startswith("data:image/png;base64,")
    assert base64.b64decode(uri.split(",", 1)[1]) == logo.read_bytes()


def test_a_file_that_is_no_image_is_left_out_and_says_so_on_stderr(tmp_path: Path, capsys):
    secret = tmp_path / "geheim.png"
    secret.write_text("Kontonummer 1234\r\nPasswort hunter2", encoding="utf-8")

    assert _logo_data_uri(str(secret)) is None
    assert _stage_logo(str(secret), tmp_path / "root") is None
    out, err = capsys.readouterr()
    assert out == ""
    assert err.splitlines() == [f"[logo] left out of the document, not an image: {secret}"] * 2


def test_a_logo_that_is_gone_is_left_out_and_says_so(tmp_path: Path, capsys):
    gone = tmp_path / "Logo" / "Logo-00000000000000aa.png"

    assert _logo_data_uri(str(gone)) is None
    assert capsys.readouterr().err == f"[logo] left out of the document, no file: {gone}\n"


def test_no_logo_is_no_message(capsys):
    assert _logo_data_uri(None) is None
    assert capsys.readouterr().err == ""


def test_an_old_logo_under_another_extension_is_staged_under_its_own(tmp_path: Path):
    misnamed = tmp_path / "logo.jpg"
    misnamed.write_bytes(_png(tmp_path).read_bytes())
    root = tmp_path / "root"
    root.mkdir()

    assert _stage_logo(str(misnamed), root) == "/logo.png"


def test_an_svg_logo_stays(tmp_path: Path):
    svg = tmp_path / "logo.svg"
    svg.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', encoding="utf-8")

    uri = _logo_data_uri(str(svg))

    assert uri is not None and uri.startswith("data:image/svg+xml;base64,")
