import { describe, expect, it } from "vitest";
import {
  DATE,
  INTEGER,
  MONEY,
  TEXT,
  buildIndexXml,
  decimal,
  formatCsvDate,
  formatScaled,
  renderTable,
  type TableSpec,
} from "./standard";

type Row = { id: number; name: string | null; amount: number | null; day: number | null };

const SPEC: TableSpec<Row> = {
  file: "Probe.csv",
  name: "Probe",
  description: "Eine Tabelle zum Probieren.",
  columns: [
    { name: "Probe-ID", type: INTEGER, key: true, value: (r) => r.id },
    { name: "Name", type: TEXT, description: "Der Name.", value: (r) => r.name },
    { name: "Betrag", type: MONEY, value: (r) => r.amount },
    { name: "Datum", type: DATE, value: (r) => r.day },
  ],
};

const local = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day, 12).getTime() / 1000);

describe("formatScaled", () => {
  it.each([
    [0, 2, "0,00"],
    [5, 2, "0,05"],
    [-5, 2, "-0,05"],
    [123_456, 2, "1234,56"],
    [-100_000_000_000_001, 2, "-1000000000000,01"],
    [7, 0, "7"],
    [25_000, 4, "2,5000"],
    [108_500_000, 8, "1,08500000"],
  ])("writes %i with %i places as %s", (value, places, expected) => {
    expect(formatScaled(value, places)).toBe(expected);
  });

  it("is exact beyond what a float can hold", () => {
    expect(formatScaled(9_007_199_254_740_993n, 2)).toBe("90071992547409,93");
  });

  it("refuses a number that is not whole", () => {
    expect(() => formatScaled(1.5, 2)).toThrow();
  });
});

describe("formatCsvDate", () => {
  it("writes the local day as DD.MM.YYYY with leading zeros", () => {
    expect(formatCsvDate(local(2025, 3, 4))).toBe("04.03.2025");
    expect(formatCsvDate(local(2025, 12, 31))).toBe("31.12.2025");
  });
});

describe("renderTable", () => {
  it("writes the column names, then one record per row with CRLF and no BOM", () => {
    const { csv } = renderTable(SPEC, [{ id: 1, name: "Anna", amount: 1_999, day: local(2025, 1, 2) }]);

    expect(csv).toBe('Probe-ID;Name;Betrag;Datum\r\n1;"Anna";19,99;02.01.2025\r\n');
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
  });

  it("quotes text always and leaves empty numbers and dates empty", () => {
    const { csv } = renderTable(SPEC, [{ id: 2, name: null, amount: null, day: null }]);

    expect(csv.split("\r\n")[1]).toBe('2;"";;');
  });

  it("keeps the encapsulator, the delimiter and the record layout out of values", () => {
    const { csv } = renderTable(SPEC, [{ id: 3, name: 'Sagt "Hallo";\r\n\tnoch\u0000mal', amount: 0, day: null }]);

    expect(csv.split("\r\n")).toEqual(["Probe-ID;Name;Betrag;Datum", `3;"Sagt 'Hallo', noch mal";0,00;`, ""]);
  });

  it("refuses a key column after a plain column, as the DTD wants all keys first", () => {
    const misplaced: TableSpec<Row> = {
      ...SPEC,
      columns: [SPEC.columns[1], SPEC.columns[0]],
    };

    expect(() => renderTable(misplaced, [])).toThrow(/Schlüsselspalten/);
  });

  it("refuses two columns of one name", () => {
    const twice: TableSpec<Row> = { ...SPEC, columns: [SPEC.columns[0], SPEC.columns[0]] };

    expect(() => renderTable(twice, [])).toThrow(/eindeutig/);
  });

  it("names the column whose value does not fit its type", () => {
    const wrong: TableSpec<Row> = { ...SPEC, columns: [{ ...SPEC.columns[0], value: () => "x" }] };

    expect(() => renderTable(wrong, [{ id: 1, name: null, amount: null, day: null }])).toThrow(/Probe-ID/);
  });
});

describe("buildIndexXml", () => {
  const options = {
    version: "1.0",
    supplier: { name: "Muster & Söhne", location: "Berlin", comment: "Test" },
    mediaName: "Medium",
    from: local(2025, 1, 1),
    to: local(2025, 12, 31),
    exportedAt: local(2026, 1, 2),
  };
  const described = renderTable(
    {
      ...SPEC,
      columns: [...SPEC.columns, { name: "Preis", type: decimal(3), value: () => 0 }],
      foreignKeys: [{ columns: ["Probe-ID"], references: "Andere" }],
    },
    [],
  ).description;

  const xml = buildIndexXml([described], options);

  it("starts with the declaration and the DOCTYPE that names the DTD", () => {
    expect(xml.split("\n").slice(0, 3)).toEqual([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE DataSet SYSTEM "gdpdu-01-09-2004.dtd">',
      "<DataSet>",
    ]);
  });

  it("escapes text and writes the layout as character references", () => {
    expect(xml).toContain("<Name>Muster &amp; Söhne</Name>");
    expect(xml).toContain("<ColumnDelimiter>&#59;</ColumnDelimiter>");
    expect(xml).toContain("<RecordDelimiter>&#13;&#10;</RecordDelimiter>");
    expect(xml).toContain("<TextEncapsulator>&#34;</TextEncapsulator>");
  });

  it("orders the table children as the DTD declares them", () => {
    const table = xml.slice(xml.indexOf("<Table>"), xml.indexOf("</Table>"));
    const order = ["<URL>", "<Name>", "<Description>", "<Validity>", "<UTF8/>", "<DecimalSymbol>", "<DigitGroupingSymbol>"];
    const positions = [
      ...order.map((tag) => table.indexOf(tag)),
      // The record range comes after the validity, which has a range of dates of its own.
      table.indexOf("<Range>", table.indexOf("</Validity>")),
      table.indexOf("<VariableLength>"),
    ];

    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("starts the data at record 2, after the header", () => {
    expect(xml).toContain("<Range>\n        <From>2</From>\n      </Range>");
  });

  it("writes the key columns before the other columns, then the foreign keys", () => {
    const layout = xml.slice(xml.indexOf("<VariableLength>"));

    expect(layout.indexOf("<VariablePrimaryKey>")).toBeLessThan(layout.indexOf("<VariableColumn>"));
    expect(layout.indexOf("<VariableColumn>")).toBeLessThan(layout.indexOf("<ForeignKey>"));
    expect(layout).toContain("<References>Andere</References>");
  });

  it("states the numeric accuracy and the date format of the columns", () => {
    expect(xml).toContain("<Numeric>\n            <Accuracy>2</Accuracy>\n          </Numeric>");
    expect(xml).toContain("<Numeric>\n            <Accuracy>3</Accuracy>\n          </Numeric>");
    expect(xml).toContain("<Date>\n            <Format>DD.MM.YYYY</Format>\n          </Date>");
  });

  it("gives the validity of the table as dates in the declared format", () => {
    expect(xml).toContain("<From>01.01.2025</From>");
    expect(xml).toContain("<To>31.12.2025</To>");
  });

  it("ends the validity of a table whose rows run up to the export on the day of the export", () => {
    const untilExport = buildIndexXml([{ ...described, validUntilExport: true }], options);

    expect(untilExport).toContain("<To>02.01.2026</To>");
    expect(untilExport).not.toContain("<To>31.12.2025</To>");
  });
});
