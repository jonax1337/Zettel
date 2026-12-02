<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { link, push } from "svelte-spa-router";
  import {
    deleteRecurringExpense,
    listRecurringExpenses,
    setRecurringExpenseActive,
    type RecurringExpenseListRow,
  } from "$lib/db/recurring-expenses";
  import { centsToEur } from "$lib/utils/money";
  import { formatDate, nowUnix } from "$lib/utils/date";
  import { applySort } from "$lib/utils/sort";
  import {
    Badge,
    Button,
    ConfirmDialog,
    DropdownItem,
    PageHeader,
    QueryBoundary,
    StatusBadge,
    toast,
  } from "$lib/ui";
  import { Plus, Power, PowerOff } from "$lib/brand-icons";
  import { WIDE_ONLY } from "./invoice/list-support";
  import ListEmptyState from "./parts/entity/ListEmptyState.svelte";
  import RowActionsMenu from "./parts/entity/RowActionsMenu.svelte";
  import SearchInput from "./parts/entity/SearchInput.svelte";
  import SortableHeaderRow, { type SortColumn } from "./parts/entity/SortableHeaderRow.svelte";
  import { createDeleteFlow } from "./parts/entity/delete-flow.svelte";
  import { createListSort } from "./parts/entity/list-sort.svelte";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import { RECURRING_INTERVAL_LABEL } from "./parts/entity/recurring";
  import { generateExpenseAndOpen, generatingRecurringExpenseIds } from "./parts/entity/recurring-expense";
  import { RECURRING_STATE, recurringState } from "./parts/entity/status";
  import ExpenseTabs from "./parts/list/ExpenseTabs.svelte";
  import ListSummary from "./parts/list/ListSummary.svelte";
  import ListToolbar from "./parts/list/ListToolbar.svelte";
  import { recurringExpenseSummary } from "./parts/list/list-summary";

  const templates = createQueryState<RecurringExpenseListRow[]>([], listRecurringExpenses);
  $effect(() => {
    templates.reload();
  });

  let search = $state("");

  type SortKey = "name" | "vendor" | "interval" | "total" | "nextDueDate" | "active";
  const sort = createListSort<SortKey>("recurring-expenses", { key: "nextDueDate", dir: "asc" });
  const columns: SortColumn<SortKey>[] = [
    { key: "name", label: "Vorlage", class: "whitespace-nowrap" },
    { key: "vendor", label: "Lieferant", class: "w-full" },
    { key: "interval", label: "Rhythmus", class: `${WIDE_ONLY} whitespace-nowrap` },
    { key: "total", label: "Betrag", class: "text-right whitespace-nowrap" },
    { key: "nextDueDate", label: "Nächste Ausgabe", class: "whitespace-nowrap" },
    { key: "active", label: "Status", class: "whitespace-nowrap" },
  ];
  const matching = $derived.by(() => {
    const query = search.trim().toLowerCase();
    if (!query) return templates.data;
    return templates.data.filter((r) => `${r.name} ${r.vendorName}`.toLowerCase().includes(query));
  });
  const sortedTemplates = $derived(
    applySort(matching, sort.state, {
      name: (r) => r.name,
      vendor: (r) => r.vendorName,
      interval: (r) => r.interval,
      total: (r) => r.totalCent,
      nextDueDate: (r) => r.nextDueDate,
      active: (r) => (r.active ? 1 : 0),
    }),
  );

  // The count in the tabs changes only when a template is deleted.
  let deletions = $state(0);
  async function reloadAfterDelete() {
    await templates.reload();
    deletions++;
  }

  const deletion = createDeleteFlow<RecurringExpenseListRow>({
    remove: (row) => deleteRecurringExpense(row.id),
    entityLabel: "Wiederkehrende Ausgabe",
    reload: reloadAfterDelete,
  });

  function isDue(row: RecurringExpenseListRow): boolean {
    return row.nextDueDate <= nowUnix();
  }

  function editTemplate(row: RecurringExpenseListRow) {
    push(`/recurring-expenses/${row.id}`);
  }

  async function onToggle(row: RecurringExpenseListRow) {
    try {
      await setRecurringExpenseActive(row.id, !row.active);
      await templates.reload();
      toast.success(row.active ? "Wiederkehrende Ausgabe pausiert" : "Wiederkehrende Ausgabe aktiviert");
    } catch (e) {
      toast.error("Fehler", errorMessage(e));
    }
  }
