"""
Extract structured data from a standalone e-invoice XML file (XRechnung or
Factur-X/ZUGFeRD XML without a PDF), in either syntax EN 16931 allows:
UN/CEFACT CII (the syntax Zettel itself writes) or OASIS UBL 2.1 (Invoice and
CreditNote).

Both syntaxes map onto the same dict `extract.extract_from_pdf` returns for
embedded XML, so the app treats a ZUGFeRD PDF, a CII file and a UBL file alike.
Amounts are cents rounded half up; dates are local-midnight Unix seconds.
"""
from __future__ import annotations

import datetime as _dt
from decimal import Decimal
from pathlib import Path
from typing import Any

from .extract import (
    COMMERCIAL_INVOICE_TYPE_CODE,
    CREDIT_NOTE_TYPE_CODE,
    DEFAULT_UNIT_CODE,
    INTRA_EU_REVERSE_CHARGE_CATEGORIES,
    THIRD_COUNTRY_CATEGORY,
    _decimal,
    _email_address,
    _map_invoice,
    _profile_from_urn,
    _text as _cii_text,
    _to_cents,
    _unece_to_label,
    parse_untrusted_xml,
)

CII_ROOT = "{urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100}CrossIndustryInvoice"
UBL_INVOICE_NS = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
UBL_CREDIT_NOTE_NS = "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"
UBL_VAT_SCHEME = "VAT"

UBL_NS = {
    "cac": "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
    "cbc": "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
}


def extract_from_xml(xml_path: str) -> dict[str, Any]:
    """Top-level extract. Returns `{found: bool, syntax?, profile?, xmlFilename?, data?}`;
    `found` is False for XML that is no invoice in CII or UBL."""
    path = Path(xml_path)
    if not path.is_file():
        raise FileNotFoundError(f"XML not found: {xml_path}")
    root = parse_untrusted_xml(path.read_bytes())

    if root.tag == CII_ROOT:
        guideline = _cii_text(
            root,
            "rsm:ExchangedDocumentContext/ram:GuidelineSpecifiedDocumentContextParameter/ram:ID",
            default="",
        )
        return _found("cii", _profile_from_urn(guideline or ""), path.name, _map_invoice(root))

    ubl = _UblDocument.of(root)
    if ubl is None:
        return {"found": False}
    return _found("ubl", _profile_from_urn(ubl.text("cbc:CustomizationID") or ""), path.name, ubl.to_invoice())


def _found(syntax: str, profile: str, filename: str, data: dict[str, Any]) -> dict[str, Any]:
    return {"found": True, "syntax": syntax, "profile": profile, "xmlFilename": filename, "data": data}


def _iso_date_to_unix(raw: str | None) -> int | None:
    if not raw:
        return None
    try:
        d = _dt.date.fromisoformat(raw.strip()[:10])
    except ValueError:
        return None
    return int(_dt.datetime(d.year, d.month, d.day).timestamp())


