import { describe, expect, it } from "vitest";
import { receiptKind, splitDroppedReceipts } from "./expense-documents";

describe("receiptKind", () => {
  it("tells PDFs, e-invoice XML and images apart by extension in any case", () => {
    expect(receiptKind("C:\\Belege\\Rechnung.PDF")).toBe("pdf");
    expect(receiptKind("/home/a/xrechnung.xml")).toBe("xml");
    expect(receiptKind("C:/Fotos/IMG_0001.HEIC")).toBe("image");
    expect(receiptKind("scan.tiff")).toBe("image");
  });

  it("rejects other files and names without an extension", () => {
    expect(receiptKind("notiz.txt")).toBeNull();
    expect(receiptKind("C:/Belege/pdf")).toBeNull();
    expect(receiptKind("C:/Belege.pdf/README")).toBeNull();
  });
});

describe("splitDroppedReceipts", () => {
  it("keeps the receipts in their order and counts the rest", () => {
    expect(splitDroppedReceipts(["a.pdf", "b.docx", "c.jpg", "d.xml"])).toEqual({
      receipts: ["a.pdf", "c.jpg", "d.xml"],
      unsupportedCount: 1,
    });
  });
});
