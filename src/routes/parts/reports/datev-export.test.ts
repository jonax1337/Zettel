import { describe, expect, it } from "vitest";
import type { ExpenseCategory } from "$lib/db/schema";
import { fromIsoDate } from "$lib/utils/date";
import {
  describeExportCounts,
  endOfDayUnix,
  fiscalYearStart,
  resolveItemAccounts,
  resolveReverseChargeItemAccounts,
} from "./datev-export";

const hosting = {
  id: 1,
  name: "Hosting",
  datevAccountSkr03: "4930",
  datevAccountSkr04: "6805",
} as ExpenseCategory;
const withoutAccount = {
  id: 2,
  name: "Sonstiges",
  datevAccountSkr03: null,
  datevAccountSkr04: null,
} as ExpenseCategory;
const categories = new Map([hosting, withoutAccount].map((c) => [c.id, c]));

describe("fiscalYearStart", () => {
  it("is January 1st of the year the range starts in, not of the current year", () => {
    const start = fiscalYearStart(fromIsoDate("2024-07-15"));
    expect([start.getFullYear(), start.getMonth(), start.getDate()]).toEqual([2024, 0, 1]);
  });

  it("stays in the same year on December 31st", () => {
    expect(fiscalYearStart(fromIsoDate("2025-12-31")).getFullYear()).toBe(2025);
  });
});

describe("endOfDayUnix", () => {
  it("ends on 23:59:59 of the same local day, also on days with a DST switch", () => {
    for (const iso of ["2026-01-15", "2026-03-29", "2026-10-25"]) {
      const end = new Date(endOfDayUnix(fromIsoDate(iso)) * 1000);
      const [year, month, day] = iso.split("-").map(Number);
      expect([end.getFullYear(), end.getMonth() + 1, end.getDate()]).toEqual([year, month, day]);
      expect([end.getHours(), end.getMinutes(), end.getSeconds()]).toEqual([23, 59, 59]);
    }
  });
});

describe("resolveItemAccounts", () => {
  it("takes the account of the category for the chosen SKR", () => {
    const [item] = resolveItemAccounts([{ categoryId: 1, datevAccount: null }], categories, "SKR03");
    expect(item.datevAccount).toBe("4930");
    const [skr04] = resolveItemAccounts([{ categoryId: 1, datevAccount: null }], categories, "SKR04");
    expect(skr04.datevAccount).toBe("6805");
  });

  it("keeps an explicitly entered account", () => {
    const [item] = resolveItemAccounts([{ categoryId: 1, datevAccount: "4999" }], categories, "SKR04");
    expect(item.datevAccount).toBe("4999");
  });

  it("replaces the SKR03 account that older versions stored as a hint when exporting SKR04", () => {
    const [item] = resolveItemAccounts([{ categoryId: 1, datevAccount: "4930" }], categories, "SKR04");
    expect(item.datevAccount).toBe("6805");
  });

  it("keeps the stored SKR03 account of the category when exporting SKR03", () => {
    const [item] = resolveItemAccounts([{ categoryId: 1, datevAccount: "4930" }], categories, "SKR03");
    expect(item.datevAccount).toBe("4930");
  });

  it("keeps an SKR03 account that belongs to another category when exporting SKR04", () => {
    const [item] = resolveItemAccounts([{ categoryId: 1, datevAccount: "4910" }], categories, "SKR04");
    expect(item.datevAccount).toBe("4910");
  });

  it("keeps a stale-looking account on an item without a category", () => {
    const [item] = resolveItemAccounts([{ categoryId: null, datevAccount: "4930" }], categories, "SKR04");
    expect(item.datevAccount).toBe("4930");
  });

  it("leaves items without a category or with an unknown category alone", () => {
    const items = [
      { categoryId: null, datevAccount: null },
      { categoryId: 99, datevAccount: null },
    ];
    expect(resolveItemAccounts(items, categories, "SKR03")).toEqual(items.map((item) => ({ ...item, euerKz: null })));
  });

  it("keeps the account empty when the category has none for this SKR", () => {
    const [item] = resolveItemAccounts([{ categoryId: 2, datevAccount: null }], categories, "SKR03");
    expect(item.datevAccount).toBeNull();
  });

  it("does not touch the passed items", () => {
    const original = { categoryId: 1, datevAccount: null };
    resolveItemAccounts([original], categories, "SKR03");
    expect(original.datevAccount).toBeNull();
  });
});

