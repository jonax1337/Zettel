import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { loadYearArchive } from "./year-archive";

const db = () => sqlite.current!;
const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);

function seedInvoice(number: string, status: string, pdfPath: string, issueDate = at(2025, 3, 10)) {
  db()
    .prepare(
      `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount, total, pdf_path)
       VALUES (?, 1, '{"name":"Kunde"}', ?, ?, ?, 100, 0, 100, ?)`,
    )
    .run(number, issueDate, issueDate, status, pdfPath);
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().prepare("INSERT INTO customers (customer_number, name) VALUES ('K-0001', 'Kunde')").run();
});

describe("the Belege of the Jahresarchiv", () => {
  it("takes an invoice that was reopened for editing and keeps its real number", async () => {
    seedInvoice("RE-2025-0001", "draft", "/docs/RE-2025-0001.pdf");

    const { files } = await loadYearArchive(2025, new Date(2026, 0, 2), false);

    expect(files).toEqual(["/docs/RE-2025-0001.pdf"]);
  });

  it("leaves out a draft that never got a number, also a discarded one", async () => {
    seedInvoice("DRAFT-1a2b3c", "draft", "/docs/draft.pdf");
    seedInvoice("DRAFT-4d5e6f", "cancelled", "/docs/discarded.pdf");
    seedInvoice("RE-2025-0002", "sent", "/docs/RE-2025-0002.pdf");

    const { files } = await loadYearArchive(2025, new Date(2026, 0, 2), false);

    expect(files).toEqual(["/docs/RE-2025-0002.pdf"]);
  });
});
