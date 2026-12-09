"""Request routing and error codes of the JSON-RPC entry point (main.py).

The host (Rust) branches on `error.code`, so every code stays pinned here.
"""
from __future__ import annotations

import io
import json
import sys
from pathlib import Path

import pytest

import main


def _error_code(response: dict) -> str:
    assert response["success"] is False
    return response["error"]["code"]


def test_ping():
    assert main.handle({"command": "ping"}) == {"success": True, "pong": True}


def test_unknown_command():
    assert _error_code(main.handle({"command": "nope"})) == "UNKNOWN_COMMAND"


def test_unhashable_command_is_unknown_not_a_crash():
    assert _error_code(main.handle({"command": ["ping"]})) == "UNKNOWN_COMMAND"


@pytest.mark.parametrize("command", ["extract_zugferd", "extract_xml_only", "extract_text_pdf"])
def test_extract_commands_require_pdf_path(command):
    assert _error_code(main.handle({"command": command, "payload": {}})) == "MISSING_FIELD"


@pytest.mark.parametrize("command", ["extract_zugferd", "extract_xml_only", "extract_text_pdf"])
def test_extract_commands_report_missing_file(command, tmp_path):
    request = {"command": command, "payload": {"pdfPath": str(tmp_path / "missing.pdf")}}
    assert _error_code(main.handle(request)) == "PDF_NOT_FOUND"


@pytest.mark.parametrize("command", ["generate_invoice", "generate_offer", "generate_reminder", "generate_xrechnung"])
def test_generate_commands_report_missing_payload_field(command):
    assert _error_code(main.handle({"command": command, "payload": {}})) == "MISSING_FIELD"


def test_generate_xrechnung_writes_the_xml_file_and_reports_its_path_as_given(tmp_path):
    payload_file = Path(__file__).parent.parent / "test-payloads" / "08-xrechnung-standard-19.json"
    payload = json.loads(payload_file.read_text(encoding="utf-8"))["payload"]
    (tmp_path / "a").mkdir()
    # Not as resolved: the app stores the path that comes back.
    given = f"{(tmp_path / 'a').as_posix()}/../Rechnungen/RE-2026-XR-01.xml"
    payload["outputPath"] = given
    response = main.handle({"command": "generate_xrechnung", "payload": payload})
    assert response["success"] is True
    assert response["xmlPath"] == given
    assert "xrechnung_3.0" in (tmp_path / "Rechnungen" / "RE-2026-XR-01.xml").read_text(encoding="utf-8")


def test_einvoice_xml_requires_its_path_and_reports_a_missing_file(tmp_path):
    assert _error_code(main.handle({"command": "extract_einvoice_xml", "payload": {}})) == "MISSING_FIELD"
    request = {"command": "extract_einvoice_xml", "payload": {"xmlPath": str(tmp_path / "missing.xml")}}
    assert _error_code(main.handle(request)) == "XML_NOT_FOUND"


def test_text_fields_require_text_but_accept_blank_text():
    assert _error_code(main.handle({"command": "extract_text_fields", "payload": {}})) == "MISSING_FIELD"
    response = main.handle({"command": "extract_text_fields", "payload": {"text": ""}})
    assert response == {"success": True, "found": False, "textLength": 0}


def test_bank_statement_requires_path():
    assert _error_code(main.handle({"command": "parse_bank_statement"})) == "MISSING_FIELD"


def test_bank_statement_missing_file(tmp_path):
    request = {"command": "parse_bank_statement", "payload": {"path": str(tmp_path / "x.xml")}}
    assert _error_code(main.handle(request)) == "FILE_NOT_FOUND"


def test_bank_statement_unknown_format(tmp_path):
    statement = tmp_path / "statement.txt"
    statement.write_text("irrelevant", encoding="utf-8")
    request = {"command": "parse_bank_statement", "payload": {"path": str(statement), "format": "csv"}}
    assert _error_code(main.handle(request)) == "UNKNOWN_FORMAT"


def test_bank_statement_parse_failure_is_reported(tmp_path):
    statement = tmp_path / "broken.xml"
    statement.write_text("<Document>", encoding="utf-8")
    request = {"command": "parse_bank_statement", "payload": {"path": str(statement), "format": "camt"}}
    response = main.handle(request)
    assert _error_code(response) == "PARSE_FAILED"
    assert response["error"]["details"]


def test_bank_statement_response_carries_bookings_and_statement_balances(tmp_path):
    statement = tmp_path / "statement.sta"
    statement.write_text(
        ":20:REF\n:25:12345678/0123456789\n:28C:1/1\n:60F:C250301EUR10,00\n"
        ":61:2503020302CR5,00NTRFNONREF\n:86:166?00X\n:62F:C250302EUR15,00\n",
        encoding="utf-8",
    )
    response = main.handle({"command": "parse_bank_statement", "payload": {"path": str(statement)}})
    assert response["format"] == "mt940"
    assert [b["amountCent"] for b in response["bookings"]] == [500]
    assert [(s["openingCent"], s["closingCent"], s["bookingsSumCent"]) for s in response["statements"]] == [(1000, 1500, 500)]


def test_bank_statement_file_with_a_byte_order_mark_is_read_completely(tmp_path):
    statement = tmp_path / "statement.sta"
    one = ":20:ONE\n:25:12345678/0123456789\n:28C:1/1\n:60F:C250301EUR10,00\n:61:2503020302CR5,00NTRFNONREF\n:86:166?00X\n:62F:C250302EUR15,00\n"
    two = ":20:TWO\n:25:12345678/0123456789\n:28C:2/1\n:60F:C250302EUR15,00\n:61:2503030303CR5,00NTRFREF-2\n:86:166?00Y\n:62F:C250303EUR20,00\n"
    statement.write_bytes(b"\xef\xbb\xbf" + (one + two).encode("utf-8"))

    response = main.handle({"command": "parse_bank_statement", "payload": {"path": str(statement)}})

    assert [s["statementRef"] for s in response["statements"]] == ["ONE", "TWO"]
    assert len(response["bookings"]) == 2


class TestRespond:
    def test_empty_input(self):
        assert _error_code(main.respond(b"  \n")) == "EMPTY_REQUEST"

    def test_invalid_json(self):
        assert _error_code(main.respond(b"{not json")) == "INVALID_JSON"

    def test_invalid_utf8(self):
        assert _error_code(main.respond(b"\xff\xfe")) == "INVALID_JSON"

    def test_non_object_request_is_rejected_not_a_crash(self):
        assert _error_code(main.respond(b"[1, 2]")) == "INVALID_JSON"

    def test_roundtrip(self):
        assert main.respond(json.dumps({"command": "ping"}).encode("utf-8"))["pong"] is True


def test_a_handler_that_prints_still_leaves_one_json_object_on_stdout(monkeypatch, capsys):
    def noisy(_payload):
        print("WeasyPrint warning: something odd")
        return {"success": True}

    monkeypatch.setitem(main._COMMANDS, "noisy", main._Command(noisy, "NOISY_FAILED"))
    stdout = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
    monkeypatch.setattr(sys, "stdin", io.TextIOWrapper(io.BytesIO(b'{"command": "noisy"}')))
    monkeypatch.setattr(sys, "stdout", stdout)

    assert main.main() == 0
    stdout.flush()  # what the interpreter does at exit: text a handler left in the text layer comes out now

    assert json.loads(stdout.buffer.getvalue()) == {"success": True}
    assert "WeasyPrint warning: something odd" in capsys.readouterr().err
