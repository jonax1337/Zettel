import { invoke } from "@tauri-apps/api/core";
import type { SidecarErrorInfo } from "./types";

type ExtractedParty = {
  name: string | null;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  vatId: string | null;
  taxNumber: string | null;
  email: string | null;
};

export type ExtractedLineItem = {
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number; // cents, rounded: not exact for prices like 0,3249 EUR
  unitPriceDecimal: string; // euros, exact (e.g. "0.3249")
  vatRate: number;
  lineTotal: number; // cents, as stated by the supplier (includes line allowances)
  categoryCode: string | null;
};

/** One row of the supplier's VAT breakdown: what is actually owed per rate. */
export type ExtractedTaxGroup = {
  vatRate: number;
  basis: number; // cents
  tax: number; // cents
  categoryCode: string | null;
};

export type ExtractedInvoice = {
  invoiceNumber: string | null;
  typeCode: string;
  isCreditNote: boolean;
  issueDate: number | null;
  dueDate: number | null;
  deliveryDate: number | null;
  currency: string;
  reverseChargeType: "none" | "intra_eu" | "third_country";
  seller: ExtractedParty;
  buyer: ExtractedParty;
  lineItems: ExtractedLineItem[];
  taxGroups: ExtractedTaxGroup[];
  totals: { subtotal: number; net: number; vatAmount: number; total: number };
};

type ExtractResultFound = {
  success: true;
  found: true;
  profile: string;
  xmlFilename: string | null;
  data: ExtractedInvoice;
};

type ExtractResultNotFound = {
  success: true;
  found: false;
};

type ExtractResultError = {
  success: false;
  error: SidecarErrorInfo;
};

export type ExtractResult =
  | ExtractResultFound
  | ExtractResultNotFound
  | ExtractResultError;

export async function extractZugferd(pdfPath: string): Promise<ExtractResult> {
  return invoke<ExtractResult>("extract_zugferd", { pdfPath });
}

export type ExtractedText = {
  invoiceNumber: string | null;
  issueDate: number | null;
  dueDate: number | null;
  totalCents: number | null;
  currency: string;
  vendorName: string | null;
  vendorVatId: string | null;
};

export type ExtractTextResult =
  | { success: true; found: true; textLength: number; data: ExtractedText }
  | { success: true; found: false; textLength: number }
  | { success: false; error: SidecarErrorInfo };

export async function extractTextPdf(pdfPath: string): Promise<ExtractTextResult> {
  return invoke<ExtractTextResult>("extract_text_pdf", { pdfPath });
}

export async function extractEinvoiceXml(xmlPath: string): Promise<ExtractResult> {
  return invoke<ExtractResult>("extract_einvoice_xml", { xmlPath });
}

/** The heuristics of `extractTextPdf` applied to text the operating system recognized. */
export async function extractTextFields(text: string): Promise<ExtractTextResult> {
  return invoke<ExtractTextResult>("extract_text_fields", { text });
}

export type RecognizedText = {
  /** False where the operating system offers no text recognition (Linux). */
  supported: boolean;
  text: string;
};

/** Text recognition of the operating system for a photo, a scan or the first pages of a PDF. */
export async function recognizeDocumentText(path: string): Promise<RecognizedText> {
  return invoke<RecognizedText>("recognize_document_text", { path });
}

/** Copies the Beleg of a Vorgang (PDF, XML or image) into Vorgaenge/<year of payment>; returns the copy's path. */
export async function importTransactionDocument(srcPath: string, year: number): Promise<string> {
  return invoke<string>("import_transaction_document", { srcPath, year });
}

/** Copies a receipt (PDF, XML or image) into Eingangsrechnungen/<vendor>; returns the copy's path. */
export async function importExpensePdf(
  srcPath: string,
  vendorSlug?: string | null,
): Promise<string> {
  return invoke<string>("import_expense_pdf", {
    srcPath,
    vendorSlug: vendorSlug ?? null,
  });
}
