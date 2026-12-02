import { errorMessage } from "$lib/utils/error-message";
import { push } from "svelte-spa-router";
import { SvelteSet } from "svelte/reactivity";
import { toast } from "$lib/ui";
import { generateExpenseFromRecurring } from "$lib/db/recurring-expenses";

/** Templates with an expense being generated; buttons disable on membership so a double click cannot book twice. */
export const generatingRecurringExpenseIds = new SvelteSet<number>();

export async function generateExpenseAndOpen(recurringExpenseId: number): Promise<void> {
  if (generatingRecurringExpenseIds.has(recurringExpenseId)) return;
  generatingRecurringExpenseIds.add(recurringExpenseId);
  try {
    const expenseId = await generateExpenseFromRecurring(recurringExpenseId);
    toast.success("Ausgabe erzeugt");
    push(`/expenses/${expenseId}`);
  } catch (e) {
    toast.error("Erzeugen fehlgeschlagen", errorMessage(e));
  } finally {
    generatingRecurringExpenseIds.delete(recurringExpenseId);
  }
}
