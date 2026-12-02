"""CAMT.053 (ISO 20022) parser.

We only extract the minimum needed for invoice-matching:
- valuta date
- amount (in cents, signed: credit = positive, debit = negative)
- currency code
- partner name and IBAN
- unstructured remittance / purpose
- transaction-ID for idempotency
- IBAN of the statement's own account
- per camt.053 statement: opening and closing balance, statement id, sequence number

The XML namespace varies (camt.053.001.02, .04, .08…). We strip namespaces
defensively rather than trying to keep up.
"""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any
from xml.etree import ElementTree as ET
from zoneinfo import ZoneInfo

from .booking import make_booking, make_statement, to_cents

DEBIT_INDICATOR = "DBIT"
ACCOUNT_CONTAINERS = frozenset({"Stmt", "Rpt", "Ntfctn"})
STATEMENT_CONTAINER = "Stmt"
# Balance types in order of preference: PRCD (previously closed) stands in when a bank sends no OPBD.
OPENING_BALANCE_TYPES = ("OPBD", "PRCD")
CLOSING_BALANCE_TYPES = ("CLBD",)
ISO_DATE_LENGTH = len("YYYY-MM-DD")
# Dates in Zettel are the German calendar day; a CAMT date-time with a zone is converted to it.
LOCAL_TIMEZONE = ZoneInfo("Europe/Berlin")
FORMAT_SNIFF_LENGTH = 512
XML_PROLOG_SNIFF_LENGTH = 50


def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[1] if "}" in tag else tag


def _findall(elem: ET.Element | None, name: str) -> list[ET.Element]:
    if elem is None:
        return []
    return [c for c in elem.iter() if _strip_ns(c.tag) == name]


def _find(elem: ET.Element | None, name: str) -> ET.Element | None:
    if elem is None:
        return None
    for c in elem.iter():
        if _strip_ns(c.tag) == name:
            return c
    return None


def _find_direct(elem: ET.Element | None, name: str) -> ET.Element | None:
    """Find direct child only — to avoid mismatches across nested entries."""
    if elem is None:
        return None
    for c in list(elem):
        if _strip_ns(c.tag) == name:
            return c
    return None


def _text(elem: ET.Element | None) -> str:
    return (elem.text or "").strip() if elem is not None else ""


def _amount_cents(elem: ET.Element | None) -> int:
    """Convert an <Amt Ccy="EUR">123.45</Amt> element to integer cents."""
    text = _text(elem)
    if not text:
        return 0
    try:
        # CAMT amounts use '.' as decimal separator always (ISO 20022).
        return to_cents(Decimal(text))
    except InvalidOperation as e:
        raise ValueError(f"Ungültiger Betrag im CAMT-Eintrag: {text!r}") from e


def _entry_date(entry: ET.Element) -> str:
    """Valuta date (Wertstellung), else booking date, as ISO YYYY-MM-DD."""
    for container in ("ValDt", "BookgDt"):
        parent = _find_direct(entry, container)
        # CAMT dates are ISO-8601: YYYY-MM-DD (Dt) or YYYY-MM-DDTHH:MM:SS (DtTm).
        date_text = _text(_find(parent, "Dt")) or _text(_find(parent, "DtTm"))
        if date_text:
            return date_text[:ISO_DATE_LENGTH]
    return ""


def _counterparty_name(entry: ET.Element, is_debit: bool) -> str:
    """Name of the other account: the creditor for outgoing, the debtor for incoming money."""
    party = _find(entry, "Cdtr" if is_debit else "Dbtr")
    return _text(_find(party, "Nm"))


def _counterparty_iban(entry: ET.Element, is_debit: bool) -> str:
    """IBAN of the other account, from CdtrAcct for outgoing and DbtrAcct for incoming money."""
    return _text(_find(_find(entry, "CdtrAcct" if is_debit else "DbtrAcct"), "IBAN"))


def _account_iban(statement: ET.Element) -> str:
    """The statement's own account: Stmt/Acct/Id holds an IBAN, or another identifier under Othr."""
    account_id = _find_direct(_find_direct(statement, "Acct"), "Id")
    return _text(_find_direct(account_id, "IBAN")) or _text(_find(_find_direct(account_id, "Othr"), "Id"))


def _signed_amount_cents(elem: ET.Element) -> int:
    amount = _amount_cents(_find_direct(elem, "Amt"))
    return -amount if _text(_find_direct(elem, "CdtDbtInd")) == DEBIT_INDICATOR else amount


