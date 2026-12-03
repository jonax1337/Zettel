import { describe, expect, it } from "vitest";
import { FEDERAL_STATES } from "$lib/elster/tax-number";
import { easterSunday, isHoliday, isNationwideHoliday } from "./holidays";

const date = (year: number, month: number, day: number) => new Date(year, month - 1, day);
const statesWith = (day: Date): string[] => FEDERAL_STATES.map((s) => s.code).filter((code) => isHoliday(day, code));

describe("easterSunday", () => {
  it("matches the calendar", () => {
    expect([2023, 2024, 2026, 2029].map((y) => easterSunday(y).toDateString())).toEqual([
      date(2023, 4, 9).toDateString(),
      date(2024, 3, 31).toDateString(),
      date(2026, 4, 5).toDateString(),
      date(2029, 4, 1).toDateString(),
    ]);
  });
});

describe("isNationwideHoliday", () => {
  it("knows the fixed and the Easter holidays, not the ones of single Länder", () => {
    expect(isNationwideHoliday(date(2026, 10, 3))).toBe(true);
    expect(isNationwideHoliday(date(2026, 4, 3))).toBe(true); // Karfreitag
    expect(isNationwideHoliday(date(2026, 5, 25))).toBe(true); // Pfingstmontag
    expect(isNationwideHoliday(date(2026, 6, 4))).toBe(false); // Fronleichnam, not nationwide
    expect(isNationwideHoliday(date(2026, 4, 10))).toBe(false);
  });
});

describe("isHoliday", () => {
  it("counts the nationwide holidays in every Land and without one", () => {
    for (const code of [...FEDERAL_STATES.map((s) => s.code), "", "XX"]) {
      expect(isHoliday(date(2026, 12, 25), code)).toBe(true);
      expect(isHoliday(date(2026, 4, 6), code)).toBe(true); // Ostermontag
    }
  });

  it("counts a Land holiday only in that Land, and not without or with an unknown Land", () => {
    expect(isHoliday(date(2026, 6, 4), "BY")).toBe(true);
    expect(isHoliday(date(2026, 6, 4), "BE")).toBe(false);
    expect(isHoliday(date(2026, 6, 4), "")).toBe(false);
    expect(isHoliday(date(2026, 6, 4), "XX")).toBe(false);
  });

  it("gives each Land the holidays of its statute and no others (2026)", () => {
    const extraDays = (code: string) => {
      let days = 0;
      for (let day = date(2026, 1, 1); day.getFullYear() === 2026; day.setDate(day.getDate() + 1)) {
        if (isHoliday(day, code) && !isNationwideHoliday(day)) days += 1;
      }
      return days;
    };
    const perState = Object.fromEntries(FEDERAL_STATES.map((s) => [s.code, extraDays(s.code)]));
    expect(perState).toEqual({
      BW: 3, // Heilige Drei Könige, Fronleichnam, Allerheiligen
      BY: 3,
      BE: 1, // Frauentag
      BB: 1, // Reformationstag
      HB: 1,
      HH: 1,
      HE: 1, // Fronleichnam
      MV: 2, // Frauentag, Reformationstag
      NI: 1,
      NW: 2, // Fronleichnam, Allerheiligen
      RP: 2,
      SL: 3, // Fronleichnam, Mariä Himmelfahrt, Allerheiligen
      SN: 2, // Reformationstag, Buß- und Bettag
      ST: 2, // Heilige Drei Könige, Reformationstag
      SH: 1,
      TH: 2, // Weltkindertag, Reformationstag
    });
  });

  it("knows Heilige Drei Könige in BW, BY and ST", () => {
    expect(statesWith(date(2026, 1, 6))).toEqual(["BW", "BY", "ST"]);
  });

  it("knows Fronleichnam, the Thursday 60 days after Easter, in BW, BY, HE, NW, RP and SL", () => {
    expect(statesWith(date(2026, 6, 4))).toEqual(["BW", "BY", "HE", "NW", "RP", "SL"]);
    expect(statesWith(date(2027, 5, 27))).toEqual(["BW", "BY", "HE", "NW", "RP", "SL"]);
  });

  it("knows Mariä Himmelfahrt in the Saarland only; Bavaria has it in some Gemeinden, which Zettel cannot tell", () => {
    expect(statesWith(date(2026, 8, 15))).toEqual(["SL"]);
  });

  it("knows Allerheiligen in BW, BY, NW, RP and SL", () => {
    expect(statesWith(date(2026, 11, 1))).toEqual(["BW", "BY", "NW", "RP", "SL"]);
  });

  describe("holidays that came later", () => {
    it("has Frauentag in Berlin from 2019 and in Mecklenburg-Vorpommern from 2023", () => {
      expect(statesWith(date(2018, 3, 8))).toEqual([]);
      expect(statesWith(date(2019, 3, 8))).toEqual(["BE"]);
      expect(statesWith(date(2022, 3, 8))).toEqual(["BE"]);
      expect(statesWith(date(2023, 3, 8))).toEqual(["BE", "MV"]);
    });

    it("has Weltkindertag in Thüringen from 2019", () => {
      expect(statesWith(date(2018, 9, 20))).toEqual([]);
      expect(statesWith(date(2019, 9, 20))).toEqual(["TH"]);
    });

    it("has Reformationstag in BB, MV, SN, ST and TH always, and in HB, HH, NI and SH from 2018", () => {
      expect(statesWith(date(2016, 10, 31))).toEqual(["BB", "MV", "SN", "ST", "TH"]);
      expect(statesWith(date(2018, 10, 31))).toEqual(["BB", "HB", "HH", "MV", "NI", "SN", "ST", "SH", "TH"]);
    });
  });

  describe("Buß- und Bettag in Sachsen", () => {
    it("is the Wednesday before 23 November, from the 16th to the 22nd", () => {
      expect(isHoliday(date(2022, 11, 16), "SN")).toBe(true); // 23.11.2022 is a Wednesday
      expect(isHoliday(date(2026, 11, 18), "SN")).toBe(true);
      expect(isHoliday(date(2028, 11, 22), "SN")).toBe(true); // 23.11.2028 is a Thursday
      expect(isHoliday(date(2022, 11, 23), "SN")).toBe(false);
      expect(isHoliday(date(2026, 11, 18), "BY")).toBe(false);
    });
  });
});
