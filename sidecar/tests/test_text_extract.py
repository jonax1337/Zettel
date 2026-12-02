"""Regex heuristics of the text-layer fallback extractor."""
from __future__ import annotations

import datetime as dt

import pytest

from invoice.text_extract import (
    _de_amount_to_cents,
    _find_due_date,
    _find_issue_date,
    _find_total_cents,
    _find_vat_id,
    _guess_vendor_name,
    extract_fields_from_text,
)


def _unix(year: int, month: int, day: int) -> int:
    return int(dt.datetime(year, month, day).timestamp())


@pytest.mark.parametrize(
    "raw, cents",
    [("1.234,56", 123456), ("1234,56", 123456), ("1234.56", 123456), ("0,99", 99), ("abc", None), ("", None)],
)
def test_amount_parsing(raw, cents):
    assert _de_amount_to_cents(raw) == cents


class TestFieldsFromText:
    def test_recognized_text_yields_the_fields(self):
        text = "Muster GmbH\nRechnung Nr. RE-77\nRechnungsdatum\n16.05.2025\nGesamtbetrag 119,00 €\nUSt-IdNr. DE123456789"
        result = extract_fields_from_text(text)
        assert result["found"] is True
        data = result["data"]
        assert (data["vendorName"], data["invoiceNumber"], data["totalCents"], data["vendorVatId"]) == (
            "Muster GmbH", "RE-77", 11900, "DE123456789",
        )
        assert data["issueDate"] is not None

    def test_blank_text_is_not_found(self):
        assert extract_fields_from_text("  \n ") == {"found": False, "textLength": 0}


class TestTotal:
    def test_cue_with_currency(self):
        assert _find_total_cents("Gesamtbetrag: 1.190,00 EUR") == 119000

    def test_value_does_not_swallow_digits_of_the_next_line(self):
        assert _find_total_cents("Gesamtbetrag 119,00\n2025 Seite 1") == 11900

    def test_falls_back_to_largest_eur_amount(self):
        assert _find_total_cents("Position 10,00 EUR\nPosition 25,50 EUR") == 2550

    def test_nothing_found(self):
        assert _find_total_cents("keine Beträge") is None

    def test_a_specific_cue_alone_on_its_line_takes_the_value_below(self):
        assert _find_total_cents("Gesamtbetrag:\n119,00 EUR\nBar 200,00 EUR") == 11900
        assert _find_total_cents("Gesamtbetrag\n119,00 €\nGegeben\n150,00 €") == 11900

    def test_a_specific_cue_wins_over_a_generic_one_above_it(self):
        assert _find_total_cents("Total 3 Positionen\nRechnungsbetrag 59,50 EUR") == 5950

    def test_a_column_header_does_not_take_the_amount_below_it(self):
        # Recognized text of a scan lists a table column by column.
        text = "Gesamt\n960,00 €\n500,00 €\nNetto\n1.460,00 €\nGesamtbetrag\n1.737,40 €"
        assert _find_total_cents(text) == 173740


class TestDates:
    def test_issue_date_from_cue(self):
        assert _find_issue_date("Rechnungsdatum: 03.02.2025") == _unix(2025, 2, 3)

    def test_due_date_label_is_not_mistaken_for_the_issue_date(self):
        text = "Fälligkeitsdatum: 17.02.2025\nRechnungsdatum: 03.02.2025"
        assert _find_issue_date(text) == _unix(2025, 2, 3)

    def test_issue_date_falls_back_to_first_date(self):
        assert _find_issue_date("Leistung am 05.03.25 erbracht") == _unix(2025, 3, 5)

    def test_iso_date(self):
        assert _find_due_date("Due date: 2025-04-01") == _unix(2025, 4, 1)

    def test_impossible_date_is_ignored(self):
        assert _find_due_date("Fällig am: 31.02.2025") is None


def test_vat_id_whitespace_removed():
    assert _find_vat_id("USt-IdNr. DE 123456789") == "DE123456789"


class TestVendorName:
    def test_first_meaningful_line(self):
        assert _guess_vendor_name("Rechnung\n12.03.2025\nMuster GmbH\nStraße 1") == "Muster GmbH"

    def test_none_when_only_noise(self):
        assert _guess_vendor_name("--\n12345\n") is None
