import { describe, expect, it } from "vitest";
import { extensionOf, MAX_EDGE, receiptKind, scaledSize } from "./receipt-capture";

describe("extensionOf", () => {
  it("takes the kind the phone names, else the file name", () => {
    expect(extensionOf({ type: "image/jpeg", name: "IMG_1.bin" })).toBe("jpg");
    expect(extensionOf({ type: "image/heif", name: "x" })).toBe("heic");
    expect(extensionOf({ type: "", name: "Rechnung.PDF" })).toBe("pdf");
    expect(extensionOf({ type: "application/octet-stream", name: "scan.tiff" })).toBe("tif");
    expect(extensionOf({ type: "text/xml", name: "x-rechnung" })).toBe("xml");
  });

  it("refuses what is no receipt", () => {
    expect(extensionOf({ type: "application/x-msdownload", name: "tool.exe" })).toBeNull();
    expect(extensionOf({ type: "", name: "notiz" })).toBeNull();
  });
});

describe("scaledSize", () => {
  it("shrinks the longest edge to the limit and keeps the proportions", () => {
    expect(scaledSize(4000, 3000)).toEqual({ width: MAX_EDGE, height: 1875 });
    expect(scaledSize(3000, 4000)).toEqual({ width: 1875, height: MAX_EDGE });
  });

  it("leaves a smaller image as it is", () => {
    expect(scaledSize(MAX_EDGE, 100)).toEqual({ width: MAX_EDGE, height: 100 });
    expect(scaledSize(800, 600)).toEqual({ width: 800, height: 600 });
  });
});

describe("receiptKind", () => {
  it("names photos, PDFs and e-invoices", () => {
    expect(["jpg", "heic", "tif"].map(receiptKind)).toEqual(["Foto", "Foto", "Foto"]);
    expect(receiptKind("pdf")).toBe("PDF");
    expect(receiptKind("xml")).toBe("E-Rechnung (XML)");
  });
});
