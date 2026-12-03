/**
 * The Beschreibungsstandard für die Datenüberlassung (Z3 access of a Betriebsprüfung, § 147 Abs. 6 AO):
 * an `index.xml` that describes CSV files, which the audit software IDEA of the Finanzverwaltung reads.
 *
 * One column spec per table drives both the CSV and its description in `index.xml`, so the two cannot
 * drift apart. The element order follows the DTD (Version 1.5/1.6, element declarations only):
 * Table = URL, Name, Description, Validity, codepage, DecimalSymbol + DigitGroupingSymbol, Range,
 * VariableLength; and in VariableLength all VariablePrimaryKey elements come before the
 * VariableColumn elements, in the order the columns stand in the file.
 */
import { toIsoDate } from "$lib/utils/date";

/**
 * The DTD belongs to Audicon GmbH and is not redistributed (no license permits it). `index.xml` only
 * names it; it has to lie next to `index.xml` when the audit software asks for it.
 */
export const DTD_FILE_NAME = "gdpdu-01-09-2004.dtd";
export const INDEX_FILE_NAME = "index.xml";

/** Layout of every CSV file; the same constants are written to `index.xml`. */
const CSV_COLUMN_DELIMITER = ";";
const CSV_RECORD_DELIMITER = "\r\n";
const CSV_TEXT_ENCAPSULATOR = '"';
const DECIMAL_SYMBOL = ",";
const DIGIT_GROUPING_SYMBOL = ".";
const DATE_FORMAT = "DD.MM.YYYY";
/** The first CSV record holds the column names; the data starts with record 2. */
const FIRST_DATA_RECORD = 2;
/** The standard asks for at most 255 characters in a description. */
export const MAX_DESCRIPTION_LENGTH = 255;

/** Numbers are whole numbers in units of 10^-places (cents for money); dates are Unix seconds. */
export type ColumnType = { kind: "text" } | { kind: "date" } | { kind: "number"; places: number };

export type Cell = string | number | bigint | null;

export const TEXT: ColumnType = { kind: "text" };
export const DATE: ColumnType = { kind: "date" };
export const INTEGER: ColumnType = { kind: "number", places: 0 };
export const MONEY: ColumnType = { kind: "number", places: 2 };
export const decimal = (places: number): ColumnType => ({ kind: "number", places });

export type Column<Row> = {
  name: string;
  type: ColumnType;
  /** Part of the primary key; key columns come first in the file. */
  key?: true;
  description?: string;
  value: (row: Row) => Cell;
};

/** `columns` name columns of this table that refer to the key columns of the same names in `references`. */
export type ForeignKey = { columns: string[]; references: string };

export type TableSpec<Row> = {
  file: string;
  name: string;
  description: string;
  columns: Column<Row>[];
  foreignKeys?: ForeignKey[];
  /** The rows run up to the export, not to the end of the period (the change log). */
  validUntilExport?: true;
};

export type ColumnDescription = Pick<Column<never>, "name" | "type" | "description"> & { key: boolean };

export type TableDescription = {
  file: string;
  name: string;
  description: string;
  columns: ColumnDescription[];
  foreignKeys: ForeignKey[];
  validUntilExport?: true;
};

export type RenderedTable = { description: TableDescription; csv: string };

/** Control characters inside a value would break the record or field layout. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

/**
 * The standard defines no escape for the text encapsulator or the column delimiter, so neither appears
 * inside a value: a double quote becomes an apostrophe, a semicolon a comma, line breaks and tabs a
 * blank. (Quoting alone would keep a semicolon apart from the columns, but not every reader honors it.)
 */
function csvText(value: string): string {
  const safe = value
    .replace(CONTROL_CHARACTERS, " ")
    .replaceAll(CSV_TEXT_ENCAPSULATOR, "'")
    .replaceAll(CSV_COLUMN_DELIMITER, ",");
  return `${CSV_TEXT_ENCAPSULATOR}${safe}${CSV_TEXT_ENCAPSULATOR}`;
}

/** A whole number of 10^-places units as decimal text with a decimal comma, exact (no float). */
export function formatScaled(value: number | bigint, places: number): string {
  const units = BigInt(value);
  const digits = (units < 0n ? -units : units).toString().padStart(places + 1, "0");
  const whole = digits.slice(0, digits.length - places);
  const fraction = places > 0 ? `${DECIMAL_SYMBOL}${digits.slice(digits.length - places)}` : "";
  return `${units < 0n ? "-" : ""}${whole}${fraction}`;
}

/** Local date as DD.MM.YYYY, the way every other date of the app is read. */
export function formatCsvDate(unixSeconds: number): string {
  const [year, month, day] = toIsoDate(unixSeconds).split("-");
  return `${day}.${month}.${year}`;
}

function csvField(column: Column<never>, cell: Cell): string {
  const { type } = column;
  if (type.kind === "text") return csvText(cell === null ? "" : String(cell));
  if (cell === null) return "";
  if (type.kind === "date") {
    if (typeof cell !== "number") throw new Error(`Spalte ${column.name}: Datum erwartet.`);
    return formatCsvDate(cell);
  }
  if (typeof cell === "string") throw new Error(`Spalte ${column.name}: Zahl erwartet.`);
  return formatScaled(cell, type.places);
}

function assertColumnLayout(spec: TableSpec<never>): void {
  const names = spec.columns.map((column) => column.name);
  if (new Set(names).size !== names.length) throw new Error(`Tabelle ${spec.name}: Spaltennamen sind nicht eindeutig.`);
  const firstOther = spec.columns.findIndex((column) => !column.key);
  if (firstOther !== -1 && spec.columns.slice(firstOther).some((column) => column.key)) {
    throw new Error(`Tabelle ${spec.name}: Schlüsselspalten müssen vor den übrigen Spalten stehen.`);
  }
}

