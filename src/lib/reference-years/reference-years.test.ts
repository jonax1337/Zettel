/**
 * The 1.0 acceptance criterion (docs/roadmap-1.0.md): two test clients close the year 2025 in Zettel,
 * and every filing equals the hand-calculated reference in docs/reference-years.md. Each Mandant is
 * entered through the db layer (`reference-year.ts`), then the reports are loaded the way their screens
 * load them and compared Kennzahl by Kennzahl with `expected` of the JSON. Where Zettel differs, the
 * difference is named below: an assumption of the reference whose other reading Zettel computes, a
 * known gap, or a field the forms compute themselves.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { loadGesamtumsatzCent } from "$lib/dashboard/kleinunternehmer-turnover";
import { loadSettings } from "$lib/db/queries";
import { FIXED_ASSET_KZ } from "$lib/reports/euer-form";
import { buildEuerReport } from "$lib/reports/euer-load";
import { loadUstvaPeriods, remainingPayableCent } from "$lib/reports/ustva";
import { loadVatAnnualReturn } from "$lib/reports/vat-annual";
import { vatPeriodKind, vatPeriodsOfYear } from "$lib/reports/vat-period";
import { buildZmReport, goodsByMonthOf, loadIntraEuInvoicesForYears, zmPeriodsOfYear } from "$lib/reports/zm";
import { CURRENT_YEAR_LIMIT_CENT, limitState, PRIOR_YEAR_LIMIT_CENT } from "$lib/tax/kleinunternehmer-limits";
import { toUnix } from "$lib/utils/date";
import { KNOWN_GAPS, seedReferenceYear, type Mandant, type ReferenceYear, type StoredTotals } from "./reference-year";

const REFERENCES = import.meta.glob<ReferenceYear>("./mandant-*.json", { eager: true, import: "default" });

function referenceOf(mandant: Mandant): ReferenceYear {
  const reference = Object.values(REFERENCES).find((r) => r.mandant === mandant);
  if (!reference) throw new Error(`Referenz für Mandant ${mandant} fehlt.`);
  return reference;
}

/** Field values keyed like the paths of the JSON, e.g. "euer.112" or "ustva.Q1.81". */
type Values = Record<string, number | boolean | string>;

/**
 * Annahmen of the reference whose other reading Zettel implements; the test expects that reading's value
 * from `alternatives` (null: the field stays empty). `matching` picks the alternative by its text.
 */
const ADOPTED_ALTERNATIVES: { mandant: Mandant; path: string; matching: string; reason: string }[] = [
  {
    mandant: "A",
    path: "euer.123",
    matching: "Aufwandseinlage",
    reason:
      "Annahme A4: Zettel zählt jede Pauschale, deren Kosten privat getragen wurden, als Einlage in Kz 123 (flat-rates/effects.ts), also auch Tages- und Verpflegungspauschalen.",
  },
  {
    mandant: "B",
    path: "ustva.Q2.48",
    matching: "Kz 48",
    reason: "Annahme B1: Die Voranmeldung eines Kleinunternehmers nennt in Zettel nur die Steuer, die er schuldet; Kz 48 hat sie nicht.",
  },
];

/**
 * Fields of the reference the test does not compare, with the reason. They are not gaps: the form
 * computes them from compared Kennzahlen, or they are facts outside the year's events.
 */
const NOT_COMPARED: { mandant: Mandant; field: string; reason: string }[] = [
  ...(["A", "B"] as const).flatMap((mandant) => [
    {
      mandant,
      field: "ustva.*.81_steuer",
      reason: "ELSTER rechnet die Steuer zu Kz 81 aus der Bemessungsgrundlage; Zettel zeigt die Summe der Umsatzsteuer (Zeile 37), die verglichen wird.",
    },
    { mandant, field: "ustva.*.86_steuer", reason: "Wie die Steuer zu Kz 81." },
    {
      mandant,
      field: "vatReturn.zeile116",
      reason: "Summenzeile des Vordrucks; Zettel zeigt Zeile 111 und Kz 816, die ohne Berichtigungen denselben Betrag haben.",
    },
  ]),
  {
    mandant: "B",
    field: "ustva.Q2.zeile37",
    reason: "Für einen Kleinunternehmer zeigt Zettel nur die Zahllast (Zeile 45, Kz 83), keine Summe der Umsatzsteuer.",
  },
  {
    mandant: "B",
    field: "kleinunternehmer.gesamtumsatz2024Cent",
    reason: "Der Vorjahresumsatz ist Sachverhalt; die Referenz enthält keine Belege von 2024.",
  },
];

