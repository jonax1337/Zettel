"""CAMT.053 / MT940 parsers: both must yield the same unified booking dicts."""
from __future__ import annotations

import pytest

from bank.camt import detect_format, parse_camt053, read_camt
from bank.mt940 import parse_mt940, read_mt940

CAMT_STATEMENT = """<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
  <Acct><Id><IBAN>DE02 1203 0000 0000 2020 51</IBAN></Id></Acct>
  <Ntry>
    <Amt Ccy="EUR">119.00</Amt><CdtDbtInd>CRDT</CdtDbtInd>
    <BookgDt><Dt>2025-03-01</Dt></BookgDt><ValDt><Dt>2025-03-02</Dt></ValDt>
    <NtryDtls><TxDtls>
      <Refs><EndToEndId>E2E-1</EndToEndId></Refs>
      <RltdPties><Dbtr><Nm>Kunde GmbH</Nm></Dbtr><DbtrAcct><Id><IBAN>DE89370400440532013000</IBAN></Id></DbtrAcct>
        <Cdtr><Nm>Ich Freiberufler</Nm></Cdtr><CdtrAcct><Id><IBAN>DE02120300000000202051</IBAN></Id></CdtrAcct></RltdPties>
      <RmtInf><Ustrd>RE-2025-0001</Ustrd><Ustrd>Danke</Ustrd></RmtInf>
    </TxDtls></NtryDtls>
  </Ntry>
  <Ntry>
    <Amt Ccy="EUR">50.00</Amt><CdtDbtInd>DBIT</CdtDbtInd>
    <BookgDt><DtTm>2025-03-05T10:15:00</DtTm></BookgDt>
    <NtryDtls><TxDtls>
      <RltdPties><Dbtr><Nm>Ich Freiberufler</Nm></Dbtr><Cdtr><Nm>Lieferant AG</Nm></Cdtr></RltdPties>
    </TxDtls></NtryDtls>
  </Ntry>
</Stmt><Stmt>
  <Acct><Id><Othr><Id>0123456789</Id></Othr></Id></Acct>
  <Ntry>
    <Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><ValDt><Dt>2025-03-06</Dt></ValDt>
  </Ntry>
</Stmt></BkToCstmrStmt></Document>"""


class TestCamt:
    def setup_method(self):
        self.credit, self.debit, self.other_account = parse_camt053(CAMT_STATEMENT)

    def test_credit_is_positive_with_payer_as_partner(self):
        assert self.credit["amountCent"] == 11900
        assert self.credit["partyName"] == "Kunde GmbH"

    def test_debit_is_negative_with_payee_as_partner(self):
        assert self.debit["amountCent"] == -5000
        assert self.debit["partyName"] == "Lieferant AG"

    def test_valuta_date_is_read_from_plain_dt_element(self):
        assert self.credit["valutaDate"] == "2025-03-02"

    def test_booking_date_with_time_is_the_fallback(self):
        assert self.debit["valutaDate"] == "2025-03-05"

    def test_purpose_joins_unstructured_remittance(self):
        assert self.credit["purpose"] == "RE-2025-0001 Danke"

    def test_transaction_id_and_currency(self):
        assert self.credit["transactionId"] == "E2E-1"
        assert self.credit["currency"] == "EUR"

    def test_counterparty_iban_is_the_payers_for_money_received(self):
        assert self.credit["partyIban"] == "DE89370400440532013000"

    def test_counterparty_iban_is_empty_when_the_bank_gives_none(self):
        assert self.debit["partyIban"] == ""

    def test_account_iban_of_each_statement_without_spaces(self):
        assert self.credit["accountIban"] == "DE02120300000000202051"
        assert self.debit["accountIban"] == "DE02120300000000202051"
        assert self.other_account["accountIban"] == "0123456789"

    def test_reports_and_notifications_are_read_like_statements(self):
        report = CAMT_STATEMENT.replace("<Stmt>", "<Rpt>").replace("</Stmt>", "</Rpt>")
        notification = CAMT_STATEMENT.replace("<Stmt>", "<Ntfctn>").replace("</Stmt>", "</Ntfctn>")
        for content in (report, notification):
            bookings = parse_camt053(content)
            assert [b["accountIban"] for b in bookings] == [
                "DE02120300000000202051", "DE02120300000000202051", "0123456789"
            ]

    def test_entries_outside_any_account_container_are_still_read(self):
        bare = """<Document><Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>CRDT</CdtDbtInd>
          <ValDt><Dt>2025-03-02</Dt></ValDt></Ntry></Document>"""
        (booking,) = parse_camt053(bare)
        assert booking["amountCent"] == 100
        assert booking["accountIban"] == ""

    def test_malformed_amount_fails_loudly(self):
        broken = CAMT_STATEMENT.replace("119.00", "1,19")
        with pytest.raises(ValueError, match="1,19"):
            parse_camt053(broken)


