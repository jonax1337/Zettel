"""
Zettel sidecar — JSON-RPC over stdin/stdout.

Protocol: one JSON request line in, one JSON response line out per invocation.
The host (Tauri/Rust) spawns this process per command and closes stdin to signal
end-of-input. We read all of stdin, parse it as a single JSON object, and write
exactly one JSON object to stdout, then exit.

All log/diagnostic output goes to stderr — stdout is reserved for the response. Libraries
that print (WeasyPrint warnings) are kept off it too: the handler runs with sys.stdout pointing at
stderr, and only main() writes to the real stdout.
"""
from __future__ import annotations

import contextlib
import json
import os
import sys
import traceback
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

# Ensure local imports resolve when invoked from any cwd (dev: project root;
# release: PyInstaller _MEIPASS).
SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

GTK_SENTINEL_DLL = "libgobject-2.0-0.dll"
GTK_DEFAULT_DIRS = (
    r"C:\Program Files\GTK3-Runtime Win64\bin",
    r"C:\Program Files\GTK3-Runtime Win64",
    r"C:\msys64\mingw64\bin",
)


def _gtk_candidate_dirs() -> list[str]:
    candidates = []
    override = os.environ.get("ZETTEL_GTK_PATH")
    if override:
        candidates.append(override)
    # Frozen (PyInstaller onedir): GTK DLLs are copied next to the executable
    # by build.py — prefer them over any system install so the bundle is
    # self-contained.
    if getattr(sys, "frozen", False):
        candidates.append(str(Path(sys.executable).parent))
    candidates.extend(GTK_DEFAULT_DIRS)
    return candidates


def _add_gtk_dll_path() -> None:
    """Make GTK runtime DLLs discoverable for WeasyPrint on Windows.

    GTK installers put DLLs in varying locations; PATH isn't always updated.
    Try the common paths and the optional ZETTEL_GTK_PATH override.
    """
    if sys.platform != "win32":
        return
    for path in _gtk_candidate_dirs():
        if not os.path.exists(os.path.join(path, GTK_SENTINEL_DLL)):
            continue
        try:
            os.add_dll_directory(path)
        except OSError:
            pass  # the PATH entry below is the fallback loader route
        os.environ["PATH"] = path + os.pathsep + os.environ.get("PATH", "")
        return


_add_gtk_dll_path()

from invoice.html_preview import DOCUMENT_KINDS, render_document_html  # noqa: E402
from invoice.pdf import (  # noqa: E402
    PREVIEW_KINDS,
    render_invoice_pdf,
    render_offer_pdf,
    render_preview_pdf,
    render_reminder_pdf,
)
from invoice.extract import extract_from_pdf, extract_xml_only  # noqa: E402
from invoice.xml_extract import extract_from_xml  # noqa: E402
from invoice.zugferd import write_xrechnung_xml  # noqa: E402
from invoice.text_extract import extract_fields_from_text, extract_text_heuristic  # noqa: E402
from bank.camt import detect_format, read_camt  # noqa: E402
from bank.mt940 import read_mt940  # noqa: E402