export function renderTable<Row>(spec: TableSpec<Row>, rows: readonly Row[]): RenderedTable {
  assertColumnLayout(spec as TableSpec<never>);
  const header = spec.columns.map((column) => column.name);
  const records = rows.map((row) =>
    spec.columns.map((column) => csvField(column as Column<never>, column.value(row))),
  );
  const csv = [header, ...records].map((fields) => fields.join(CSV_COLUMN_DELIMITER) + CSV_RECORD_DELIMITER).join("");
  return {
    csv,
    description: {
      file: spec.file,
      name: spec.name,
      description: spec.description,
      columns: spec.columns.map(({ name, type, key, description }) => ({ name, type, key: key === true, description })),
      foreignKeys: spec.foreignKeys ?? [],
      ...(spec.validUntilExport ? { validUntilExport: true as const } : {}),
    },
  };
}

// --- index.xml ---

export type DataSupplier = { name: string; location: string; comment: string };

export type IndexOptions = {
  /** Version of this delivery (not of the standard). */
  version: string;
  supplier: DataSupplier;
  mediaName: string;
  /** First and last day the data covers, Unix seconds. */
  from: number;
  to: number;
  /** When the delivery was made: the end of the validity of a table whose rows run up to the export. */
  exportedAt: number;
};

/** Characters the standard asks to keep out of names and descriptions are escaped like all text. */
function xmlText(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const characterReference = (character: string) => `&#${character.charCodeAt(0)};`;

function element(depth: number, tag: string, text?: string): string {
  const indent = "  ".repeat(depth);
  return text === undefined || text === "" ? `${indent}<${tag}/>` : `${indent}<${tag}>${xmlText(text)}</${tag}>`;
}

/** An element whose text is already XML, such as a character reference. */
function rawElement(depth: number, tag: string, xml: string): string {
  return `${"  ".repeat(depth)}<${tag}>${xml}</${tag}>`;
}

function block(depth: number, tag: string, children: string[]): string {
  const indent = "  ".repeat(depth);
  return [`${indent}<${tag}>`, ...children, `${indent}</${tag}>`].join("\n");
}

function typeElements(depth: number, type: ColumnType): string[] {
  switch (type.kind) {
    case "text":
      return [element(depth, "AlphaNumeric")];
    case "date":
      return [block(depth, "Date", [element(depth + 1, "Format", DATE_FORMAT)])];
    case "number":
      return [
        type.places === 0
          ? element(depth, "Numeric")
          : block(depth, "Numeric", [element(depth + 1, "Accuracy", String(type.places))]),
      ];
  }
}

function columnElement(depth: number, tag: "VariablePrimaryKey" | "VariableColumn", column: ColumnDescription): string {
  return block(depth, tag, [
    element(depth + 1, "Name", column.name),
    ...(column.description ? [element(depth + 1, "Description", column.description)] : []),
    ...typeElements(depth + 1, column.type),
  ]);
}

function foreignKeyElement(depth: number, foreignKey: ForeignKey): string {
  return block(depth, "ForeignKey", [
    ...foreignKey.columns.map((name) => element(depth + 1, "Name", name)),
    element(depth + 1, "References", foreignKey.references),
  ]);
}

function tableElement(depth: number, table: TableDescription, from: number, to: number): string {
  const layout = [
    rawElement(depth + 2, "ColumnDelimiter", characterReference(CSV_COLUMN_DELIMITER)),
    rawElement(depth + 2, "RecordDelimiter", [...CSV_RECORD_DELIMITER].map(characterReference).join("")),
    rawElement(depth + 2, "TextEncapsulator", characterReference(CSV_TEXT_ENCAPSULATOR)),
    ...table.columns.filter((c) => c.key).map((c) => columnElement(depth + 2, "VariablePrimaryKey", c)),
    ...table.columns.filter((c) => !c.key).map((c) => columnElement(depth + 2, "VariableColumn", c)),
    ...table.foreignKeys.map((key) => foreignKeyElement(depth + 2, key)),
  ];
  return block(depth, "Table", [
    element(depth + 1, "URL", table.file),
    element(depth + 1, "Name", table.name),
    element(depth + 1, "Description", table.description),
    block(depth + 1, "Validity", [
      block(depth + 2, "Range", [
        element(depth + 3, "From", formatCsvDate(from)),
        element(depth + 3, "To", formatCsvDate(to)),
      ]),
      element(depth + 2, "Format", DATE_FORMAT),
    ]),
    element(depth + 1, "UTF8"),
    element(depth + 1, "DecimalSymbol", DECIMAL_SYMBOL),
    element(depth + 1, "DigitGroupingSymbol", DIGIT_GROUPING_SYMBOL),
    block(depth + 1, "Range", [element(depth + 2, "From", String(FIRST_DATA_RECORD))]),
    block(depth + 1, "VariableLength", layout),
  ]);
}

export function buildIndexXml(tables: readonly TableDescription[], options: IndexOptions): string {
  const { supplier } = options;
  const dataSet = block(0, "DataSet", [
    element(1, "Version", options.version),
    block(1, "DataSupplier", [
      element(2, "Name", supplier.name),
      element(2, "Location", supplier.location),
      element(2, "Comment", supplier.comment),
    ]),
    block(1, "Media", [
      element(2, "Name", options.mediaName),
      ...tables.map((table) => tableElement(2, table, options.from, table.validUntilExport ? options.exportedAt : options.to)),
    ]),
  ]);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<!DOCTYPE DataSet SYSTEM "${DTD_FILE_NAME}">`,
    dataSet,
    "",
  ].join("\n");
}
