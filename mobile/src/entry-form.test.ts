import { describe, expect, it } from "vitest";
import { checkEntry, rangeMinutes, type EntryFields } from "./entry-form";

const fields = (overrides: Partial<EntryFields> = {}): EntryFields => ({
  projectId: 3,
  date: "2026-12-06",
  duration: "1:30",
  description: " Startseite ",
  ...overrides,
});

const range = { minutes: null, startedAt: 1_000, endedAt: 1_000 + 90 * 60 };

describe("checkEntry", () => {
  it("turns the fields into a duration entry", () => {
    expect(checkEntry(fields())).toEqual({
      entry: {
        projectId: 3,
        date: "2026-12-06",
        description: "Startseite",
        timing: { minutes: 90, startedAt: null, endedAt: null },
      },
    });
    expect(checkEntry(fields({ duration: "1,5" }))).toMatchObject({ entry: { timing: { minutes: 90 } } });
  });

  it("names each field that is not acceptable", () => {
    const result = checkEntry({ projectId: null, date: "", duration: "0:00", description: "x".repeat(2001) });
    expect(Object.keys("errors" in result ? result.errors : {}).sort()).toEqual([
      "date",
      "description",
      "duration",
      "projectId",
    ]);
  });

  it("allows one day at most", () => {
    expect(checkEntry(fields({ duration: "24:00" }))).toHaveProperty("entry");
    expect(checkEntry(fields({ duration: "24:01" }))).toEqual({
      errors: { duration: "Ein Eintrag dauert höchstens 24 Stunden." },
    });
    expect(checkEntry(fields({ duration: "abc" }))).toHaveProperty("errors.duration");
  });

  it("keeps a stopped timer's clock range while day and duration stay", () => {
    const kept = { date: "2026-12-06", timing: range };
    expect(checkEntry(fields(), kept)).toMatchObject({ entry: { timing: range } });
    expect(checkEntry(fields({ duration: "1:31" }), kept)).toMatchObject({
      entry: { timing: { minutes: 91, startedAt: null } },
    });
    expect(checkEntry(fields({ date: "2026-12-05" }), kept)).toMatchObject({
      entry: { timing: { minutes: 90, startedAt: null } },
    });
  });
});

describe("rangeMinutes", () => {
  it("rounds to whole minutes and never drops below one", () => {
    expect(rangeMinutes(0, 10)).toBe(1);
    expect(rangeMinutes(0, 89)).toBe(1);
    expect(rangeMinutes(0, 90)).toBe(2);
    expect(rangeMinutes(50, 0)).toBe(1);
  });
});