MT940_STATEMENT = (
    ":20:STARTUMSE\n"
    ":25:12345678/0123456789\n"
    ":28C:0/1\n"
    ":60F:C250301EUR1000,00\n"
    ":61:2503020302CR119,00NTRFNONREF\n"
    ":86:166?00GUTSCHRIFT?20RE-2025-0001?32Kunde GmbH\n"
    ":62F:C250302EUR1119,00\n"
)


class TestMt940:
    def test_credit_booking(self):
        (booking,) = parse_mt940(MT940_STATEMENT)
        assert booking["amountCent"] == 11900
        assert booking["currency"] == "EUR"
        assert booking["valutaDate"] == "2025-03-02"
        assert set(booking) == {
            "valutaDate", "amountCent", "currency", "partyName", "partyIban", "purpose", "transactionId",
            "accountIban",
        }
        assert booking["accountIban"] == "12345678/0123456789"

    def test_counterparty_iban_is_split_off_the_name(self):
        statement = MT940_STATEMENT.replace("?32Kunde GmbH", "?30BYLADEM1001?31DE89370400440532013000?32Kunde GmbH")
        (booking,) = parse_mt940(statement)
        assert booking["partyName"] == "Kunde GmbH"
        assert booking["partyIban"] == "DE89370400440532013000"


def _camt_balance(code: str, amount: str, indicator: str, date: str, currency: str = "EUR", date_tag: str = "Dt") -> str:
    return (
        f"<Bal><Tp><CdOrPrtry><Cd>{code}</Cd></CdOrPrtry></Tp><Amt Ccy=\"{currency}\">{amount}</Amt>"
        f"<CdtDbtInd>{indicator}</CdtDbtInd><Dt><{date_tag}>{date}</{date_tag}></Dt></Bal>"
    )


def _camt_entry(amount: str, indicator: str, date: str) -> str:
    return (
        f"<Ntry><Amt Ccy=\"EUR\">{amount}</Amt><CdtDbtInd>{indicator}</CdtDbtInd>"
        f"<ValDt><Dt>{date}</Dt></ValDt></Ntry>"
    )


def _camt_statement(container: str, account: str, balances: str, entries: str, head: str = "") -> str:
    return f"<{container}>{head}<Acct><Id><IBAN>{account}</IBAN></Id></Acct>{balances}{entries}</{container}>"


def _camt_file(*statements: str) -> str:
    return (
        '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>'
        + "".join(statements)
        + "</BkToCstmrStmt></Document>"
    )


