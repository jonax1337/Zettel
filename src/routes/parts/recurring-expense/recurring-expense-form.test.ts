import { describe, expect, it } from "vitest";
import { emptyItemRow } from "../expense/expense-form";
import {
  emptyRecurringExpenseForm,
  formFromInput,
  inputFromForm,
  validateRecurringExpenseForm,
} from "./recurring-expense-form";

const filled = () => ({
  ...emptyRecurringExpenseForm(),
  name: "Büromiete",
  vendorId: "3",
  items: [emptyItemRow({ description: "Miete", unitPrice: 85_000, vatRate: 19 })],
});

describe("validateRecurringExpenseForm", () => {
  it("accepts a complete form, with or without a payment term", () => {
    expect(validateRecurringExpenseForm(filled())).toEqual({});
    expect(validateRecurringExpenseForm({ ...filled(), paymentTermsDays: "14" })).toEqual({});
  });

  it("asks for a name, a vendor, a first due date and described items", () => {
    const errors = validateRecurringExpenseForm({
      ...emptyRecurringExpenseForm(),
      startDateIso: "",
    });
    expect(Object.keys(errors).sort()).toEqual(["descriptionRows", "items", "name", "startDate", "vendor"]);
    expect(errors.startDate).toBe("Trage die erste Fälligkeit ein.");
  });

  it("only takes whole days for the payment term", () => {
    for (const text of ["-1", "1,5", "abc", "14 Tage"]) {
      expect(validateRecurringExpenseForm({ ...filled(), paymentTermsDays: text }).paymentTermsDays).toBeDefined();
    }
    expect(validateRecurringExpenseForm({ ...filled(), paymentTermsDays: "0" }).paymentTermsDays).toBeUndefined();
  });
});

describe("inputFromForm and formFromInput", () => {
  it("round-trips a template, keeping an empty payment term empty", () => {
    const input = inputFromForm({ ...filled(), notes: "  Vertrag 4711 " }, 3, "/docs/miete.pdf");
    expect(input).toMatchObject({
      name: "Büromiete",
      vendorId: 3,
      interval: "monthly",
      paymentTermsDays: null,
      notes: "Vertrag 4711",
      pdfPath: "/docs/miete.pdf",
      active: true,
    });
    expect(input.items).toEqual([
      expect.objectContaining({ description: "Miete", unitPrice: 85_000, vatRate: 19, quantity: 1 }),
    ]);
    expect(formFromInput(input)).toMatchObject({ vendorId: "3", paymentTermsDays: "", notes: "Vertrag 4711" });
  });

  it("keeps a payment term of zero days apart from none", () => {
    expect(inputFromForm({ ...filled(), paymentTermsDays: "0" }, 3, null).paymentTermsDays).toBe(0);
    expect(formFromInput({ ...inputFromForm(filled(), 3, null), paymentTermsDays: 0 }).paymentTermsDays).toBe("0");
  });
});
