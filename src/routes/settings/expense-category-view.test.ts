import { describe, expect, it } from "vitest";
import { EUER_CATEGORY_LINES } from "$lib/reports/euer-form";
import { euerLineItems, euerLineSummary } from "./expense-category-view";

describe("euerLineItems", () => {
  it("offers every category line with Kennzahl and the line number of the chosen form", () => {
    const items = euerLineItems(2025);

    expect(items).toHaveLength(EUER_CATEGORY_LINES.length);
    expect(items.find((i) => i.value === "228")?.label).toBe("Kz 228 · Zeile 50 · Laufende EDV-Kosten");
  });
});

describe("euerLineSummary", () => {
  it("names the line a category is booked on", () => {
    expect(euerLineSummary("228", 2025)).toBe("Zeile 50 · Laufende EDV-Kosten");
  });

  it("shows Kz 183 for a category without Kennzahl", () => {
    expect(euerLineSummary(null, 2025)).toBe("Zeile 60 · Übrige unbeschränkt abziehbare Betriebsausgaben");
  });
});
