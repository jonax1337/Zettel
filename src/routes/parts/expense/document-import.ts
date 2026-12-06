import type { Vendor } from "$lib/db/schema";
import { receiptKind } from "$lib/expense-documents";
import {
  extractEinvoiceXml,
  extractTextFields,
  extractTextPdf,
  extractZugferd,
  type ExtractedInvoice,
  type ExtractedText,
  type ExtractResult,
} from "$lib/sidecar/extract";
import { recognizeDocumentText } from "$lib/device/text-recognition";
import { pickedFileOf } from "$lib/device/upload";
import { errorMessage } from "$lib/utils/error-message";
import { validatePdf, validateXml } from "$lib/validator";
import { findVendorByName, findVendorByNameLoosely, findVendorByVatId } from "./vendor-match";

export type DocumentReadOutcome =
  /** Structured e-invoice data: ZUGFeRD/Factur-X PDF or standalone XRechnung (CII or UBL). */
  | { kind: "einvoice"; data: ExtractedInvoice; vendor: Vendor | null }
  /** Fields guessed from a PDF's text layer or, with `recognized`, from text recognition. */
  | { kind: "text"; data: ExtractedText; vendor: Vendor | null; recognized: boolean }
  /** Nothing to read; `noRecognition` where the operating system offers no text recognition. */
  | { kind: "empty"; noRecognition: boolean }
  | { kind: "extract-failed"; message: string };

export type ImportValidation = {
  status: "valid" | "invalid" | "unavailable";
  findingsCount: number | null;
};

/** Reads what the receipt holds, from the most reliable source it offers. */
export async function readExpenseDocument(path: string, vendors: Vendor[]): Promise<DocumentReadOutcome> {
  switch (receiptKind(path)) {
    case "xml":
      return einvoiceOutcome(await extractEinvoiceXml(path), vendors) ?? { kind: "empty", noRecognition: false };
    case "image":
      return readRecognizedText(path, vendors);
    default:
      return readPdf(path, vendors);
  }
}

async function readPdf(path: string, vendors: Vendor[]): Promise<DocumentReadOutcome> {
  const einvoice = einvoiceOutcome(await extractZugferd(path), vendors);
  if (einvoice) return einvoice;

  const text = await extractTextPdf(path);
  if (text.success && text.found) return textOutcome(text.data, vendors, false);
  // A PDF without a text layer is a scan.
  return readRecognizedText(path, vendors);
}

function einvoiceOutcome(result: ExtractResult, vendors: Vendor[]): DocumentReadOutcome | null {
  if (!result.success) return { kind: "extract-failed", message: result.error.message };
  if (!result.found) return null;
  const { seller } = result.data;
  const vendor = findVendorByVatId(vendors, seller.vatId) ?? findVendorByName(vendors, seller.name);
  return { kind: "einvoice", data: result.data, vendor };
}

function textOutcome(data: ExtractedText, vendors: Vendor[], recognized: boolean): DocumentReadOutcome {
  const vendor = findVendorByVatId(vendors, data.vendorVatId) ?? findVendorByNameLoosely(vendors, data.vendorName);
  return { kind: "text", data, vendor, recognized };
}

/** A failed recognition leaves the receipt attached and the fields to the user. */
async function readRecognizedText(path: string, vendors: Vendor[]): Promise<DocumentReadOutcome> {
  try {
    // The text recognition of the operating system runs here: on the file as picked, not on its copy on the server.
    const recognized = await recognizeDocumentText(pickedFileOf(path));
    if (!recognized.supported) return { kind: "empty", noRecognition: true };
    const fields = await extractTextFields(recognized.text);
    if (!fields.success) return { kind: "extract-failed", message: fields.error.message };
    return fields.found ? textOutcome(fields.data, vendors, true) : { kind: "empty", noRecognition: false };
  } catch (e) {
    return { kind: "extract-failed", message: errorMessage(e) };
  }
}

/** Checks the supplier's XML against KoSIT; an unavailable validator shows up as "nicht validiert". */
export async function validateImportedDocument(path: string): Promise<ImportValidation> {
  try {
    const report = receiptKind(path) === "xml" ? await validateXml(path) : await validatePdf(path);
    return { status: report.valid ? "valid" : "invalid", findingsCount: report.findings.length };
  } catch {
    return { status: "unavailable", findingsCount: null };
  }
}
