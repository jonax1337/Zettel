import type { Op } from "./api";
import { call } from "./connection.svelte";
import { newOpId } from "./outbox.svelte";

/** As the server takes it (`MAX_RECEIPT_BYTES`). */
export const MAX_RECEIPT_BYTES = 25 * 1024 * 1024;
/** A photo's longest edge after preparing (plan: "JPEG, längste Kante 2500 Pixel"). */
export const MAX_EDGE = 2500;
const JPEG_QUALITY = 0.85;
/** Bytes per piece handed to the app's Rust part; as Base64 in JSON about 4 MB. */
const PIECE_BYTES = 3 * 1024 * 1024;

const BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heic",
  "image/tiff": "tif",
  "application/pdf": "pdf",
  "application/xml": "xml",
  "text/xml": "xml",
};
const BY_NAME: Record<string, string> = {
  jpg: "jpg",
  jpeg: "jpg",
  png: "png",
  webp: "webp",
  heic: "heic",
  heif: "heic",
  tif: "tif",
  tiff: "tif",
  pdf: "pdf",
  xml: "xml",
};
/** Images the webview can draw, and so turn upright, shrink and strip of location data. */
const DRAWABLE = new Set(["jpg", "png", "webp"]);

/** What the file chooser offers. */
export const ACCEPTED_FILES = "image/*,application/pdf,.pdf,application/xml,text/xml,.xml";

/** The extension the server takes for a file, or null for a kind that is no receipt. */
export function extensionOf(file: { type: string; name: string }): string | null {
  const byName = BY_NAME[file.name.split(".").pop()?.toLowerCase() ?? ""];
  return BY_TYPE[file.type] ?? byName ?? null;
}

/** Width and height with the longest edge at most `MAX_EDGE`. */
export function scaledSize(width: number, height: number): { width: number; height: number } {
  const factor = Math.min(1, MAX_EDGE / Math.max(width, height));
  return { width: Math.round(width * factor), height: Math.round(height * factor) };
}

/** "Foto", "PDF" or "E-Rechnung", for the list. */
export function receiptKind(ext: string): string {
  if (ext === "pdf") return "PDF";
  if (ext === "xml") return "E-Rechnung (XML)";
  return "Foto";
}

/**
 * A photo as JPEG, upright, its longest edge at most 2500 pixels and without the camera's metadata
 * (location among it). Kinds the webview cannot draw (HEIC, TIFF), PDFs and XML go as they are.
 */
async function prepare(file: File, ext: string): Promise<{ blob: Blob; ext: string }> {
  if (!DRAWABLE.has(ext)) return { blob: file, ext };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // Damaged or unusual: the server checks it, and the desktop app shows it as it is.
    return { blob: file, ext };
  }
  const { width, height } = scaledSize(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  // A PNG's transparent parts would turn black in a JPEG.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
  if (!blob) throw new Error("Das Foto ließ sich nicht aufbereiten.");
  return { blob, ext: "jpg" };
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).slice((reader.result as string).indexOf(",") + 1));
    reader.onerror = () => reject(reader.error ?? new Error("Die Datei ließ sich nicht lesen."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Prepares a photo or file and puts it into the outbox. Its file is written in full on the phone
 * before the outbox names it, so a receipt is either queued whole or not at all.
 */
export async function queueReceipt(file: File): Promise<Op> {
  const chosenExt = extensionOf(file);
  if (!chosenExt) throw new Error("Als Beleg gehen Fotos, PDFs und E-Rechnungen (XML).");
  const { blob, ext } = await prepare(file, chosenExt);
  if (blob.size === 0) throw new Error("Die Datei ist leer.");
  if (blob.size > MAX_RECEIPT_BYTES) throw new Error("Ein Beleg darf höchstens 25 MB groß sein.");
  const opId = newOpId();
  for (let offset = 0; offset < blob.size; offset += PIECE_BYTES) {
    const data = await base64Of(blob.slice(offset, offset + PIECE_BYTES));
    await call("append_receipt_part", { opId, offset, data });
  }
  // The camera's file is new; a chosen file keeps the time it was last changed.
  const capturedAt = Math.floor((file.lastModified || Date.now()) / 1000);
  return call<Op>("queue_receipt", { opId, receipt: { ext, size: blob.size, capturedAt } });
}
