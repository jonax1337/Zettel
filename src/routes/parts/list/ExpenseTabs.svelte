<script lang="ts">
  import { listRecurringExpenses } from "$lib/db/recurring-expenses";
  import { Tabs } from "$lib/ui";
  import { createQueryState } from "../entity/query-state.svelte";
  import { expenseTabHref, expenseTabItems, type ExpenseTab } from "./expense-tabs";

  type Props = {
    active: ExpenseTab;
    /** The count loads on mount and again whenever this value changes, e.g. after a deletion. */
    refreshKey?: number;
  };
  let { active, refreshKey }: Props = $props();

  const count = createQueryState<number | null>(null, async () => (await listRecurringExpenses()).length);

  $effect(() => {
    void refreshKey;
    count.reload();
  });
</script>

<Tabs items={expenseTabItems(count.data)} active={expenseTabHref(active)} ariaLabel="Ausgaben" />
