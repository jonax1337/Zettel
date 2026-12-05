/**
 * Checks the run through the transport itself (`testing/transport.ts`): in the "transport" project
 * every sent export of a core module imported here is the wrapper, decided by type, and values come
 * back as copies; in the "unit" project the same imports are the real functions.
 */
import { describe, expect, inject, it, vi } from "vitest";
import { SENT_ACROSS_THE_WIRE, callAcrossTheWire } from "$lib/testing/transport-call";
import { runsThroughTransport } from "$lib/testing/transport";
import type { SqliteState } from "$lib/db/sqlite-test-db";

declare module "vitest" {
  export interface ProvidedContext {
    transport: boolean;
  }
}

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import * as invoices from "$lib/db/invoices";
import { migratedDatabase } from "$lib/db/sqlite-test-db";

const throughTransport = inject("transport") === true;
const isWrapper = (fn: unknown) => SENT_ACROSS_THE_WIRE in (fn as object);

describe("the run through the transport", () => {
  it("wraps every sent export, aliases and arrow functions included, and nothing else", () => {
    expect([invoices.createInvoice, invoices.markSent, invoices.getInvoiceYears].map(isWrapper)).toEqual(
      Array(3).fill(throughTransport),
    );
    expect([invoices.displayInvoiceNumber, invoices.orKeep, invoices.buildInvoiceFilter].map(isWrapper)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("runs the real function behind the wrapper against the mocked database", async () => {
    sqlite.current = migratedDatabase();
    sqlite.current.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");

    const id = await invoices.createInvoice({
      customerId: 1,
      issueDate: 1_750_000_000,
      deliveryDate: null,
      dueDate: 1_750_000_000,
      notes: null,
      paymentTerms: null,
      reverseChargeType: "none",
      supplyKind: "services",
      items: [{ description: "Beratung", quantity: 1, unit: "h", unitPrice: 10_000, vatRate: 19 }],
    });

    expect((await invoices.getInvoice(id))?.invoice.subtotal).toBe(10_000);
  });

  it("takes only tests that replace the database and no core module", () => {
    const test = (mocks: string) => `${mocks}\nimport { listInvoices } from "./invoices";`;

    expect(runsThroughTransport("/src/lib/db/x.test.ts", test(`vi.mock("./client", () => ({}));`))).toBe(true);
    expect(runsThroughTransport("/src/lib/db/x.test.ts", test(`vi.mock("./client"); vi.mock("./queries");`))).toBe(false);
    expect(runsThroughTransport("/src/lib/db/x.test.ts", test(""))).toBe(false);
    expect(runsThroughTransport("/src/lib/db/x.test.ts", `vi.mock("./client");\nimport { toSqlBool } from "./client";`)).toBe(
      false,
    );
  });
});

describe("callAcrossTheWire", () => {
  it("hands over copies and keeps undefined, Map and Date", async () => {
    const argument = { at: new Date(0), left: undefined };
    let seen: unknown;
    const result = await callAcrossTheWire(
      async (value: typeof argument) => {
        seen = value;
        return new Map([[1, { at: value.at }]]);
      },
      [argument],
    );

    expect(seen).not.toBe(argument);
    expect(seen).toEqual(argument);
    expect(Object.keys(seen as object)).toContain("left");
    expect(result).toEqual(new Map([[1, { at: new Date(0) }]]));
  });

  it("refuses what cannot cross the wire", async () => {
    await expect(callAcrossTheWire(async () => 1, [() => 1])).rejects.toThrow("Cannot stringify a function");
    await expect(callAcrossTheWire(async () => new (class Row {})(), [])).rejects.toThrow("non-POJO");
  });

  it("passes only the text of an error", async () => {
    class DomainError extends Error {}
    const failing = callAcrossTheWire(async () => {
      throw new DomainError("Rechnung ist bereits ausgestellt.");
    }, []);

    await expect(failing).rejects.toThrow("Rechnung ist bereits ausgestellt.");
    await expect(failing).rejects.not.toBeInstanceOf(DomainError);
  });
});
