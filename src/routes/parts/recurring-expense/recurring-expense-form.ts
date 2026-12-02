import type { RecurringExpenseFormInput } from "$lib/db/recurring-expenses";
import type { RecurringInterval } from "$lib/db/schema";
import { fromIsoDate, nowUnix, toIsoDate } from "$lib/utils/date";
import { emptyItemRow, itemInputFromRow, itemRowFromStored, type ExpenseFormState } from "../expense/expense-form";
import { validateExpenseForm, type ExpenseFormErrors } from "../expense/form-validation";

export type RecurringExpenseFormState = Pick<
  ExpenseFormState,
  "vendorId" | "notes" | "reverseChargeType" | "supplyKind" | "items"
> & {
  name: string;
  interval: RecurringInterval;
  startDateIso: string;
  /** Whole days as typed; empty leaves the generated expenses without a due date. */
  paymentTermsDays: string;
  active: boolean;
};

export type RecurringExpenseFormErrors = Omit<ExpenseFormErrors, "issueDate"> & {
  name?: string;
  startDate?: string;
  paymentTermsDays?: string;
};

const WHOLE_DAYS = /^\d+$/;

export function emptyRecurringExpenseForm(): RecurringExpenseFormState {
  return {
    name: "",
    vendorId: "",
    interval: "monthly",
    startDateIso: toIsoDate(nowUnix()),
    paymentTermsDays: "",
    notes: "",
    reverseChargeType: "none",
    supplyKind: "services",
    active: true,
    items: [emptyItemRow()],
  };
}

export function formFromInput(input: RecurringExpenseFormInput): RecurringExpenseFormState {
  return {
    name: input.name,
    vendorId: String(input.vendorId),
    interval: input.interval,
    startDateIso: toIsoDate(input.startDate),
    paymentTermsDays: input.paymentTermsDays === null ? "" : String(input.paymentTermsDays),
    notes: input.notes ?? "",
    reverseChargeType: input.reverseChargeType,
    supplyKind: input.supplyKind,
    active: input.active,
    items: input.items.map((item) => itemRowFromStored({ ...item, categoryId: item.categoryId ?? null })),
  };
}

/** Messages sit next to their field; the item and vendor rules are those of the expense form. */
export function validateRecurringExpenseForm(
  form: Pick<RecurringExpenseFormState, "name" | "vendorId" | "startDateIso" | "paymentTermsDays" | "items">,
): RecurringExpenseFormErrors {
  const { issueDate: missingStart, ...errors } = validateExpenseForm({
    vendorId: form.vendorId,
    issueDateIso: form.startDateIso,
    items: form.items,
  });
  const result: RecurringExpenseFormErrors = { ...errors };
  if (!form.name.trim()) result.name = "Gib der Vorlage eine Bezeichnung.";
  if (missingStart) result.startDate = "Trage die erste Fälligkeit ein.";
  const days = form.paymentTermsDays.trim();
  if (days !== "" && !WHOLE_DAYS.test(days)) {
    result.paymentTermsDays = "Trage ganze Tage ab 0 ein oder lass das Feld leer.";
  }
  return result;
}

/** The form must be valid: `vendorId` is the parsed vendor selection. */
export function inputFromForm(
  form: RecurringExpenseFormState,
  vendorId: number,
  pdfPath: string | null,
): RecurringExpenseFormInput {
  const days = form.paymentTermsDays.trim();
  return {
    name: form.name.trim(),
    vendorId,
    interval: form.interval,
    startDate: fromIsoDate(form.startDateIso),
    paymentTermsDays: days === "" ? null : Number(days),
    reverseChargeType: form.reverseChargeType,
    supplyKind: form.supplyKind,
    notes: form.notes.trim() || null,
    pdfPath,
    active: form.active,
    items: form.items.map(itemInputFromRow),
  };
}