class _RequestError(Exception):
    """A request that cannot be served; becomes an error response."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _err(code: str, message: str, details: str | None = None) -> dict:
    return {
        "success": False,
        "error": {"code": code, "message": message, "details": details or ""},
    }


def _require(payload: dict, key: str):
    value = payload.get(key)
    if not value:
        raise _RequestError("MISSING_FIELD", f"payload.{key} is required")
    return value


def _ping(_payload: dict) -> dict:
    # The PDF path imports WeasyPrint lazily; ping loads it so the build smoke test
    # (scripts/build-bundled-python.mjs) still fails on a bundle that cannot render.
    import weasyprint  # noqa: F401

    return {"success": True, "pong": True}


def _generate_pdf(render: Callable[[dict], Path]) -> Callable[[dict], dict]:
    def handler(payload: dict) -> dict:
        try:
            output_path = render(payload)
        except KeyError as e:
            raise _RequestError("MISSING_FIELD", f"Missing required payload field: {e}") from e
        return {
            "success": True,
            "pdfPath": str(output_path),
            "validationWarnings": [],
            "validationErrors": [],
        }

    return handler


def _render_preview_pdf(payload: dict) -> Path:
    kind = _require(payload, "kind")
    if kind not in PREVIEW_KINDS:
        raise _RequestError("INVALID_KIND", f"payload.kind must be one of {', '.join(PREVIEW_KINDS)}")
    # An empty path would resolve to the working directory; a preview must never land there by accident.
    _require(payload, "outputPath")
    return render_preview_pdf(kind, payload)


def _render_document_html(payload: dict) -> dict:
    kind = _require(payload, "kind")
    if kind not in DOCUMENT_KINDS:
        raise _RequestError("INVALID_KIND", f"payload.kind must be one of {', '.join(DOCUMENT_KINDS)}")
    try:
        html = render_document_html(kind, payload)
    except KeyError as e:
        raise _RequestError("MISSING_FIELD", f"Missing required payload field: {e}") from e
    return {"success": True, "html": html}


def _generate_xrechnung(payload: dict) -> dict:
    try:
        output_path = write_xrechnung_xml(payload)
    except KeyError as e:
        raise _RequestError("MISSING_FIELD", f"Missing required payload field: {e}") from e
    return {"success": True, "xmlPath": str(output_path)}


def _extract_zugferd(payload: dict) -> dict:
    return {"success": True, **extract_from_pdf(_require(payload, "pdfPath"))}


def _extract_xml_only(payload: dict) -> dict:
    # Raw Factur-X XML for the validator command, which feeds the bundled KoSIT
    # validator without re-parsing.
    return {"success": True, **extract_xml_only(_require(payload, "pdfPath"))}


def _extract_text_pdf(payload: dict) -> dict:
    return {"success": True, **extract_text_heuristic(_require(payload, "pdfPath"))}


def _extract_einvoice_xml(payload: dict) -> dict:
    return {"success": True, **extract_from_xml(_require(payload, "xmlPath"))}


def _extract_text_fields(payload: dict) -> dict:
    # Text the operating system recognized in a photo or scan.
    text = payload.get("text")
    if not isinstance(text, str):
        raise _RequestError("MISSING_FIELD", "payload.text is required")
    return {"success": True, **extract_fields_from_text(text)}


def _parse_bank_statement(payload: dict) -> dict:
    path = _require(payload, "path")
    fmt = payload.get("format") or "auto"
    with open(path, "r", encoding="utf-8-sig", errors="replace") as fh:
        content = fh.read()
    if fmt == "auto":
        fmt = detect_format(content)
    if fmt == "camt":
        bookings, statements = read_camt(content)
    elif fmt == "mt940":
        bookings, statements = read_mt940(content)
    else:
        raise _RequestError("UNKNOWN_FORMAT", f"Unknown bank statement format: {fmt}")
    return {"success": True, "format": fmt, "bookings": bookings, "statements": statements}


@dataclass(frozen=True)
class _Command:
    handler: Callable[[dict], dict]
    failure_code: str
    not_found_code: str | None = None


_COMMANDS = {
    "ping": _Command(_ping, "PING_FAILED"),
    "generate_invoice": _Command(
        _generate_pdf(render_invoice_pdf), "RENDER_FAILED", "TEMPLATE_NOT_FOUND"
    ),
    "generate_offer": _Command(
        _generate_pdf(render_offer_pdf), "RENDER_FAILED", "TEMPLATE_NOT_FOUND"
    ),
    "generate_reminder": _Command(
        _generate_pdf(render_reminder_pdf), "RENDER_FAILED", "TEMPLATE_NOT_FOUND"
    ),
    "generate_preview": _Command(
        _generate_pdf(_render_preview_pdf), "RENDER_FAILED", "TEMPLATE_NOT_FOUND"
    ),
    "render_document_html": _Command(
        _render_document_html, "RENDER_FAILED", "TEMPLATE_NOT_FOUND"
    ),
    "generate_xrechnung": _Command(_generate_xrechnung, "RENDER_FAILED", "TEMPLATE_NOT_FOUND"),
    "extract_zugferd": _Command(_extract_zugferd, "EXTRACT_FAILED", "PDF_NOT_FOUND"),
    "extract_xml_only": _Command(_extract_xml_only, "EXTRACT_FAILED", "PDF_NOT_FOUND"),
    "extract_text_pdf": _Command(_extract_text_pdf, "EXTRACT_FAILED", "PDF_NOT_FOUND"),
    "extract_einvoice_xml": _Command(_extract_einvoice_xml, "EXTRACT_FAILED", "XML_NOT_FOUND"),
    "extract_text_fields": _Command(_extract_text_fields, "EXTRACT_FAILED"),
    "parse_bank_statement": _Command(_parse_bank_statement, "PARSE_FAILED", "FILE_NOT_FOUND"),
}


def handle(req: dict) -> dict:
    command = req.get("command")
    spec = _COMMANDS.get(command) if isinstance(command, str) else None
    if spec is None:
        return _err("UNKNOWN_COMMAND", f"Unknown command: {command!r}")

    try:
        return spec.handler(req.get("payload") or {})
    except _RequestError as e:
        return _err(e.code, e.message)
    except FileNotFoundError as e:
        if spec.not_found_code:
            return _err(spec.not_found_code, str(e))
        return _err(spec.failure_code, str(e), traceback.format_exc())
    except Exception as e:
        return _err(spec.failure_code, str(e), traceback.format_exc())


def respond(raw_bytes: bytes) -> dict:
    if not raw_bytes.strip():
        return _err("EMPTY_REQUEST", "No input received on stdin")
    try:
        req = json.loads(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        return _err("INVALID_JSON", f"Could not parse stdin as UTF-8 JSON: {e}")
    if not isinstance(req, dict):
        return _err("INVALID_JSON", "Request must be a JSON object")
    return handle(req)


def main() -> int:
    # Read/write raw UTF-8 bytes — Windows defaults to cp1252 which mangles
    # German characters in the JSON payload (and in any string we emit back).
    response_stream = sys.stdout.buffer
    request = sys.stdin.buffer.read()
    with contextlib.redirect_stdout(sys.stderr):
        out = respond(request)

    payload = json.dumps(out, ensure_ascii=False) + "\n"
    response_stream.write(payload.encode("utf-8"))
    response_stream.flush()
    return 0 if out.get("success") else 1


if __name__ == "__main__":
    raise SystemExit(main())
