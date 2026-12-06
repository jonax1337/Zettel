"""A logo is the caller's file, and an SVG can name other resources: neither renderer may follow them.

The sidecar runs on a server for documents that come from other machines (plan 5.4), so an SVG
logo must not make it fetch a URL or embed a file that lies outside the data set."""
from __future__ import annotations

import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest
import segno
from pypdf import PdfReader

from invoice.pdf import render_invoice_pdf

ENGINES = ["weasyprint", "typst"]


class _Recorder(BaseHTTPRequestHandler):
    requests: list[str]

    def do_GET(self):
        self.requests.append(self.path)
        self.send_response(404)
        self.end_headers()

    def log_message(self, *_args):
        pass


@pytest.fixture
def web():
    """A local web server that records what it is asked for."""
    handler = type("Recorder", (_Recorder,), {"requests": []})
    server = HTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}", handler.requests
    server.shutdown()
    server.server_close()
    thread.join()


def _logo_naming_other_resources(tmp_path: Path, url: str) -> Path:
    secret = tmp_path / "secret.png"
    segno.make("not for the PDF").save(secret, kind="png", scale=4)
    svg = tmp_path / "logo.svg"
    svg.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
        'width="60" height="20" viewBox="0 0 60 20"><rect width="60" height="20" fill="#336"/>'
        f'<image xlink:href="{url}/remote.png" width="20" height="20"/>'
        f'<image xlink:href="{secret.as_uri()}" x="20" width="20" height="20"/>'
        f'<image xlink:href="{secret}" x="40" width="20" height="20"/></svg>',
        encoding="utf-8",
    )
    return svg


def _render(payloads, tmp_path: Path, engine: str, logo: Path | None) -> Path:
    payload = payloads("01-standard-19.json")
    payload["company"]["logoPath"] = str(logo) if logo else None
    payload["settings"] = {"pdf_theme": "classic", "pdf_renderer": engine}
    payload["outputPath"] = str(tmp_path / f"{engine}-{'logo' if logo else 'plain'}.pdf")
    return render_invoice_pdf(payload)


@pytest.mark.parametrize("engine", ENGINES)
def test_an_svg_logo_does_not_make_the_renderer_fetch_a_url(payloads, tmp_path, web, engine):
    url, requests = web

    _render(payloads, tmp_path, engine, _logo_naming_other_resources(tmp_path, url))

    assert requests == []


@pytest.mark.parametrize("engine", ENGINES)
def test_an_svg_logo_does_not_embed_a_file_it_names(payloads, tmp_path, web, engine):
    baseline = _render(payloads, tmp_path, engine, None)
    logo = _logo_naming_other_resources(tmp_path, web[0])

    pdf = _render(payloads, tmp_path, engine, logo)

    assert len(PdfReader(pdf).pages) == 1
    assert len(PdfReader(pdf).pages[0].images) == len(PdfReader(baseline).pages[0].images)
