import { describe, expect, it } from "vitest";
import { EUER_CATEGORY_LINES } from "$lib/reports/euer-form";
import { euerLineItems, euerLineSummary } from "./expense-category-view";

describe("euerLineItems", () => {
  it("offers every category line with Kennzahl and the line number of the chosen form", () => {
    const items = euerLineItems(2025);

    expect(items).toHaveLength(EUER_CATEGORY_LINES.length + 1);
    expect(items.find((i) => i.value === "228")?.label).toBe("Kz 228 · Zeile 50 · Laufende EDV-Kosten");
  });

  it("offers the fixed asset marker last, it is no line of the form", () => {
    expect(euerLineItems(2026).at(-1)).toEqual({
      value: "AV",
      label: "Anlagegut · wird über die AfA abgeschrieben (Anlage AVEÜR)",
    });
  });

  it("names a restricted line by what the category means, and never offers the split share on its own", () => {
    const items = euerLineItems(2026);

    expect(items.find((i) => i.value === "175")?.label).toBe(
      "Kz 175 · Zeile 64 · Bewirtungsaufwendungen (70 % abziehbar, 30 % nicht abziehbar)",
    );
    expect(items.some((i) => i.value === "165")).toBe(false);
  });
});

describe("euerLineSummary", () => {
  it("names the line a category is booked on", () => {
    expect(euerLineSummary("228", 2025)).toBe("Zeile 50 · Laufende EDV-Kosten");
  });

  it("names the fixed asset marker", () => {
    expect(euerLineSummary("AV", 2026)).toBe("Anlagegut · wird über die AfA abgeschrieben (Anlage AVEÜR)");
  });

  it("shows Kz 183 for a category without Kennzahl", () => {
    expect(euerLineSummary(null, 2025)).toBe("Zeile 60 · Übrige unbeschränkt abziehbare Betriebsausgaben");
  });
});
