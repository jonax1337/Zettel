import { describe, expect, it } from "vitest";
import { qrImageSource } from "./qr-image";

const SOURCES = import.meta.glob<string>("/src/**/*.svelte", { query: "?raw", import: "default", eager: true });

function decode(source: string): string {
  const [, base64] = source.split(",");
  return new TextDecoder().decode(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));
}

describe("qrImageSource", () => {
  it("is a base64 SVG image", () => {
    expect(qrImageSource("<svg/>")).toMatch(/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/);
  });

  it("carries the text of the server unchanged, markup and non-Latin1 characters included", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><title>Kopplung für Büro € 日本</title><script>alert(1)</script></svg>';

    expect(decode(qrImageSource(svg))).toBe(svg);
  });

  it("holds no markup of the server's text that a page could read as such", () => {
    expect(qrImageSource("<script>alert(1)</script>")).not.toContain("<");
  });
});

describe("the pages that show the QR code", () => {
  const showing = Object.entries(SOURCES).filter(([, source]) => source.includes("qrSvg"));

  it("exist", () => {
    expect(showing.map(([file]) => file)).not.toEqual([]);
  });

  it("put the server's SVG text into an <img> through qrImageSource, never in as markup", () => {
    for (const [file, source] of showing) {
      expect(source, file).not.toContain("{@html");
      expect(source, file).toContain("qrImageSource(");
    }
  });
});
