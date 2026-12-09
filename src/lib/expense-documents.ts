/**
 * What Zettel accepts as the receipt of an expense: a PDF (with or without
 * ZUGFeRD XML, scanned or digital), a standalone e-invoice XML (XRechnung in
 * CII or UBL) and photos or scans as images, read by the operating system's
 * text recognition. Mirrors `RECEIPT_EXTENSIONS` in src-tauri/core/src/inbox.rs.
 */
export const RECEIPT_EXTENSIONS = ["pdf", "xml", "png", "jpg", "jpeg", "tif", "tiff", "heic", "heif", "webp"] as const;

export type ReceiptKind = "pdf" | "xml" | "image";

function extensionOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function receiptKind(path: string): ReceiptKind | null {
  const extension = extensionOf(path);
  if (!(RECEIPT_EXTENSIONS as readonly string[]).includes(extension)) return null;
  if (extension === "pdf" || extension === "xml") return extension;
  return "image";
}

export type DroppedReceipts = {
  receipts: string[];
  /** Dropped files Zettel cannot read as a receipt. */
  unsupportedCount: number;
};

export function splitDroppedReceipts(paths: string[]): DroppedReceipts {
  const receipts = paths.filter((path) => receiptKind(path) !== null);
  return { receipts, unsupportedCount: paths.length - receipts.length };
}

/** For the file dialog. */
export const RECEIPT_FILE_FILTER = { name: "Belege", extensions: [...RECEIPT_EXTENSIONS] };
