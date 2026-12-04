import { describe, expect, it } from "vitest";
import type { Settings } from "$lib/db/schema";
import { economicIdBase, economicIdProblem, economicIdWithSuffix, elsterLegalFormOf, normalizeEconomicId } from "./company";

const settings = (patch: Partial<Settings>) => ({ legalForm: "freelancer", elsterLegalForm: null, economicId: "", ...patch }) as Settings;

describe("W-IdNr.", () => {
  it("accepts the short and the long form and nothing else", () => {
    expect(economicIdProblem("")).toBeNull();
    expect(economicIdProblem("DE123456788")).toBeNull();
    expect(economicIdProblem("DE123456788-00001")).toBeNull();
    for (const wrong of ["DE12345678", "123456788", "DE123456788-1", "DE123456788 00001"]) {
      expect(economicIdProblem(wrong)).toContain("DE123456789");
    }
  });

  it("checks the check digit as ERiC does", () => {
    expect(economicIdProblem("DE123456789")).toBe("Die W-IdNr. ist ungültig: Die Prüfziffer passt nicht.");
    // Check digit 0, where 11 − product would be 10.
    expect(economicIdProblem("DE100000090")).toBeNull();
  });

  it("is stored without spaces and in capitals", () => {
    expect(normalizeEconomicId(" de 123 456 789-00001 ")).toBe("DE123456789-00001");
  });

  it("gives the Umsatzsteuererklärung the base and the EÜR only the long form", () => {
    expect(economicIdBase(settings({ economicId: "DE123456789-00002" }))).toBe("DE123456789");
    expect(economicIdWithSuffix(settings({ economicId: "DE123456789-00002" }))).toBe("DE123456789-00002");
    expect(economicIdWithSuffix(settings({ economicId: "DE123456789" }))).toBe("");
  });
});

describe("elsterLegalFormOf", () => {
  it("defaults by legal form and keeps a choice only while it fits", () => {
    expect(elsterLegalFormOf(settings({ legalForm: "freelancer" }))).toBe("140");
    expect(elsterLegalFormOf(settings({ legalForm: "trade" }))).toBe("120");
    expect(elsterLegalFormOf(settings({ legalForm: "freelancer", elsterLegalForm: "150" }))).toBe("150");
    expect(elsterLegalFormOf(settings({ legalForm: "trade", elsterLegalForm: "150" }))).toBe("120");
  });
});
