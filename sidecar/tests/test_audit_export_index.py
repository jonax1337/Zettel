"""index.xml of the Datenüberlassung (Z3 access) against the Beschreibungsstandard.

The fixture is written by the TypeScript generator (src/lib/reports/audit-export.test.ts compares it
byte for byte), so this checks what the Finanzverwaltung's software will read.

The DTD (gdpdu-01-09-2004.dtd) belongs to Audicon GmbH and is not redistributed, so it is not in the
repository. The structural tests below always run; the validation against the real DTD runs when the
file is given in ZETTEL_GDPDU_DTD or placed at sidecar/tests/fixtures/gdpdu-01-09-2004.dtd (git-ignored).
"""

import os
from pathlib import Path

import pytest
from lxml import etree

FIXTURES = Path(__file__).parent / "fixtures"
INDEX_PATH = FIXTURES / "audit-export-index.xml"
DTD_NAME = "gdpdu-01-09-2004.dtd"
MAX_DESCRIPTION_LENGTH = 255
TABLE_CHILD_ORDER = [
    "URL",
    "Name",
    "Description",
    "Validity",
    "UTF8",
    "DecimalSymbol",
    "DigitGroupingSymbol",
    "Range",
    "VariableLength",
]


@pytest.fixture(scope="module")
def index() -> etree._ElementTree:
    # No DTD and no network: this only needs the document, not its validation.
    parser = etree.XMLParser(load_dtd=False, no_network=True)
    return etree.parse(str(INDEX_PATH), parser)


@pytest.fixture(scope="module")
def tables(index: etree._ElementTree) -> list[etree._Element]:
    return index.findall("./Media/Table")


def names_of(parent: etree._Element, tag: str) -> list[str]:
    return [element.findtext("Name") for element in parent.find("VariableLength").findall(tag)]


def test_fixture_is_utf8_with_lf_and_declares_it():
    raw = INDEX_PATH.read_bytes()

    assert raw.startswith(b'<?xml version="1.0" encoding="UTF-8"?>\n')
    assert b"\r" not in raw
    assert not raw.startswith(b"\xef\xbb\xbf")


def test_doctype_names_the_dtd_next_to_the_file(index: etree._ElementTree):
    assert index.docinfo.root_name == "DataSet"
    assert index.docinfo.system_url == DTD_NAME


def test_dataset_children_are_in_dtd_order(index: etree._ElementTree):
    root = index.getroot()

    assert [child.tag for child in root] == ["Version", "DataSupplier", "Media"]
    assert [child.tag for child in root.find("DataSupplier")] == ["Name", "Location", "Comment"]


def test_every_table_is_described_once(tables: list[etree._Element]):
    urls = [table.findtext("URL") for table in tables]
    names = [table.findtext("Name") for table in tables]

    assert len(tables) == 14
    assert len(set(urls)) == len(urls)
    assert len(set(names)) == len(names)
    assert all(url.endswith(".csv") for url in urls)


def test_table_children_follow_the_dtd_order(tables: list[etree._Element]):
    for table in tables:
        assert [child.tag for child in table] == TABLE_CHILD_ORDER, table.findtext("Name")


def test_descriptions_stay_within_255_characters(index: etree._ElementTree):
    for description in index.iter("Description"):
        assert len(description.text) <= MAX_DESCRIPTION_LENGTH, description.text


def test_csv_layout_is_declared_as_written(tables: list[etree._Element]):
    for table in tables:
        layout = table.find("VariableLength")
        assert layout.findtext("ColumnDelimiter") == ";"
        assert layout.findtext("RecordDelimiter") == "\r\n"
        assert layout.findtext("TextEncapsulator") == '"'
        assert table.findtext("DecimalSymbol") == ","
        assert table.findtext("DigitGroupingSymbol") == "."
        assert table.find("Range").findtext("From") == "2"


def test_key_columns_come_before_the_other_columns(tables: list[etree._Element]):
    for table in tables:
        tags = [child.tag for child in table.find("VariableLength") if child.tag.startswith("Variable")]
        keys = tags.count("VariablePrimaryKey")

        assert keys >= 1, table.findtext("Name")
        assert tags[:keys] == ["VariablePrimaryKey"] * keys, table.findtext("Name")


def test_column_names_are_unique_within_a_table(tables: list[etree._Element]):
    for table in tables:
        columns = names_of(table, "VariablePrimaryKey") + names_of(table, "VariableColumn")

        assert len(set(columns)) == len(columns), table.findtext("Name")


def test_every_column_has_exactly_one_type(tables: list[etree._Element]):
    types = {"AlphaNumeric", "Numeric", "Date"}
    for table in tables:
        for column in table.find("VariableLength"):
            if not column.tag.startswith("Variable"):
                continue
            declared = [child.tag for child in column if child.tag in types]
            assert len(declared) == 1, (table.findtext("Name"), column.findtext("Name"))


def test_money_has_two_decimals_and_dates_one_format(tables: list[etree._Element]):
    seen = set()
    for table in tables:
        for column in table.find("VariableLength"):
            numeric = column.find("Numeric")
            if numeric is not None and numeric.find("Accuracy") is not None:
                seen.add(numeric.findtext("Accuracy"))
            date = column.find("Date")
            if date is not None:
                assert date.findtext("Format") == "DD.MM.YYYY"

    assert {"2", "4", "8"} <= seen


def test_foreign_keys_point_at_key_columns_of_a_described_table(tables: list[etree._Element]):
    by_name = {table.findtext("Name"): table for table in tables}
    checked = 0
    for table in tables:
        own = names_of(table, "VariablePrimaryKey") + names_of(table, "VariableColumn")
        for foreign_key in table.find("VariableLength").findall("ForeignKey"):
            referenced = by_name[foreign_key.findtext("References")]
            target_keys = names_of(referenced, "VariablePrimaryKey")
            for name in foreign_key.findall("Name"):
                assert name.text in own, (table.findtext("Name"), name.text)
                assert name.text in target_keys, (table.findtext("Name"), name.text)
            checked += 1

    assert checked >= 8


def test_validity_covers_the_year(tables: list[etree._Element]):
    for table in tables:
        validity = table.find("Validity")
        # The change log runs up to the export, which the fixture made on 2 January 2026.
        last_day = "02.01.2026" if table.findtext("URL") == "Aenderungsprotokoll.csv" else "31.12.2025"
        assert validity.find("Range").findtext("From") == "01.01.2025"
        assert validity.find("Range").findtext("To") == last_day
        assert validity.findtext("Format") == "DD.MM.YYYY"


def _dtd_path() -> Path | None:
    configured = os.environ.get("ZETTEL_GDPDU_DTD")
    for candidate in (Path(configured) if configured else None, FIXTURES / DTD_NAME):
        if candidate is not None and candidate.is_file():
            return candidate
    return None


def test_validates_against_the_beschreibungsstandard_dtd():
    path = _dtd_path()
    if path is None:
        pytest.skip(
            f"{DTD_NAME} is Audicon's and not part of the repository; "
            "set ZETTEL_GDPDU_DTD or put it in sidecar/tests/fixtures/ (git-ignored) to validate"
        )
    dtd = etree.DTD(str(path))
    document = etree.parse(str(INDEX_PATH), etree.XMLParser(load_dtd=False, no_network=True))

    assert dtd.validate(document), dtd.error_log.filter_from_errors()
