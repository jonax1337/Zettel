import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Vendor } from "$lib/db/schema";

const responses = vi.hoisted(() => new Map<string, unknown>());
const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, _args?: Record<string, unknown>): Promise<unknown> => {
    const response = responses.get(command);
    if (response instanceof Error) throw response;
    return response;
  }),
);
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { readExpenseDocument, validateImportedDocument } from "./document-import";

const vendor = { id: 4, name: "Muster GmbH", vatId: "DE123456789" } as Vendor;

const einvoice = {
  success: true,
  found: true,
  profile: "en16931",
  xmlFilename: "rechnung.xml",
  data: { seller: { name: "Muster GmbH", vatId: "DE123456789" } },
};
const textFields = {
  success: true,
  found: true,
  textLength: 80,
  data: { invoiceNumber: "RE-7", issueDate: 1, dueDate: null, totalCents: 11900, currency: "EUR", vendorName: "Muster GmbH", vendorVatId: null },
};
const notFound = { success: true, found: false };

function called(): string[] {
  return invoke.mock.calls.map(([command]) => command);
}

beforeEach(() => {
  responses.clear();
  invoke.mockClear();
});

describe("readExpenseDocument", () => {
  it("reads a standalone XRechnung as an e-invoice and matches the vendor by VAT id", async () => {
    responses.set("extract_einvoice_xml", einvoice);

    const outcome = await readExpenseDocument("C:/Belege/rechnung.XML", [vendor]);

    expect(outcome).toMatchObject({ kind: "einvoice", vendor });
    expect(called()).toEqual(["extract_einvoice_xml"]);
  });

  it("prefers a PDF's embedded XML to its text", async () => {
    responses.set("extract_zugferd", einvoice);

    expect(await readExpenseDocument("a.pdf", [vendor])).toMatchObject({ kind: "einvoice" });
    expect(called()).toEqual(["extract_zugferd"]);
  });

  it("reads a digital PDF's text layer without recognition", async () => {
    responses.set("extract_zugferd", notFound);
    responses.set("extract_text_pdf", textFields);

    expect(await readExpenseDocument("a.pdf", [vendor])).toMatchObject({ kind: "text", recognized: false, vendor });
    expect(called()).not.toContain("recognize_document_text");
  });

  it("recognizes the text of a scanned PDF", async () => {
    responses.set("extract_zugferd", notFound);
    responses.set("extract_text_pdf", { success: true, found: false, textLength: 0 });
    responses.set("recognize_document_text", { supported: true, text: "Muster GmbH Gesamtbetrag 119,00 EUR" });
    responses.set("extract_text_fields", textFields);

    expect(await readExpenseDocument("scan.pdf", [])).toMatchObject({ kind: "text", recognized: true, vendor: null });
    expect(invoke).toHaveBeenCalledWith("extract_text_fields", { text: "Muster GmbH Gesamtbetrag 119,00 EUR" });
  });

  it("recognizes a photo directly", async () => {
    responses.set("recognize_document_text", { supported: true, text: "x" });
    responses.set("extract_text_fields", textFields);

    expect(await readExpenseDocument("IMG_1.jpg", [])).toMatchObject({ kind: "text", recognized: true });
    expect(called()).toEqual(["recognize_document_text", "extract_text_fields"]);
  });

  it("says when the system has no text recognition", async () => {
    responses.set("recognize_document_text", { supported: false, text: "" });

    expect(await readExpenseDocument("IMG_1.jpg", [])).toEqual({ kind: "empty", noRecognition: true });
  });

  it("turns a failing recognition into a failed read, not an exception", async () => {
    responses.set("recognize_document_text", new Error("Die Texterkennung von Windows ist fehlgeschlagen"));

    expect(await readExpenseDocument("IMG_1.jpg", [])).toEqual({
      kind: "extract-failed",
      message: "Die Texterkennung von Windows ist fehlgeschlagen",
    });
  });

  it("reports a sidecar error of the e-invoice reader", async () => {
    responses.set("extract_einvoice_xml", { success: false, error: { code: "EXTRACT_FAILED", message: "kaputt", details: "" } });

    expect(await readExpenseDocument("x.xml", [])).toEqual({ kind: "extract-failed", message: "kaputt" });
  });
});

describe("validateImportedDocument", () => {
  it("validates XML files directly and PDFs through their embedded XML", async () => {
    responses.set("validate_einvoice_xml", { valid: true, findings: [] });
    responses.set("validate_einvoice_pdf", { valid: false, findings: [{}, {}] });

    expect(await validateImportedDocument("x.xml")).toEqual({ status: "valid", findingsCount: 0 });
    expect(await validateImportedDocument("x.pdf")).toEqual({ status: "invalid", findingsCount: 2 });
  });
});