describe("resolveReverseChargeItemAccounts", () => {
  it("takes the Kennzahl of the category but not its account", () => {
    const software = { id: 3, name: "Software", datevAccountSkr03: "4806", datevAccountSkr04: "6815", euerKz: "229" } as ExpenseCategory;
    const [item] = resolveReverseChargeItemAccounts([{ categoryId: 3, datevAccount: null }], new Map([[3, software]]), "SKR03");
    expect(item).toEqual({ categoryId: 3, datevAccount: null, euerKz: "229" });
  });

  it("keeps an account entered on the item", () => {
    const [item] = resolveReverseChargeItemAccounts([{ categoryId: 1, datevAccount: "4999" }], categories, "SKR03");
    expect(item.datevAccount).toBe("4999");
  });

  it("drops an account that equals the account of the category, in either SKR", () => {
    const items = [{ categoryId: 1, datevAccount: "4930" }];
    expect(resolveReverseChargeItemAccounts(items, categories, "SKR03")[0].datevAccount).toBeNull();
    expect(resolveReverseChargeItemAccounts(items, categories, "SKR04")[0].datevAccount).toBeNull();
    expect(resolveReverseChargeItemAccounts([{ categoryId: 1, datevAccount: "6805" }], categories, "SKR04")[0].datevAccount).toBeNull();
  });

  it("keeps the account of an item without a category", () => {
    const [item] = resolveReverseChargeItemAccounts([{ categoryId: null, datevAccount: "4930" }], categories, "SKR03");
    expect(item).toEqual({ categoryId: null, datevAccount: "4930", euerKz: null });
  });
});

describe("describeExportCounts", () => {
  it("names both document kinds with the right plural", () => {
    expect(describeExportCounts(1, 2)).toBe("1 Rechnung + 2 Ausgaben");
    expect(describeExportCounts(3, 1)).toBe("3 Rechnungen + 1 Ausgabe");
  });

  it("omits a kind without documents", () => {
    expect(describeExportCounts(2, 0)).toBe("2 Rechnungen");
    expect(describeExportCounts(0, 1)).toBe("1 Ausgabe");
  });

  it("names Vorgänge as a third kind", () => {
    expect(describeExportCounts(1, 0, 3)).toBe("1 Rechnung + 3 Vorgänge");
    expect(describeExportCounts(0, 0, 1)).toBe("1 Vorgang");
  });
});
describe("withAssetAccount", () => {
  const items = [
    { datevAccount: "0490", euerKz: "AV" },
    { datevAccount: "4930", euerKz: "229" },
  ];

  it("books the asset positions of an expense with one asset on its account", async () => {
    const { withAssetAccount } = await import("./datev-export");
    const { SKR03, SKR04 } = await import("$lib/export/datev");
    const car = [{ group: "vehicle" as const, method: "linear" as const }];
    expect(withAssetAccount(items, car, SKR03).map((i) => i.datevAccount)).toEqual(["0320", "4930"]);
    expect(withAssetAccount(items, car, SKR04).map((i) => i.datevAccount)).toEqual(["0520", "4930"]);
  });

  it("keeps the category account with several assets", async () => {
    const { withAssetAccount } = await import("./datev-export");
    const { SKR03 } = await import("$lib/export/datev");
    const two = [
      { group: "vehicle" as const, method: "linear" as const },
      { group: "office" as const, method: "linear" as const },
    ];
    expect(withAssetAccount(items, two, SKR03)).toEqual(items);
  });
});

describe("describeExportCounts with assets", () => {
  it("names the assets last", async () => {
    const { describeExportCounts } = await import("./datev-export");
    expect(describeExportCounts(1, 0, 0, 0, 2)).toBe("1 Rechnung + 2 Anlagegüter");
    expect(describeExportCounts(0, 1, 0, 0, 0, 2)).toBe("1 Ausgabe + 2 Skonti");
  });
});
