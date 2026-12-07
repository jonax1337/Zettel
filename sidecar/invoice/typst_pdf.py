"""Render a document view (see `document_view.py`) to PDF/A-3b with Typst."""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path
from typing import Any

from .logo import read_logo
from .templates import templates_dir

TYPST_TEMPLATE = "document.typ"
# Same archival standard as the WeasyPrint path; the Factur-X step that embeds
# the invoice XML afterwards requires a PDF/A-3 base.
PDF_STANDARD = "a-3b"
LOGO_STEM = "logo"


class TypstRenderError(RuntimeError):
    pass


def render_typst_pdf(
    view: dict[str, Any],
    logo_path: str | None,
    pdf_standards: tuple[str, ...] = (PDF_STANDARD,),
) -> bytes:
    with tempfile.TemporaryDirectory(prefix="zettel-typst-") as root:
        logo = _stage_logo(logo_path, Path(root))
        try:
            return _compile(view, root, logo, pdf_standards)
        except TypstRenderError:
            if logo is None:
                raise
        # The logo is decoration: like the WeasyPrint path, an unreadable one is
        # left out rather than blocking the invoice.
        print(f"Logo nicht lesbar, PDF ohne Logo erzeugt: {logo_path}", file=sys.stderr)
        return _compile(view, root, None, pdf_standards)


def _compile(view: dict[str, Any], root: str, logo: str | None, pdf_standards: tuple[str, ...]) -> bytes:
    import typst  # imported lazily so WeasyPrint-only runs don't load the compiler

    template = (templates_dir() / TYPST_TEMPLATE).read_bytes()
    try:
        return typst.compile(
            template,
            root=root,
            sys_inputs={"data": json.dumps({**view, "logo": logo}, ensure_ascii=False)},
            pdf_standards=list(pdf_standards),
        )
    except typst.TypstError as e:
        raise TypstRenderError(f"Typst konnte das PDF nicht setzen: {e}") from e


def _stage_logo(logo_path: str | None, root: Path) -> str | None:
    """Copy the logo into the compile root, the only place Typst reads files from.

    Users pick logos from arbitrary folders (Pictures, OneDrive, network shares),
    so the path is resolved here rather than handed to the template. Typst picks the decoder
    from the file extension, so the logo is staged under the extension of its actual content;
    a misnamed file would fail otherwise."""
    logo = read_logo(logo_path)
    if logo is None:
        return None
    data, logo_format = logo
    staged = root / f"{LOGO_STEM}.{logo_format}"
    staged.write_bytes(data)
    return f"/{staged.name}"
