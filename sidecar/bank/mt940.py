"""MT940 (Swift) bank statement parser.

We use the `mt-940` library which handles the format quirks (different bank
variants, multi-line :86: structured purpose fields, etc.). Output is the same
unified Booking dict as CAMT.053, plus the balances of each statement.

A file may hold several statements (one :20: block each). The library merges all
blocks of one parse into a single set of fields, so every block is parsed on its own.
"""
from __future__ import annotations

import re
from datetime import date
from typing import Any

from .booking import make_booking, make_statement, to_cents

STATEMENT_START = re.compile(r"^(?=:20:)", re.MULTILINE)
BYTE_ORDER_MARK = "\ufeff"


def _transaction_to_booking(data: dict[str, Any], account: str) -> dict[str, Any]:
    amount = data.get("amount")

    val_dt = data.get("date") or data.get("entry_date")

    # Der Verwendungszweck wird immer zusammen als ein String übernommen.
    purpose = data.get("transaction_details") or data.get("purpose") or ""
    if isinstance(purpose, list):
        purpose = " ".join(str(x) for x in purpose if x)

    partner = data.get("applicant_name") or data.get("applicant_creditor_id") or ""

    return make_booking(
        valuta_date=val_dt.isoformat() if isinstance(val_dt, date) else "",
        amount_cent=to_cents(amount.amount) if amount is not None else 0,
        currency=(amount.currency or "") if amount is not None else "",
        party_name=str(partner).strip(),
        party_iban=str(data.get("applicant_iban") or ""),
        purpose=str(purpose).strip(),
        transaction_id=str(data.get("bank_reference") or data.get("customer_reference") or ""),
        account_iban=account,
    )


def _statement_blocks(content: str) -> list[str]:
    """The :20: blocks of a file, and text before the first one only if it holds bookings (not a message header)."""
    blocks = [block for block in STATEMENT_START.split(content) if block.startswith(":20:") or ":61:" in block]
    return blocks or [content]


def _statement_balances(data: dict[str, Any], account: str, bookings: list[dict[str, Any]]) -> dict[str, Any] | None:
    """:60F:/:60M: opening and :62F:/:62M: closing balance (booked ones first); None without both."""
    opening = data.get("final_opening_balance") or data.get("intermediate_opening_balance")
    closing = data.get("final_closing_balance") or data.get("intermediate_closing_balance")
    if opening is None or closing is None:
        return None
    statement_number = str(data.get("statement_number") or "")
    sequence = str(data.get("sequence_number") or "")
    return make_statement(
        account_iban=account,
        currency=closing.amount.currency or "",
        statement_ref=str(data.get("transaction_reference") or ""),
        sequence_number=f"{statement_number}/{sequence}" if sequence else statement_number,
        opening_date=opening.date.isoformat(),
        opening_cent=to_cents(opening.amount.amount),
        closing_date=closing.date.isoformat(),
        closing_cent=to_cents(closing.amount.amount),
        bookings_sum_cent=sum(b["amountCent"] for b in bookings),
    )


def read_mt940(content: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse an MT940 file: (bookings, statement balances)."""
    import mt940  # type: ignore[import-untyped]

    bookings: list[dict[str, Any]] = []
    statements: list[dict[str, Any]] = []
    for block in _statement_blocks(content.lstrip(BYTE_ORDER_MARK)):
        # Without applicant_iban the library glues the counterparty IBAN (?31) in front of the name;
        # reversal_sign makes an RC (reversal of a credit) leave the account like a debit.
        transactions = mt940.models.Transactions(options=mt940.Options(applicant_iban=True, reversal_sign=True))
        try:
            transactions.parse(block)
        except Exception as e:
            raise ValueError(f"MT940-Parse fehlgeschlagen: {e}") from e

        account = str(transactions.data.get("account_identification") or "")
        own = [_transaction_to_booking(tx.data, account) for tx in transactions]
        bookings.extend(own)
        balances = _statement_balances(transactions.data, account, own)
        if balances is not None:
            statements.append(balances)
    return bookings, statements


def parse_mt940(content: str) -> list[dict[str, Any]]:
    return read_mt940(content)[0]
