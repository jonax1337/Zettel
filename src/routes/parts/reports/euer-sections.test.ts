import { describe, expect, it } from "vitest";
import type { EuerLine } from "$lib/reports/euer";
import { isEmptyEuerLine, splitEuerSections } from "./euer-sections";

function line(kz: string, overrides: Partial<EuerLine> = {}): EuerLine {
  return { kz, line: "1", label: kz, kind: "expense", amountCent: null, ...overrides };
}

describe("splitEuerSections", () => {
  it("puts the income sum last in the income block", () => {
    const lines = [line("112", { kind: "income" }), line("159", { kind: "sum" }), line("100"), line("199", { kind: "sum" })];
    const [income, expenses] = splitEuerSections(lines);
    expect(income.lines.map((l) => l.kz)).toEqual(["112", "159"]);
    expect(expenses.lines.map((l) => l.kz)).toEqual(["100", "199"]);
  });
});

describe("splitEuerSections expense blocks", () => {
  it("shows the restricted and the car lines in blocks of their own, the sum after the last block shown", () => {
    const lines = [
      line("159", { kind: "sum" }),
      line("183"),
      line("175"),
      line("165", { kind: "nondeductible" }),
      line("142"),
      line("199", { kind: "sum" }),
      line("122", { kind: "info" }),
    ];
    expect(splitEuerSections(lines).map((s) => [s.title, s.lines.map((l) => l.kz)])).toEqual([
      ["Betriebseinnahmen", ["159"]],
      ["Betriebsausgaben", ["183"]],
      ["Beschränkt abziehbare Betriebsausgaben", ["175", "165"]],
      ["Kfz-Kosten und andere Fahrtkosten", ["142", "199"]],
      ["Zusätzliche Angaben bei Einzelunternehmen", ["122"]],
    ]);
  });

  it("gives the AfA lines their own block between the goods and the other expenses", () => {
    const lines = [line("159", { kind: "sum" }), line("100"), line("130"), line("135"), line("183"), line("199", { kind: "sum" })];
    expect(splitEuerSections(lines).map((s) => [s.title, s.lines.map((l) => l.kz)])).toEqual([
      ["Betriebseinnahmen", ["159"]],
      ["Betriebsausgaben", ["100"]],
      ["Absetzung für Abnutzung (AfA)", ["130", "135"]],
      ["Sonstige unbeschränkt abziehbare Betriebsausgaben", ["183", "199"]],
    ]);
  });

  it("keeps the sum in a block when every expense line is hidden", () => {
    const sections = splitEuerSections([line("159", { kind: "sum" }), line("199", { kind: "sum" })]);
    expect(sections.map((s) => s.title)).toEqual(["Betriebseinnahmen", "Betriebsausgaben"]);
  });
});

describe("isEmptyEuerLine", () => {
  it("is true for a plain line without amount", () => {
    expect(isEmptyEuerLine(line("100"))).toBe(true);
  });

  it("is false once the line has an amount, also zero", () => {
    expect(isEmptyEuerLine(line("100", { amountCent: 0 }))).toBe(false);
  });

  it("keeps sums and hinted lines visible", () => {
    expect(isEmptyEuerLine(line("159", { kind: "sum" }))).toBe(false);
    expect(isEmptyEuerLine(line("186", { hint: "selbst ergänzen" }))).toBe(false);
  });
});
