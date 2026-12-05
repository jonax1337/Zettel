import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { ANNUAL_FILING_CHANNEL_LABELS, listAnnualFilings } from "$lib/db/annual-filings";
import { annualEricFiling, type EricResult, type EricSubmission } from "./eric";

const SUBMISSION: EricSubmission = {
  return: { kind: "ust", year: 2025 },
  payload: "<E50/>",
  taxOffice: "1197",
  supplier: "Müller IT-Services",
};

const ACCEPTED: EricResult = {
  code: 0,
  message: "",
  details: "",
  serverResponse: null,
  transferTicket: "et9z8y7x",
  delivery: "accepted",
  protocolPath: "Steuer/USt/2025/Umsatzsteuererklaerung_2025_Protokoll.pdf",
  protocolError: null,
  testTransmission: false,
};

beforeEach(() => {
  sqlite.current = migratedDatabase();
});

describe("annualEricFiling", () => {
  it("sends what the page built and records the send as a filing through ERiC", async () => {
    const filing = annualEricFiling("vat_return", 2025, { resultCent: 179_976, kennzahlen: { "816": 179_976 } }, () => SUBMISSION);

    expect(filing.submission("00000")).toBe(SUBMISSION);
    await filing.record(ACCEPTED, 1_780_000_000);

    const [recorded] = await listAnnualFilings("vat_return", 2025);
    expect(recorded).toMatchObject({
      channel: "eric",
      filedAt: 1_780_000_000,
      isCorrection: false,
      resultCent: 179_976,
      kennzahlen: { "816": 179_976 },
      transferTicket: "et9z8y7x",
      protocolPath: "Steuer/USt/2025/Umsatzsteuererklaerung_2025_Protokoll.pdf",
      note: null,
    });
    expect(ANNUAL_FILING_CHANNEL_LABELS[recorded.channel]).toBe("aus Zettel an ELSTER gesendet");
  });
});
