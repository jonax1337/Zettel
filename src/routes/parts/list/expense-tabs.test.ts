import { describe, expect, it } from "vitest";
import { expenseTabHref, expenseTabItems } from "./expense-tabs";

describe("expenseTabItems", () => {
  it("links each tab to its screen", () => {
    expect(expenseTabItems(null).map((tab) => tab.href)).toEqual([expenseTabHref("all"), expenseTabHref("recurring")]);
    expect(expenseTabHref("recurring")).toBe("/recurring-expenses");
  });

  it("shows the template count only once it is known", () => {
    expect(expenseTabItems(null).every((tab) => tab.count === undefined)).toBe(true);
    expect(expenseTabItems(3)[1]).toMatchObject({ label: "Wiederkehrende Ausgaben", count: 3 });
    expect(expenseTabItems(0)[1].count).toBe(0);
  });
});
