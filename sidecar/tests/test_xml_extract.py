"""Standalone e-invoice XML (CII and UBL) mapped onto expense data (invoice/xml_extract.py)."""
from __future__ import annotations

from pathlib import Path

import pytest

from invoice.extract import _email_address
from invoice.xml_extract import extract_from_xml

FIXTURES = Path(__file__).parent / "fixtures" / "xrechnung"
CII_INVOICE = FIXTURES / "01.01a-INVOICE_uncefact.xml"
UBL_INVOICE = FIXTURES / "01.01a-INVOICE_ubl.xml"

_UBL_CREDIT_NOTE = """<?xml version="1.0" encoding="UTF-8"?>
<CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017</cbc:CustomizationID>
  <cbc:ID>GS-7</cbc:ID>
  <cbc:IssueDate>2026-03-02</cbc:IssueDate>
  <cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PostalAddress><cbc:StreetName>Kade 1</cbc:StreetName><cbc:CityName>Rotterdam</cbc:CityName>
      <cbc:PostalZone>3011</cbc:PostalZone><cac:Country><cbc:IdentificationCode>NL</cbc:IdentificationCode></cac:Country>
    </cac:PostalAddress>
    <cac:PartyTaxScheme><cbc:CompanyID>NL123456789B01</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
    <cac:PartyLegalEntity><cbc:RegistrationName>Voorbeeld B.V.</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cac:PartyLegalEntity><cbc:RegistrationName>Kunde GmbH</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:Party></cac:AccountingCustomerParty>
  <cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cbc:PaymentDueDate>2026-03-16</cbc:PaymentDueDate></cac:PaymentMeans>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">0.00</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">50.00</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">0.00</cbc:TaxAmount>
      <cac:TaxCategory><cbc:ID>AE</cbc:ID><cbc:Percent>0</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">50.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">50.00</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">50.00</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">50.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:CreditNoteLine>
    <cbc:ID>1</cbc:ID>
    <cbc:CreditedQuantity unitCode="HUR">2.5</cbc:CreditedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">50.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>Beratung</cbc:Name>
      <cac:ClassifiedTaxCategory><cbc:ID>AE</cbc:ID><cbc:Percent>0</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">200.00</cbc:PriceAmount><cbc:BaseQuantity unitCode="HUR">10</cbc:BaseQuantity></cac:Price>
  </cac:CreditNoteLine>
</CreditNote>
"""


def test_the_same_invoice_reads_alike_in_cii_and_ubl():
    cii = extract_from_xml(str(CII_INVOICE))
    ubl = extract_from_xml(str(UBL_INVOICE))

    assert (cii["syntax"], ubl["syntax"]) == ("cii", "ubl")
    assert cii["data"] == ubl["data"]


def test_a_ubl_invoice_yields_number_dates_amounts_and_lines():
    result = extract_from_xml(str(UBL_INVOICE))
    data = result["data"]

    assert result["found"] is True
    assert result["xmlFilename"] == UBL_INVOICE.name
    assert data["invoiceNumber"] == "123456XX"
    assert data["isCreditNote"] is False
    assert data["seller"]["name"] == "[Seller name]"
    assert data["seller"]["vatId"] == "DE 123456789"
    assert data["totals"] == {"subtotal": 31486, "net": 31486, "vatAmount": 2204, "total": 33690}
    assert data["taxGroups"] == [{"vatRate": 7, "basis": 31486, "tax": 2204, "categoryCode": "S"}]
    assert [(line["description"], line["lineTotal"]) for line in data["lineItems"]] == [
        ("Zeitschrift [...]", 28879),
        ("Porto + Versandkosten", 2607),
    ]


def test_a_ubl_credit_note_reads_its_own_element_names(tmp_path):
    path = tmp_path / "gutschrift.xml"
    path.write_text(_UBL_CREDIT_NOTE, encoding="utf-8")

    data = extract_from_xml(str(path))["data"]

    assert data["isCreditNote"] is True
    assert data["typeCode"] == "381"
    assert data["dueDate"] is not None and data["dueDate"] > data["issueDate"]
    assert data["reverseChargeType"] == "intra_eu"
    line = data["lineItems"][0]
    assert (line["quantity"], line["unit"], line["unitPrice"], line["lineTotal"]) == (2.5, "h", 2000, 5000)


def test_entities_in_foreign_xml_are_not_expanded(tmp_path):
    secret = tmp_path / "secret.txt"
    secret.write_text("TOPSECRET", encoding="utf-8")
    hostile = _UBL_CREDIT_NOTE.replace(
        '<?xml version="1.0" encoding="UTF-8"?>',
        f'<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE CreditNote [<!ENTITY leak SYSTEM "{secret.as_uri()}">]>',
    ).replace("<cbc:ID>GS-7</cbc:ID>", "<cbc:ID>&leak;</cbc:ID>")
    path = tmp_path / "hostile.xml"
    path.write_text(hostile, encoding="utf-8")

    result = extract_from_xml(str(path))

    assert "TOPSECRET" not in repr(result)


def test_xml_that_is_no_invoice_is_not_found(tmp_path):
    path = tmp_path / "other.xml"
    path.write_text("<note><to>Tove</to></note>", encoding="utf-8")

    assert extract_from_xml(str(path)) == {"found": False}


def test_an_electronic_address_is_an_email_only_in_the_email_scheme():
    assert _email_address("seller@email.de", "EM") == "seller@email.de"
    assert _email_address("rechnung@acme.example", None) == "rechnung@acme.example"
    assert _email_address("DE123456789", "9930") is None
    assert _email_address("04011000-12345-34", "0204") is None


def test_a_missing_file_raises(tmp_path):
    with pytest.raises(FileNotFoundError):
        extract_from_xml(str(tmp_path / "missing.xml"))