class TestCamtStatements:
    def test_balances_of_two_statements_with_their_own_bookings_sum(self):
        march = _camt_statement(
            "Stmt",
            "DE02 1203 0000 0000 2020 51",
            _camt_balance("OPBD", "1000.00", "CRDT", "2025-03-01") + _camt_balance("CLBD", "1119.00", "CRDT", "2025-03-31"),
            _camt_entry("119.00", "CRDT", "2025-03-02"),
            head="<Id>STMT-MARCH</Id><ElctrncSeqNb>3</ElctrncSeqNb>",
        )
        other = _camt_statement(
            "Stmt",
            "0123456789",
            _camt_balance("OPBD", "50.00", "CRDT", "2025-03-01") + _camt_balance("CLBD", "40.00", "CRDT", "2025-03-31"),
            _camt_entry("10.00", "DBIT", "2025-03-05"),
        )
        bookings, statements = read_camt(_camt_file(march, other))

        assert [b["amountCent"] for b in bookings] == [11900, -1000]
        assert statements == [
            {
                "accountIban": "DE02120300000000202051",
                "currency": "EUR",
                "statementRef": "STMT-MARCH",
                "sequenceNumber": "3",
                "openingDate": "2025-03-01",
                "openingCent": 100000,
                "closingDate": "2025-03-31",
                "closingCent": 111900,
                "bookingsSumCent": 11900,
            },
            {
                "accountIban": "0123456789",
                "currency": "EUR",
                "statementRef": "",
                "sequenceNumber": "",
                "openingDate": "2025-03-01",
                "openingCent": 5000,
                "closingDate": "2025-03-31",
                "closingCent": 4000,
                "bookingsSumCent": -1000,
            },
        ]

    def test_debit_balances_are_negative(self):
        statement = _camt_statement(
            "Stmt",
            "DE02120300000000202051",
            _camt_balance("OPBD", "100.00", "DBIT", "2025-03-01") + _camt_balance("CLBD", "30.50", "DBIT", "2025-03-02"),
            _camt_entry("69.50", "CRDT", "2025-03-02"),
        )
        (balances,) = read_camt(_camt_file(statement))[1]
        assert (balances["openingCent"], balances["closingCent"], balances["bookingsSumCent"]) == (-10000, -3050, 6950)

    def test_prcd_stands_in_for_a_missing_opening_balance_but_not_for_opbd(self):
        only_prcd = _camt_statement(
            "Stmt", "DE02120300000000202051",
            _camt_balance("PRCD", "10.00", "CRDT", "2025-03-01") + _camt_balance("CLBD", "20.00", "CRDT", "2025-03-02"), "",
        )
        both = _camt_statement(
            "Stmt", "DE02120300000000202051",
            _camt_balance("PRCD", "10.00", "CRDT", "2025-02-28")
            + _camt_balance("OPBD", "11.00", "CRDT", "2025-03-01")
            + _camt_balance("CLBD", "20.00", "CRDT", "2025-03-02"),
            "",
        )
        assert read_camt(_camt_file(only_prcd))[1][0]["openingCent"] == 1000
        assert read_camt(_camt_file(both))[1][0]["openingCent"] == 1100

    def test_a_statement_without_opening_or_closing_balance_yields_none(self):
        no_closing = _camt_statement("Stmt", "DE02120300000000202051", _camt_balance("OPBD", "1.00", "CRDT", "2025-03-01"), "")
        no_opening = _camt_statement("Stmt", "DE02120300000000202051", _camt_balance("CLBD", "1.00", "CRDT", "2025-03-01"), "")
        assert read_camt(_camt_file(no_closing, no_opening))[1] == []

    def test_reports_and_notifications_carry_no_statements(self):
        balances = _camt_balance("OPBD", "1.00", "CRDT", "2025-03-01") + _camt_balance("CLBD", "2.00", "CRDT", "2025-03-01")
        entries = _camt_entry("1.00", "CRDT", "2025-03-01")
        for container in ("Rpt", "Ntfctn"):
            bookings, statements = read_camt(_camt_file(_camt_statement(container, "DE02120300000000202051", balances, entries)))
            assert len(bookings) == 1
            assert statements == []

    @pytest.mark.parametrize(
        ("date_time", "expected"),
        [
            ("2025-03-31T22:30:00Z", "2025-04-01"),
            ("2025-03-01T00:00:00+01:00", "2025-03-01"),
            ("2025-03-01T23:30:00-05:00", "2025-03-02"),
            ("2025-03-31T10:00:00", "2025-03-31"),
            ("2025-03-31T23:59:59.123", "2025-03-31"),
        ],
    )
    def test_a_balance_date_time_with_a_zone_is_the_berlin_day(self, date_time, expected):
        statement = _camt_statement(
            "Stmt",
            "DE02120300000000202051",
            _camt_balance("OPBD", "1.00", "CRDT", date_time, date_tag="DtTm")
            + _camt_balance("CLBD", "2.00", "CRDT", "2025-05-05"),
            "",
        )
        (balances,) = read_camt(_camt_file(statement))[1]
        assert balances["openingDate"] == expected
        assert balances["closingDate"] == "2025-05-05"

    def test_the_existing_fixture_without_balances_yields_no_statements(self):
        assert read_camt(CAMT_STATEMENT)[1] == []