</script>

<PageHeader title="Ausgaben">
  {#snippet actions()}
    <Button href="/recurring-expenses/new">
      <Plus class="size-4" />
      Neue Vorlage
    </Button>
  {/snippet}
</PageHeader>

<ExpenseTabs active="recurring" refreshKey={deletions} />

<p class="mb-4 text-[13px] text-muted-foreground">
  Vorlagen für Miete, Abos und andere regelmäßige Kosten. Die Ausgabe erzeugst du pro Fälligkeit selbst, oder beim
  Zuordnen eines Kontoumsatzes im Bank-Abgleich.
</p>

{#if templates.data.length > 0}
  <ListToolbar>
    <SearchInput bind:value={search} placeholder="Vorlagen durchsuchen" class="min-w-[200px] flex-1 basis-[240px] max-w-[300px]" />
  </ListToolbar>
{/if}

<QueryBoundary query={templates} isEmpty={matching.length === 0}>
  {#snippet empty()}
    <ListEmptyState
      filtered={search.trim() !== ""}
      onResetFilters={() => (search = "")}
      emptyMessage="Noch keine wiederkehrenden Ausgaben angelegt."
      createLabel="Neue Vorlage"
      onCreate={() => push("/recurring-expenses/new")}
    />
  {/snippet}
  <table class="data-list">
    <SortableHeaderRow {sort} {columns} actionsColumn />
    <tbody>
      {#each sortedTemplates as row (row.id)}
        <tr class="cursor-pointer" onclick={() => editTemplate(row)}>
          <td class="whitespace-nowrap">
            <a
              href={`/recurring-expenses/${row.id}`}
              use:link
              onclick={(e) => e.stopPropagation()}
              class="font-semibold hover:underline focus-visible:underline"
              title={row.name}
            >
              {row.name}
            </a>
          </td>
          <td class="w-full text-muted-foreground"><span class="line-clamp-2" title={row.vendorName}>{row.vendorName}</span></td>
          <td class="{WIDE_ONLY} whitespace-nowrap">{RECURRING_INTERVAL_LABEL[row.interval]}</td>
          <td class="text-right whitespace-nowrap tabular-nums">{centsToEur(row.totalCent)}</td>
          <td class="whitespace-nowrap">
            <span class="inline-flex items-center gap-2 tabular-nums">
              {formatDate(row.nextDueDate)}
              {#if row.active && isDue(row)}
                <Badge variant="open">Fällig</Badge>
              {/if}
            </span>
            {#if row.lastGeneratedAt}
              <div class="text-xs text-muted-foreground tabular-nums">zuletzt: {formatDate(row.lastGeneratedAt)}</div>
            {/if}
          </td>
          <td class="whitespace-nowrap">
            <StatusBadge status={recurringState(row.active)} table={RECURRING_STATE} />
          </td>
          <td class="text-right whitespace-nowrap" onclick={(e) => e.stopPropagation()}>
            <div class="inline-flex items-center gap-1">
              {#if row.active && isDue(row)}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={generatingRecurringExpenseIds.has(row.id)}
                  onclick={() => generateExpenseAndOpen(row.id)}
                >
                  Jetzt erzeugen
                </Button>
              {/if}
              <RowActionsMenu onEdit={() => editTemplate(row)} onDelete={() => deletion.ask(row)}>
                {#snippet extraItems()}
                  <DropdownItem onSelect={() => onToggle(row)}>
                    {#if row.active}
                      <PowerOff />
                      Pausieren
                    {:else}
                      <Power />
                      Aktivieren
                    {/if}
                  </DropdownItem>
                {/snippet}
              </RowActionsMenu>
            </div>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
  <ListSummary segments={recurringExpenseSummary(sortedTemplates)} />
</QueryBoundary>

<ConfirmDialog
  bind:open={deletion.open}
  title="Wiederkehrende Ausgabe löschen?"
  description="Die Vorlage wird unwiderruflich entfernt. Bereits erzeugte Ausgaben bleiben bestehen."
  confirmLabel="Löschen"
  destructive
  onConfirm={deletion.confirm}
/>