/**
 * Fields where the reference contradicts its own source; reported instead of adopted. The test pins both
 * sides as they are, so a change in Zettel or in the reference makes it fail.
 */
const REFERENCE_DOUBTS: { mandant: Mandant; field: string; reason: string }[] = (["A", "B"] as const).map((mandant) => ({
  mandant,
  field: "aveur.48.410",
  reason:
    "Die Referenz trägt die Anschaffungskosten des 2025 gekauften Notebooks in Zeile 48 (Kz 410) ein. Die Anleitung zur Anlage EÜR 2025 verlangt dort die Kosten der „zu Beginn des Gewinnermittlungszeitraums vorhandenen Wirtschaftsgüter“; ein im Jahr angeschafftes gehört nur in „Summe Zugänge“ (Kz 412). Zettel lässt Kz 410 leer.",
}));

/** Bemessungsgrundlagen in whole euros (docs/reference-years.md, „Einheiten“); Zettel keeps the cents of whole euros. */
const WHOLE_EURO_KZ = new Set(["81", "86", "21", "46", "48", "177", "275", "721", "846", "236"]);
const CENTS_PER_EURO = 100;
const QUARTERS = ["Q1", "Q2", "Q3", "Q4"];
/** Kz 133 of the USt 2 A: 1 = vereinbarte, 2 = vereinnahmte Entgelte. */
const BESTEUERUNGSART: Record<string, number> = { "vereinbarten Entgelten": 1, "vereinnahmten Entgelten": 2 };
/** Zettel shows the choice fields as "3 = Selbständige Arbeit"; the reference has the key. */
const choiceKey = (text: string) => Number(text.split(" = ")[0]);

// --- Reference ---

function referenceValues(reference: ReferenceYear): Values {
  const { expected } = reference;
  const values: Values = {};
  const put = (prefix: string, record: Record<string, number | boolean>) => {
    for (const [key, value] of Object.entries(record)) values[`${prefix}.${key}`] = value;
  };
  put("euerGeneral", expected.euerGeneral);
  put("euer", expected.euer);
  for (const row of expected.aveur) values[`aveur.${row.zeile}.${row.kz}`] = row.cents;
  for (const [quarter, fields] of Object.entries(expected.ustva)) put(`ustva.${quarter}`, fields);
  put("vatReturn", expected.vatReturn);
  for (const [quarter, lines] of Object.entries(expected.zm)) {
    for (const line of lines) values[`zm.${quarter}.${line.country}${line.vatId}.${line.kind}`] = line.amountEuro;
  }
  if (expected.kleinunternehmer) put("kleinunternehmer", expected.kleinunternehmer);
  return values;
}

/** "ustva.*.81" stands for the field in every quarter. */
function fieldsOf(path: string): string[] {
  return path.includes("*") ? QUARTERS.map((quarter) => path.replace("*", quarter)) : [path];
}

/** The reference as Zettel has to show it: adopted alternatives, known gaps and uncompared fields applied. */
function expectedValues(reference: ReferenceYear): Values {
  const values = referenceValues(reference);
  const { mandant } = reference;
  for (const adopted of ADOPTED_ALTERNATIVES.filter((a) => a.mandant === mandant)) {
    const alternative = reference.alternatives.find((a) => a.path === adopted.path && a.assumption.includes(adopted.matching));
    if (!alternative) throw new Error(`Keine Gegenposition zu ${adopted.path} mit „${adopted.matching}“.`);
    if (alternative.value === null) delete values[adopted.path];
    else values[adopted.path] = alternative.value;
  }
  for (const gap of KNOWN_GAPS.filter((g) => g.mandant === mandant)) {
    if ("field" in gap) {
      delete values[gap.field];
      continue;
    }
    const event = reference.events.find((e) => e.id === gap.eventId);
    if (!event || !("amountCent" in event)) throw new Error(`Lücke ${gap.eventId}: kein Ereignis mit Betrag.`);
    for (const field of gap.lowers) {
      const lowered = Number(values[field]) - event.amountCent;
      if (lowered === 0) delete values[field];
      else values[field] = lowered;
    }
  }
  for (const skipped of [...NOT_COMPARED, ...REFERENCE_DOUBTS].filter((s) => s.mandant === mandant)) {
    for (const field of fieldsOf(skipped.field)) delete values[field];
  }
  return values;
}