class _UblDocument:
    """An OASIS UBL 2.1 Invoice or CreditNote; the two differ only in a few element names."""

    def __init__(self, root, is_credit_note_root: bool):
        self.root = root
        prefix = "CreditNote" if is_credit_note_root else "Invoice"
        self.type_code_path = f"cbc:{prefix}TypeCode"
        self.line_path = f"cac:{prefix}Line"
        self.quantity_path = "cbc:CreditedQuantity" if is_credit_note_root else "cbc:InvoicedQuantity"
        self.default_type_code = CREDIT_NOTE_TYPE_CODE if is_credit_note_root else COMMERCIAL_INVOICE_TYPE_CODE

    @classmethod
    def of(cls, root) -> "_UblDocument | None":
        if root.tag == f"{{{UBL_INVOICE_NS}}}Invoice":
            return cls(root, is_credit_note_root=False)
        if root.tag == f"{{{UBL_CREDIT_NOTE_NS}}}CreditNote":
            return cls(root, is_credit_note_root=True)
        return None

    def text(self, xpath: str, node=None) -> str | None:
        found = (self.root if node is None else node).xpath(xpath, namespaces=UBL_NS)
        if not found:
            return None
        value = found[0] if isinstance(found[0], str) else found[0].text
        return value.strip() if value is not None else None

    def cents(self, xpath: str, node=None) -> int:
        amount = _decimal(self.text(xpath, node))
        return _to_cents(amount) if amount is not None else 0

    def to_invoice(self) -> dict[str, Any]:
        type_code = self.text(self.type_code_path) or self.default_type_code
        currency = self.text("cbc:DocumentCurrencyCode") or "EUR"
        tax_groups = self._tax_groups(currency)
        return {
            "invoiceNumber": self.text("cbc:ID"),
            "typeCode": type_code,
            "isCreditNote": type_code == CREDIT_NOTE_TYPE_CODE,
            "issueDate": _iso_date_to_unix(self.text("cbc:IssueDate")),
            # An Invoice states BT-9 in DueDate, a CreditNote in PaymentMeans.
            "dueDate": _iso_date_to_unix(
                self.text("cbc:DueDate") or self.text("cac:PaymentMeans/cbc:PaymentDueDate")
            ),
            "deliveryDate": _iso_date_to_unix(self.text("cac:Delivery/cbc:ActualDeliveryDate")),
            "currency": currency,
            "reverseChargeType": _reverse_charge_type(group["categoryCode"] for group in tax_groups),
            "seller": self._party("cac:AccountingSupplierParty/cac:Party"),
            "buyer": self._party("cac:AccountingCustomerParty/cac:Party"),
            "lineItems": [self._line(node) for node in self.root.findall(self.line_path, UBL_NS)],
            "taxGroups": tax_groups,
            "totals": {
                "subtotal": self.cents("cac:LegalMonetaryTotal/cbc:LineExtensionAmount"),
                "net": self.cents("cac:LegalMonetaryTotal/cbc:TaxExclusiveAmount"),
                "vatAmount": self.cents(self._document_tax_total(currency) + "/cbc:TaxAmount"),
                "total": self.cents("cac:LegalMonetaryTotal/cbc:TaxInclusiveAmount"),
            },
        }

    def _document_tax_total(self, currency: str) -> str:
        """BT-110 sits in the TaxTotal in document currency; a second TaxTotal may carry BT-111."""
        return f"cac:TaxTotal[cbc:TaxAmount/@currencyID='{currency}'][1]" if currency.isalpha() else "cac:TaxTotal[1]"

    def _party(self, xpath: str) -> dict[str, Any]:
        found = self.root.xpath(xpath, namespaces=UBL_NS)
        if not found:
            return {}
        party = found[0]
        return {
            "name": self.text("cac:PartyLegalEntity/cbc:RegistrationName", party)
            or self.text("cac:PartyName/cbc:Name", party),
            "street": self.text("cac:PostalAddress/cbc:StreetName", party) or "",
            "postalCode": self.text("cac:PostalAddress/cbc:PostalZone", party) or "",
            "city": self.text("cac:PostalAddress/cbc:CityName", party) or "",
            "country": self.text("cac:PostalAddress/cac:Country/cbc:IdentificationCode", party) or "DE",
            "vatId": self.text(f"cac:PartyTaxScheme[cac:TaxScheme/cbc:ID='{UBL_VAT_SCHEME}']/cbc:CompanyID", party),
            "taxNumber": self.text(f"cac:PartyTaxScheme[cac:TaxScheme/cbc:ID!='{UBL_VAT_SCHEME}']/cbc:CompanyID", party),
            "email": _email_address(self.text("cbc:EndpointID", party), self.text("cbc:EndpointID/@schemeID", party)),
        }

    def _tax_groups(self, currency: str) -> list[dict[str, Any]]:
        groups = []
        for subtotal in self.root.xpath(self._document_tax_total(currency) + "/cac:TaxSubtotal", namespaces=UBL_NS):
            if _decimal(self.text("cbc:TaxableAmount", subtotal)) is None:
                continue
            groups.append(
                {
                    "vatRate": round(float(_decimal(self.text("cac:TaxCategory/cbc:Percent", subtotal)) or 0)),
                    "basis": self.cents("cbc:TaxableAmount", subtotal),
                    "tax": self.cents("cbc:TaxAmount", subtotal),
                    "categoryCode": self.text("cac:TaxCategory/cbc:ID", subtotal),
                }
            )
        return groups

    def _line(self, line) -> dict[str, Any]:
        quantity = _decimal(self.text(self.quantity_path, line))
        unit_code = self.text(f"{self.quantity_path}/@unitCode", line) or DEFAULT_UNIT_CODE
        unit_price = self._unit_price(line)
        stated_total = _decimal(self.text("cbc:LineExtensionAmount", line))
        quantity_value = float(quantity) if quantity is not None else 1.0
        line_total = (
            _to_cents(stated_total)
            if stated_total is not None
            else _to_cents(Decimal(str(quantity_value)) * unit_price)
        )
        return {
            "description": self.text("cac:Item/cbc:Name", line) or "",
            "quantity": quantity_value,
            "unit": _unece_to_label(unit_code),
            "unitPrice": _to_cents(unit_price),
            "unitPriceDecimal": format(unit_price.normalize(), "f"),
            "vatRate": round(float(_decimal(self.text("cac:Item/cac:ClassifiedTaxCategory/cbc:Percent", line)) or 0)),
            "lineTotal": line_total,
            "categoryCode": self.text("cac:Item/cac:ClassifiedTaxCategory/cbc:ID", line),
        }

    def _unit_price(self, line) -> Decimal:
        """Net price per unit, honoring BT-149 (price quoted per N units)."""
        charge = _decimal(self.text("cac:Price/cbc:PriceAmount", line)) or Decimal(0)
        base_quantity = _decimal(self.text("cac:Price/cbc:BaseQuantity", line))
        return charge / base_quantity if base_quantity else charge


def _reverse_charge_type(categories) -> str:
    for category in categories:
        if category in INTRA_EU_REVERSE_CHARGE_CATEGORIES:
            return "intra_eu"
        if category == THIRD_COUNTRY_CATEGORY:
            return "third_country"
    return "none"