class TestMt940Statements:
    def test_balances_of_the_booked_opening_and_closing(self):
        (booking,), (statement,) = read_mt940(MT940_STATEMENT)
        assert booking["amountCent"] == 11900
        assert statement == {
            "accountIban": "12345678/0123456789",
            "currency": "EUR",
            "statementRef": "STARTUMSE",
            "sequenceNumber": "0/1",
            "openingDate": "2025-03-01",
            "openingCent": 100000,
            "closingDate": "2025-03-02",
            "closingCent": 111900,
            "bookingsSumCent": 11900,
        }

    def test_several_statements_in_one_file_are_kept_apart_with_their_own_accounts(self):
        second = (
            ":20:NEXT\n:25:99999999/0000000001\n:28C:1/1\n"
            ":60M:D250302EUR20,50\n"
            ":61:2503030303DR5,25NTRFNONREF\n:86:166?00Miete\n"
            ":61:2503030303CR1,00NTRFNONREF\n:86:166?00Rueckerstattung\n"
            ":62M:D250303EUR24,75\n"
        )
        bookings, statements = read_mt940(MT940_STATEMENT + second)

        assert [(b["accountIban"], b["amountCent"]) for b in bookings] == [
            ("12345678/0123456789", 11900),
            ("99999999/0000000001", -525),
            ("99999999/0000000001", 100),
        ]
        assert [(s["accountIban"], s["statementRef"], s["openingCent"], s["closingCent"], s["bookingsSumCent"]) for s in statements] == [
            ("12345678/0123456789", "STARTUMSE", 100000, 111900, 11900),
            ("99999999/0000000001", "NEXT", -2050, -2475, -425),
        ]

    def test_bookings_of_two_statements_of_one_account_keep_their_fields(self):
        content = (
            ":20:A\n:25:11111111/111\n:28C:1/1\n:60F:C250301EUR1000,00\n"
            ":61:2503020302CR119,00NTRFNONREF\n"
            ":86:166?00GUTSCHRIFT?20RE-2025-0001?21Danke?30BYLADEM1001?31DE89370400440532013000?32Kunde GmbH\n"
            ":62F:C250302EUR1119,00\n"
            ":20:B\n:25:11111111/111\n:28C:2/1\n:60F:C250302EUR1119,00\n"
            ":61:2503030303DR10,00NTRFREF-9\n:86:166?00LASTSCHRIFT?20Miete Maerz?32Vermieter\n"
            ":62F:C250303EUR1109,00\n"
        )
        assert parse_mt940(content) == [
            {
                "valutaDate": "2025-03-02",
                "amountCent": 11900,
                "currency": "EUR",
                "partyName": "Kunde GmbH",
                "partyIban": "DE89370400440532013000",
                "purpose": "RE-2025-0001Danke",
                "transactionId": "NONREF",
                "accountIban": "11111111/111",
            },
            {
                "valutaDate": "2025-03-03",
                "amountCent": -1000,
                "currency": "EUR",
                "partyName": "Vermieter",
                "partyIban": "",
                "purpose": "Miete Maerz",
                "transactionId": "REF-9",
                "accountIban": "11111111/111",
            },
        ]

    def test_reversals_leave_or_enter_the_account_opposite_to_their_mark(self):
        content = (
            ":20:REV\n:25:12345678/0123456789\n:28C:1/1\n:60F:C250301EUR1000,00\n"
            ":61:2503020302RC25,00NTRFREF-1\n:86:166?00Rueckbuchung Gutschrift\n"
            ":61:2503030303RD10,00NTRFREF-2\n:86:166?00Rueckbuchung Lastschrift\n"
            ":61:2503030303D5,00NTRFREF-3\n:86:166?00Lastschrift\n"
            ":61:2503040304C7,00NTRFREF-4\n:86:166?00Gutschrift\n"
            ":62F:C250304EUR987,00\n"
        )
        bookings, (statement,) = read_mt940(content)

        assert [b["amountCent"] for b in bookings] == [-2500, 1000, -500, 700]
        assert statement["bookingsSumCent"] == -1300
        assert statement["closingCent"] - statement["openingCent"] == statement["bookingsSumCent"]

    def test_a_byte_order_mark_does_not_cost_the_first_statement(self):
        second = (
            ":20:NEXT\n:25:99999999/0000000001\n:28C:1/1\n:60F:C250302EUR20,00\n"
            ":61:2503030303DR5,00NTRFNONREF\n:86:166?00Miete\n:62F:C250303EUR15,00\n"
        )
        bookings, statements = read_mt940("\ufeff" + MT940_STATEMENT + second)

        assert [(b["accountIban"], b["amountCent"]) for b in bookings] == [
            ("12345678/0123456789", 11900),
            ("99999999/0000000001", -500),
        ]
        assert [s["statementRef"] for s in statements] == ["STARTUMSE", "NEXT"]

    def test_bookings_before_the_first_statement_header_are_not_dropped(self):
        headless = ":25:12345678/0123456789\n:28C:0/1\n:60F:C250301EUR10,00\n:61:2503020302CR5,00NTRFNONREF\n:86:166?00X\n:62F:C250302EUR15,00\n"
        bookings, statements = read_mt940(headless + MT940_STATEMENT)

        assert [b["amountCent"] for b in bookings] == [500, 11900]
        assert len(statements) == 2

    def test_a_zero_opening_balance_is_a_balance(self):
        _, (statement,) = read_mt940(MT940_STATEMENT.replace("C250301EUR1000,00", "C250301EUR0,00"))
        assert (statement["openingCent"], statement["closingCent"]) == (0, 111900)

    def test_a_statement_without_balances_yields_none_but_keeps_its_bookings(self):
        without = (
            ":20:X\n:25:12345678/0123456789\n:28C:0/1\n"
            ":61:2503020302CR119,00NTRFNONREF\n:86:166?00GUTSCHRIFT\n"
        )
        bookings, statements = read_mt940(without)
        assert len(bookings) == 1
        assert statements == []

    def test_text_before_the_first_statement_is_ignored(self):
        (booking,), (statement,) = read_mt940("{1:F01BANKDEFFAXXX}{2:O9400000}{4:\n" + MT940_STATEMENT)
        assert booking["amountCent"] == 11900
        assert statement["statementRef"] == "STARTUMSE"


class TestDetectFormat:
    def test_xml_prolog_is_camt(self):
        assert detect_format(CAMT_STATEMENT) == "camt"

    def test_swift_tag_is_mt940(self):
        assert detect_format(MT940_STATEMENT) == "mt940"