// --- Zettel ---

async function euerValues(year: number): Promise<{ values: Values; warnings: string[] }> {
  const report = await buildEuerReport(year);
  const values: Values = {};
  for (const row of report.general) values[`euerGeneral.${row.kz}`] = choiceKey(row.text!);
  for (const line of [...report.lines, ...report.profit]) {
    if (line.kz !== "" && line.amountCent !== null) values[`euer.${line.kz}`] = line.amountCent;
  }
  for (const row of report.aveur.flatMap((section) => section.rows)) {
    if (row.amountCent !== null) values[`aveur.${row.line}.${row.kz}`] = row.amountCent;
  }
  return { values, warnings: report.warnings };
}

/** Quarters in which a Voranmeldung is due: every one under Regelbesteuerung, and a Kleinunternehmer's with tax owed. */
async function ustvaValues(year: number): Promise<Values> {
  const { vatFilingPeriod } = await loadSettings();
  const values: Values = {};
  for (const { report, summary } of await loadUstvaPeriods(vatPeriodsOfYear(year, vatPeriodKind(vatFilingPeriod)))) {
    if (summary.kind === "kleinunternehmer") continue;
    const prefix = `ustva.Q${report.period.index}`;
    for (const row of report.rows) values[`${prefix}.${row.kz}`] = row.wholeEuros ? row.amount / CENTS_PER_EURO : row.amount;
    if (summary.kind === "computed") values[`${prefix}.zeile37`] = summary.outputVatCent;
    values[`${prefix}.zeile45`] = summary.payableCent;
    values[`${prefix}.83`] = remainingPayableCent(report, summary);
  }
  return values;
}

async function vatReturnValues(year: number): Promise<Values> {
  const ret = await loadVatAnnualReturn(year);
  const values: Values = {};
  if (ret.kind !== "return") return values;
  for (const line of ret.sections.flatMap((section) => section.lines)) {
    if (line.kz === null) {
      if (line.amountCent !== null) values[`vatReturn.zeile${line.line}`] = line.amountCent;
    } else if (line.text !== undefined) {
      values[`vatReturn.${line.kz}`] = BESTEUERUNGSART[line.text] ?? line.text;
    } else if (line.baseCent !== null) {
      values[`vatReturn.${line.kz}`] = line.baseCent / CENTS_PER_EURO;
      if (line.amountCent !== null) values[`vatReturn.${line.taxKz ?? `${line.kz}_steuer`}`] = line.amountCent;
    } else if (line.amountCent !== null) {
      values[`vatReturn.${line.kz}`] = line.amountCent;
    }
  }
  return values;
}

const MONTHS_PER_QUARTER = 3;

async function zmValues(year: number): Promise<{ values: Values; problems: string[] }> {
  const invoices = await loadIntraEuInvoicesForYears(year, year + 1);
  const values: Values = {};
  const problems: string[] = [];
  for (const period of zmPeriodsOfYear(year, goodsByMonthOf(invoices))) {
    const report = buildZmReport(period, invoices);
    const quarter = `Q${period.lastMonth / MONTHS_PER_QUARTER}`;
    for (const line of report.lines) {
      values[`zm.${quarter}.${line.countryCode}${line.vatNumber}.${line.kind}`] = line.amountCent / CENTS_PER_EURO;
    }
    problems.push(...[...report.problems, ...report.periodHints].map((p) => `${p.invoiceNumber}: ${p.message}`));
  }
  return { values, problems };
}

/** The Gesamtumsatz the overview watches, and what the limits of § 19 Abs. 1 UStG make of it. */
async function kleinunternehmerValues(year: number): Promise<Values> {
  const turnoverCent = await loadGesamtumsatzCent(year);
  return {
    [`kleinunternehmer.gesamtumsatz${year}Cent`]: turnoverCent,
    [`kleinunternehmer.staysKleinunternehmer${year}`]: limitState(turnoverCent, CURRENT_YEAR_LIMIT_CENT) !== "exceeded",
    [`kleinunternehmer.eligible${year + 1}`]: limitState(turnoverCent, PRIOR_YEAR_LIMIT_CENT) !== "exceeded",
  };
}