def _balance(statement: ET.Element, types: tuple[str, ...]) -> ET.Element | None:
    """The statement's own Bal of the first type that is present."""
    balances = [c for c in statement if _strip_ns(c.tag) == "Bal"]
    for balance_type in types:
        for balance in balances:
            if _text(_find(_find_direct(balance, "Tp"), "Cd")) == balance_type:
                return balance
    return None


def _local_date(date_time: str) -> str:
    """The Berlin day of an ISO date-time; one without a zone (or one that does not parse) keeps its date part."""
    try:
        parsed = datetime.fromisoformat(date_time)
    except ValueError:
        return date_time[:ISO_DATE_LENGTH]
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone(LOCAL_TIMEZONE)
    return parsed.date().isoformat()


def _balance_date(balance: ET.Element) -> str:
    date_el = _find_direct(balance, "Dt")
    plain_date = _text(_find_direct(date_el, "Dt"))
    return plain_date[:ISO_DATE_LENGTH] if plain_date else _local_date(_text(_find_direct(date_el, "DtTm")))


def _statement_balances(statement: ET.Element, account_iban: str, bookings: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The balances of a camt.053 statement; None when it states no opening or no closing booked balance."""
    opening = _balance(statement, OPENING_BALANCE_TYPES)
    closing = _balance(statement, CLOSING_BALANCE_TYPES)
    if opening is None or closing is None:
        return None
    return make_statement(
        account_iban=account_iban,
        currency=_find_direct(closing, "Amt").attrib.get("Ccy", ""),
        statement_ref=_text(_find_direct(statement, "Id")),
        sequence_number=_text(_find_direct(statement, "ElctrncSeqNb")),
        opening_date=_balance_date(opening),
        opening_cent=_signed_amount_cents(opening),
        closing_date=_balance_date(closing),
        closing_cent=_signed_amount_cents(closing),
        bookings_sum_cent=sum(b["amountCent"] for b in bookings),
    )


def _purpose(entry: ET.Element) -> str:
    return " ".join(text for text in map(_text, _findall(entry, "Ustrd")) if text)


def _entry_to_booking(entry: ET.Element, account_iban: str) -> dict[str, Any]:
    amount_el = _find_direct(entry, "Amt")
    # CdtDbtInd: CRDT = Geldeingang (positiv), DBIT = Geldausgang (negativ).
    is_debit = _text(_find_direct(entry, "CdtDbtInd")) == DEBIT_INDICATOR

    return make_booking(
        valuta_date=_entry_date(entry),
        amount_cent=_signed_amount_cents(entry),
        currency=amount_el.attrib.get("Ccy", "") if amount_el is not None else "",
        party_name=_counterparty_name(entry, is_debit),
        party_iban=_counterparty_iban(entry, is_debit),
        purpose=_purpose(entry),
        transaction_id=_text(_find(entry, "AcctSvcrRef")) or _text(_find(entry, "EndToEndId")),
        account_iban=account_iban,
    )


def _account_containers(root: ET.Element) -> list[ET.Element]:
    """Statements (camt.053), reports (camt.052) and notifications (camt.054) each name their account."""
    return [c for c in root.iter() if _strip_ns(c.tag) in ACCOUNT_CONTAINERS]


def read_camt(content: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse a CAMT file, whose statements may cover several accounts: (bookings, statement balances).

    Only camt.053 statements carry reliable balances; reports (camt.052) and notifications (camt.054)
    yield none.
    """
    root = ET.fromstring(content)
    containers = _account_containers(root)
    if not containers:
        return [_entry_to_booking(entry, "") for entry in _findall(root, "Ntry")], []
    bookings: list[dict[str, Any]] = []
    statements: list[dict[str, Any]] = []
    for container in containers:
        account_iban = _account_iban(container)
        own = [_entry_to_booking(entry, account_iban) for entry in _findall(container, "Ntry")]
        bookings.extend(own)
        balances = _statement_balances(container, account_iban, own) if _strip_ns(container.tag) == STATEMENT_CONTAINER else None
        if balances is not None:
            statements.append(balances)
    return bookings, statements


def parse_camt053(content: str) -> list[dict[str, Any]]:
    return read_camt(content)[0]


def detect_format(content: str) -> str:
    """Return 'camt' if the content looks like CAMT.053 XML, else 'mt940'."""
    head = content.lstrip()[:FORMAT_SNIFF_LENGTH]
    if head.startswith("<?xml") or "<Document" in head or "camt.053" in head.lower():
        return "camt"
    # MT940 uses `:20:` tag near the top.
    if ":20:" in head:
        return "mt940"
    # Fallback — try XML first.
    return "camt" if "<" in head[:XML_PROLOG_SNIFF_LENGTH] else "mt940"
