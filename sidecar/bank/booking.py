"""The unified `Booking` dict shared by the CAMT.053 and MT940 parsers."""
from __future__ import annotations

from decimal import Decimal
from typing import Any

CENTS_PER_UNIT = 100


def to_cents(amount: Decimal) -> int:
    return int((amount * CENTS_PER_UNIT).to_integral_value())


def normalize_account(account: str) -> str:
    """IBANs are printed in groups of four; compare and store them without spaces."""
    return "".join(account.split()).upper()


def make_statement(
    *,
    account_iban: str,
    currency: str,
    statement_ref: str,
    sequence_number: str,
    opening_date: str,
    opening_cent: int,
    closing_date: str,
    closing_cent: int,
    bookings_sum_cent: int,
) -> dict[str, Any]:
    """One statement's balances (signed cents, dates as ISO YYYY-MM-DD) and the sum of its own bookings."""
    return {
        "accountIban": normalize_account(account_iban),
        "currency": currency,
        "statementRef": statement_ref,
        "sequenceNumber": sequence_number,
        "openingDate": opening_date,
        "openingCent": opening_cent,
        "closingDate": closing_date,
        "closingCent": closing_cent,
        "bookingsSumCent": bookings_sum_cent,
    }


def make_booking(
    *,
    valuta_date: str,
    amount_cent: int,
    currency: str,
    party_name: str,
    party_iban: str,
    purpose: str,
    transaction_id: str,
    account_iban: str,
) -> dict[str, Any]:
    return {
        "valutaDate": valuta_date,
        "amountCent": amount_cent,
        "currency": currency,
        "partyName": party_name,
        "partyIban": normalize_account(party_iban),
        "purpose": purpose,
        "transactionId": transaction_id,
        "accountIban": normalize_account(account_iban),
    }