/**
 * Zettel's values in the shape of the reference. A field the reference leaves out must be empty: Zettel
 * shows it as 0 or not at all. Sum lines without a Kennzahl are compared where the reference names them.
 */
function comparable(actual: Values, expected: Values): Values {
  return Object.fromEntries(
    Object.entries(actual).filter(([key, value]) => key in expected || (value !== 0 && !/\.zeile\d+$/.test(key))),
  );
}

function pick(values: Values, form: string): Values {
  const entries = Object.entries(values).filter(([key]) => key.startsWith(`${form}.`));
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
}

/** Cost of the year's purchases that go into the AVEÜR: the fixed assets, not the GWG. */
function costOfAssetsAcquiredIn(reference: ReferenceYear): number {
  let sum = 0;
  for (const event of reference.events) {
    if (event.kind !== "expense" || !event.asset?.acquiredOn.startsWith(String(reference.year))) continue;
    if (event.items.some((item) => item.euerKz === FIXED_ASSET_KZ)) sum += event.asset.costCent;
  }
  return sum;
}

/** Each Beleg's net, VAT and gross, a Skonto's and a Pauschale's amount, as the events give them. */
function eventTotals(reference: ReferenceYear): StoredTotals {
  const totals: StoredTotals = {};
  for (const event of reference.events) {
    if (event.kind === "invoice" || event.kind === "credit_note" || event.kind === "expense") {
      totals[`${event.id}.net`] = event.netCent;
      totals[`${event.id}.vat`] = event.vatCent;
      totals[`${event.id}.gross`] = event.grossCent;
      if (event.kind === "expense" && event.discount) totals[`${event.id}.discount`] = event.discount.amountCent;
    }
    if (event.kind === "flat_rate") totals[`${event.id}.amount`] = event.amountCent;
  }
  return totals;
}

/** The year is closed in the following summer, after every payment of the reference. */
const CLOSING_DAY = toUnix(new Date(2026, 5, 30));
const FORMS = ["euerGeneral", "euer", "aveur", "ustva", "vatReturn", "zm", "kleinunternehmer"];

describe.each(["A", "B"] as const)("Mandant %s, Referenzjahr 2025", (mandant) => {
  const reference = referenceOf(mandant);
  let stored: StoredTotals = {};
  let actual: Values = {};
  let warnings: string[] = [];
  let zmProblems: string[] = [];

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(CLOSING_DAY * 1000);
    sqlite.current = migratedDatabase();
    stored = await seedReferenceYear(reference);
    const { year } = reference;
    const [euer, ustva, vatReturn, zm, kleinunternehmer] = await Promise.all([
      euerValues(year),
      ustvaValues(year),
      vatReturnValues(year),
      zmValues(year),
      reference.expected.kleinunternehmer ? kleinunternehmerValues(year) : {},
    ]);
    actual = { ...euer.values, ...ustva, ...vatReturn, ...zm.values, ...kleinunternehmer };
    warnings = euer.warnings;
    zmProblems = zm.problems;
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("stores every Beleg, Skonto and Pauschale with the amounts of the reference", () => {
    expect(stored).toEqual(eventTotals(reference));
  });

  it.each(FORMS)("fills %s as the reference does", (form) => {
    const expected = expectedValues(reference);
    expect(pick(comparable(actual, expected), form)).toEqual(pick(expected, form));
  });

  it("shows none of the fields it is not compared on", () => {
    for (const skipped of NOT_COMPARED.filter((s) => s.mandant === mandant)) {
      for (const field of fieldsOf(skipped.field)) expect(actual).not.toHaveProperty([field]);
    }
  });

  it("leaves Kz 410 of the AVEÜR empty where the reference fills in this year's purchase", () => {
    for (const doubt of REFERENCE_DOUBTS.filter((d) => d.mandant === mandant)) {
      expect(actual).not.toHaveProperty([doubt.field]);
      expect(referenceValues(reference)[doubt.field]).toBe(costOfAssetsAcquiredIn(reference));
    }
  });

  it("raises no warning in the Anlage EÜR and no problem in the ZM", () => {
    expect(warnings).toEqual([]);
    expect(zmProblems).toEqual([]);
  });
});
