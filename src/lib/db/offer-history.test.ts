import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import { listInvoiceHistory, listOfferHistory } from "./audit";
import { deleteOffer } from "./offers";

const database = (): SqliteDatabase => sqlite.current!;

beforeEach(() => {
  sqlite.current = migratedDatabase();
  database().exec(`
    INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH');
    INSERT INTO invoices (id, number, customer_id, issue_date, due_date) VALUES (1, 'RE-0001', 1, 100, 200);
    INSERT INTO invoice_items (invoice_id, position, description) VALUES (1, 1, 'Rechnungsposition');
    INSERT INTO offers (id, number, customer_id, issue_date, valid_until) VALUES (1, 'AN-0001', 1, 100, 200);
    INSERT INTO offer_items (offer_id, position, description) VALUES (1, 1, 'Angebotsposition');
    UPDATE offers SET status = 'sent' WHERE id = 1;
  `);
});

describe("listOfferHistory", () => {
  it("returns the offer's and its items' changes, newest first", async () => {
    const history = await listOfferHistory(1);

    expect(history.map((e) => [e.tableName, e.action])).toEqual([
      ["offers", "update"],
      ["offer_items", "insert"],
      ["offers", "insert"],
    ]);
    expect(history[0].newValues).toEqual({ status: "sent" });
  });

  it("keeps the history of an offer and an invoice with the same id apart", async () => {
    const invoiceTables = (await listInvoiceHistory(1)).map((e) => e.tableName);

    expect(invoiceTables).toEqual(["invoice_items", "invoices"]);
  });

  it("keeps a deleted offer's rows in the log", async () => {
    database().exec("UPDATE offers SET status = 'rejected' WHERE id = 1");
    await deleteOffer(1);

    const history = await listOfferHistory(1);

    expect(history.map((e) => [e.tableName, e.action]).slice(0, 2)).toEqual([
      ["offers", "delete"],
      ["offer_items", "delete"],
    ]);
    expect(history[0].oldValues).toMatchObject({ number: "AN-0001" });
  });
});
