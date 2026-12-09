import { describe, expect, it } from "vitest";
import { qrImageSource } from "./qr";

describe("qrImageSource", () => {
  it("wraps the SVG as a base64 data URL", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>';
    const url = qrImageSource(svg);
    expect(url.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(atob(url.split(",")[1])).toBe(svg);
  });

  it("carries non-ASCII text through as UTF-8", () => {
    const url = qrImageSource("<svg><title>Zählung ä</title></svg>");
    const binary = atob(url.split(",")[1]);
    expect(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)))).toBe("<svg><title>Zählung ä</title></svg>");
  });

  it("never lets markup out of the data URL", () => expect(qrImageSource('<svg onload="alert(1)"/>')).not.toContain("<"));
});
