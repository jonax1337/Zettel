/**
 * Writes Voranmeldungen as ERiC submissions for the ERiC acceptance test in Rust
 * (`cargo test --manifest-path src-tauri/Cargo.toml eric_accepts -- --ignored`, see docs/elster-eric.md).
 * Runs only with ZETTEL_ERIC_CASES set to the folder the Rust test reads.
 */
// @ts-expect-error The project has no @types/node; this generator only runs under Vitest on Node.
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Settings } from "$lib/db/schema";
import type { UstvaReport, UstvaRow, UstvaSummary } from "$lib/reports/ustva";
import type { VatPeriod } from "$lib/reports/vat-period";
import { ustvaSubmission, type EricSubmission } from "./eric";

const ENV = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const CASES_DIR = ENV.ZETTEL_ERIC_CASES;
/** ERiC rejects test cases with the example ID; the Rust test puts the real one into the envelope only. */
const KZ09_ID = ENV.ERIC_HERSTELLER_ID ?? "00000";

const SETTINGS = {
  companyName: "Müller IT-Services",
  ownerName: "Jana Müller",
  street: "Testgasse 13",
  postalCode: "10115",
  city: "Berlin",
  phone: "030 1234567",
  email: "jana@example.de",
  taxNumber: "97/815/08154",
  taxOfficeState: "BE",
} as Settings;

function row(kz: string, amount: number, wholeEuros = true): UstvaRow {
  return { kz, label: "", amount, wholeEuros, computedFrom: "" };
}

type Case = { name: string; period: VatPeriod; rows: UstvaRow[]; payableCent: number; isCorrection?: boolean; kleinunternehmer?: true };

const CASES: Case[] = [
  { name: "2024-month", period: { year: 2024, kind: "month", index: 3 }, rows: [row("81", 1_000_000), row("86", 200_000), row("66", 50_000, false)], payableCent: 154_000 },
  {
    name: "2025-quarter-correction-13b",
    period: { year: 2025, kind: "quarter", index: 2 },
    rows: [row("81", 500_000), row("46", 100_000), row("47", 19_000, false), row("84", 20_000), row("85", 3_800, false), row("67", 22_800, false)],
    payableCent: 95_000,
    isCorrection: true,
  },
  {
    name: "2026-december-acquisition-special-prepayment",
    period: { year: 2026, kind: "month", index: 12 },
    rows: [row("81", 1_000_000), row("89", 50_000), row("93", 10_000), row("61", 10_200, false), row("39", 34_500, false)],
    payableCent: 155_500,
  },
  {
    name: "2026-refund-eu-and-exports",
    period: { year: 2026, kind: "quarter", index: 1 },
    rows: [row("41", 300_000), row("43", 120_000), row("21", 80_000), row("66", 45_678, false)],
    payableCent: -45_678,
  },
  {
    name: "2025-kleinunternehmer-13b-with-kz48",
    period: { year: 2025, kind: "quarter", index: 2 },
    rows: [row("46", 24_000), row("47", 4_560, false), row("48", 64_000)],
    payableCent: 4_560,
    kleinunternehmer: true,
  },
  {
    name: "2026-kleinunternehmer-acquisition",
    period: { year: 2026, kind: "month", index: 5 },
    rows: [row("89", 30_000), row("93", 10_000), row("48", 120_000)],
    payableCent: 6_400,
    kleinunternehmer: true,
  },
  {
    name: "2026-kleinunternehmer-discount-only",
    period: { year: 2026, kind: "quarter", index: 1 },
    rows: [row("66", -3_800, false)],
    payableCent: 3_800,
    kleinunternehmer: true,
  },
  {
    name: "2025-switch-period",
    period: { year: 2025, kind: "quarter", index: 3 },
    rows: [row("81", 400_000), row("48", 150_000), row("66", 2_000, false)],
    payableCent: 74_000,
  },
];

function submissionOf(c: Case): EricSubmission {
  const report: UstvaReport = { period: c.period, dateFrom: 0, dateTo: 0, vatAccounting: "accrual", rows: c.rows };
  const summary: UstvaSummary = c.kleinunternehmer
    ? { kind: "kleinunternehmerOwing", payableCent: c.payableCent }
    : { kind: "computed", outputVatCent: 0, inputVatCent: 0, payableCent: c.payableCent };
  return ustvaSubmission({ report, summary, settings: SETTINGS, isCorrection: c.isCorrection ?? false, createdOn: new Date(2026, 11, 3) }, KZ09_ID);
}

describe.skipIf(!CASES_DIR)("ERiC acceptance cases", () => {
  it("writes each Voranmeldung, and a broken one as negative control", () => {
    const dir = CASES_DIR as string;
    mkdirSync(dir, { recursive: true });
    for (const c of CASES) {
      writeFileSync(`${dir}/${c.name}.json`, JSON.stringify({ expectValid: true, submission: submissionOf(c) }));
    }
    const valid = submissionOf(CASES[1]);
    const broken = { ...valid, payload: valid.payload.replace(/ *<Kz46>[^<]*<\/Kz46>\n/, "") };
    expect(broken.payload).not.toBe(valid.payload);
    writeFileSync(`${dir}/negative-kz47-without-kz46.json`, JSON.stringify({ expectValid: false, submission: broken }));
  });
});
