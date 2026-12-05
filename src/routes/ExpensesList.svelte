<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { link, push } from "svelte-spa-router";
  import {
    deleteExpense,
    getExpenseYears,
    listExpenseListCategories,
    listExpenses,
    markExpensePaid,
    type ExpenseFilter,
    type ExpenseListRow,
  } from "$lib/db/expenses";
  import type { ExpenseStatus, Vendor } from "$lib/db/schema";
  import { listVendors } from "$lib/db/queries";
  import { centsToEur } from "$lib/utils/money";
  import { formatDate, fromIsoDate, nowUnix, toIsoDate } from "$lib/utils/date";
  import { applySort } from "$lib/utils/sort";
  import {
    Button,
    Checkbox,
    BulkActionBar,
    ConfirmDialog,
    toast,
    PageHeader,
    QueryBoundary,
    Select,
    StatusBadge,
  } from "$lib/ui";
  import { Plus, CheckCircle2, Trash2 } from "$lib/brand-icons";
  import DateConfirmDialog from "./invoice/DateConfirmDialog.svelte";
  import { paidDateWarning } from "./invoice/date-warnings";
  import DocumentListFilters from "./invoice/DocumentListFilters.svelte";
  import { createRowSelection } from "./invoice/list-selection.svelte";
  import { ALL, EXTRA_WIDE_ONLY, WIDE_ONLY, numberOrAll, statusFilterItems } from "./invoice/list-support";
  import { pluralize } from "./parts/entity/format";
  import { createListFilters } from "./parts/entity/list-filters.svelte";
  import ListEmptyState from "./parts/entity/ListEmptyState.svelte";
  import { createListSort } from "./parts/entity/list-sort.svelte";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import SortableHeaderRow, { type SortColumn } from "./parts/entity/SortableHeaderRow.svelte";
  import ExpenseTabs from "./parts/list/ExpenseTabs.svelte";
  import ListSummary from "./parts/list/ListSummary.svelte";
  import { expenseSummary } from "./parts/list/list-summary";
  import { EXPENSE_STATUS, EXPENSE_STATUS_FILTER_ORDER } from "./parts/expense/expense-status";
  import ReceiptDropZone from "./parts/expense/ReceiptDropZone.svelte";
  import InboxReceipts from "./parts/expense/InboxReceipts.svelte";
  import { setPendingImport } from "./parts/expense/pending-import";
  import {
    addToInbox,
    inboxContains,
    listInbox,
    setAsideInboxFile,
    type InboxFile,
  } from "$lib/inbox";
  import { openInboxFolder } from "$lib/device/data-set";
  import { onMount } from "svelte";

  const VENDOR_COUNTERPARTY = { label: "Lieferant", allLabel: "Alle Lieferanten" };

  let vendors = $state<Vendor[]>([]);
  let years = $state<number[]>([]);
  let categories = $state<string[]>([]);

  const filters = createListFilters<{
    status: ExpenseStatus | typeof ALL;
    year: string;
    vendorId: string;
    category: string;
    search: string;
  }>("expenses", { status: ALL, year: ALL, vendorId: ALL, category: ALL, search: "" });
  const f = filters.values;

  const filter = $derived<ExpenseFilter>({
    status: f.status,
    year: numberOrAll(f.year),
    vendorId: numberOrAll(f.vendorId),
    category: f.category,
    search: f.search,
  });
  const categoryItems = $derived([
    { value: ALL, label: "Alle Kategorien" },
    // A free-text category named like the sentinel could not be told apart from it.
    ...categories.filter((category) => category !== ALL).map((category) => ({ value: category, label: category })),
  ]);

  const expenses = createQueryState<ExpenseListRow[]>([], () => listExpenses(filter));
  $effect(() => {
    expenses.reload();
  });

  $effect(() => {
    listVendors()
      .then((v) => (vendors = v))
      .catch((e) => toast.error("Lieferanten konnten nicht geladen werden", errorMessage(e)));
    getExpenseYears()
      .then((y) => (years = y))
      .catch((e) => toast.error("Jahre konnten nicht geladen werden", errorMessage(e)));
    listExpenseListCategories()
      .then((listed) => {
        categories = listed;
        // A remembered category may be gone by now; it would filter the list to nothing without a way to see why.
        if (f.category !== ALL && !listed.includes(f.category)) f.category = ALL;
      })
      .catch((e) => toast.error("Kategorien konnten nicht geladen werden", errorMessage(e)));
  });

  const statusItems = statusFilterItems(EXPENSE_STATUS, EXPENSE_STATUS_FILTER_ORDER);

  let inboxFiles = $state<InboxFile[]>([]);

  let inboxUnreadable = false;

  async function reloadInbox() {
    try {
      inboxFiles = await listInbox();
      inboxUnreadable = false;
    } catch (e) {
      // Read again on every focus: one message per outage, not one per window switch.
      if (!inboxUnreadable) toast.error("Eingangsordner konnte nicht gelesen werden", errorMessage(e));
      inboxUnreadable = true;
    }
  }

  // Receipts arrive in the folder from outside (a synced phone folder), so it is read again on return to the window.
  onMount(() => {
    void reloadInbox();
    const onFocus = () => void reloadInbox();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  });

  function captureReceipt(path: string, fromInbox: boolean) {
    setPendingImport({ path, fromInbox });
    push("/expenses/new");
  }

  async function onReceiptFiles(paths: string[]) {
    if (paths.length === 1) {
      // A file of unknown origin stays in the Eingang folder; nothing is deleted on a guess.
      captureReceipt(paths[0], await inboxContains(paths[0]).catch(() => false));
      return;
    }
    try {
      const parked = await addToInbox(paths);
      if (parked.length > 0) {
        toast.success(`${parked.length} ${pluralize(parked.length, "Beleg wartet", "Belege warten")} unter „Zu erfassen“`);
      }
    } catch (e) {
      toast.error("Belege nicht übernommen", errorMessage(e));
    }
    await reloadInbox();
  }

  async function setAside(file: InboxFile) {
    try {
      await setAsideInboxFile(file.path);
      toast.success("Aussortiert", `„${file.name}" liegt jetzt im Ordner Eingang/Aussortiert.`);
    } catch (e) {
      toast.error("Aussortieren fehlgeschlagen", errorMessage(e));
    }
    await reloadInbox();
  }

  async function openFolder() {
    try {
      await openInboxFolder();
    } catch (e) {
      toast.error("Eingangsordner konnte nicht geöffnet werden", errorMessage(e));
    }
  }

  type SortKey = "internalNumber" | "number" | "issueDate" | "vendor" | "category" | "total" | "status" | "dueDate";
  const sort = createListSort<SortKey>("expenses", { key: "issueDate", dir: "desc" });
  const columns: SortColumn<SortKey>[] = [
    { key: "internalNumber", label: "Interne Nr.", class: "whitespace-nowrap" },
    { key: "vendor", label: "Lieferant", class: "w-full" },
    { key: "category", label: "Kategorie", class: `${WIDE_ONLY} whitespace-nowrap` },
    { key: "number", label: "Beleg-Nr.", class: `${EXTRA_WIDE_ONLY} whitespace-nowrap` },
    { key: "issueDate", label: "Datum", class: "whitespace-nowrap" },
    { key: "dueDate", label: "Fällig", class: `${EXTRA_WIDE_ONLY} whitespace-nowrap` },
    { key: "status", label: "Status", class: "whitespace-nowrap" },
    { key: "total", label: "Brutto", align: "right", class: "text-right whitespace-nowrap" },
  ];
  const sortedExpenses = $derived(
    applySort(expenses.data, sort.state, {
      internalNumber: (r) => r.internalNumber,
      number: (r) => r.number,
      issueDate: (r) => r.issueDate,
      vendor: (r) => r.vendorName,
      category: (r) => r.mainCategory,
      total: (r) => r.total,
      status: (r) => r.status,
      dueDate: (r) => r.dueDate,
    }),
  );

  const summary = $derived(expenseSummary(sortedExpenses));

  const selection = createRowSelection(() => sortedExpenses);
  let bulkDeleteConfirmOpen = $state(false);
  let paidDialogOpen = $state(false);
  let paidDate = $state(toIsoDate(nowUnix()));

  const canBulkMarkPaid = $derived(
    selection.selected.length > 0 && selection.selected.every((e) => e.status === "open" || e.status === "partial"),
  );
  const canBulkDelete = $derived(
    selection.selected.length > 0 &&
      selection.selected.every((e) => e.status === "draft" || e.status === "cancelled"),
  );
  const selectionLabel = $derived(
    pluralize(selection.selected.length, "Ausgabe", "Ausgaben"),
  );
  const paidWarning = $derived.by(() => {
    if (!paidDate || selection.selected.length === 0) return null;
    const latestIssueDate = Math.max(...selection.selected.map((e) => e.issueDate));
    return paidDateWarning(fromIsoDate(paidDate), { sentAt: null, issueDate: latestIssueDate }, nowUnix());
  });

  function openPaidDialog() {
    paidDate = toIsoDate(nowUnix());
    paidDialogOpen = true;
  }

  async function confirmBulkPaid() {
    const paidAt = fromIsoDate(paidDate);
    paidDialogOpen = false;
    await selection.runBulk("als bezahlt markiert", (id) => markExpensePaid(id, paidAt), expenses.reload);
  }

  async function confirmBulkDelete() {
    bulkDeleteConfirmOpen = false;
    await selection.runBulk("gelöscht", deleteExpense, expenses.reload);
  }
</script>

<PageHeader title="Ausgaben">
  {#snippet actions()}
    <Button variant="outline" onclick={openFolder}>Eingangsordner</Button>
    <Button onclick={() => push("/expenses/new")}>
      <Plus />
      Ausgabe erfassen
    </Button>
  {/snippet}
</PageHeader>

<ExpenseTabs active="all" />

<ReceiptDropZone
  importing={false}
  class="mb-5"
  onFiles={onReceiptFiles}
  hint="PDF, E-Rechnung (XML) oder Foto. Mehrere Dateien und alles aus dem Eingangsordner warten unter „Zu erfassen“."
/>

<InboxReceipts
  files={inboxFiles}
  onCapture={(file) => captureReceipt(file.path, true)}
  onSetAside={setAside}
/>

<DocumentListFilters
  bind:status={f.status}
  {statusItems}
  bind:year={f.year}
  bind:customerId={f.vendorId}
  bind:search={f.search}
  {years}
  customers={vendors}
  counterparty={VENDOR_COUNTERPARTY}
>
  <Select bind:value={f.category} items={categoryItems} aria-label="Kategorie" class="w-[160px]" />
</DocumentListFilters>

<QueryBoundary query={expenses} isEmpty={expenses.data.length === 0}>
  {#snippet empty()}
    <ListEmptyState
      filtered={filters.isFiltered}
      onResetFilters={filters.reset}
      filteredMessage="Keine Ausgaben für diese Filter."
      emptyMessage="Noch keine Ausgaben erfasst."
      createLabel="Ausgabe erfassen"
      onCreate={() => push("/expenses/new")}
    />
  {/snippet}
  <table class="data-list">
    <SortableHeaderRow {sort} {columns} {selection} />
    <tbody>
      {#each sortedExpenses as e (e.id)}
        <tr class="cursor-pointer" onclick={() => push(`/expenses/${e.id}`)}>
          <td onclick={(ev) => ev.stopPropagation()}>
            <Checkbox
              checked={selection.isSelected(e.id)}
              onCheckedChange={() => selection.toggle(e.id)}
              aria-label={`Ausgabe ${e.internalNumber} auswählen`}
            />
          </td>
          <td class="font-semibold whitespace-nowrap tabular-nums">
            <a
              href={`/expenses/${e.id}`}
              use:link
              onclick={(ev) => ev.stopPropagation()}
              class="hover:underline focus-visible:underline"
            >
              {e.internalNumber}
            </a>
          </td>
          <td class="w-full"><span class="line-clamp-2" title={e.vendorName}>{e.vendorName}</span></td>
          <td class="{WIDE_ONLY} text-muted-foreground whitespace-nowrap">
            {#if e.mainCategory}
              {e.mainCategory}{#if e.extraCategoryCount > 0}<span class="ml-1 tabular-nums">+{e.extraCategoryCount}</span>{/if}
            {:else}
              –
            {/if}
          </td>
          <td class="{EXTRA_WIDE_ONLY} text-muted-foreground whitespace-nowrap tabular-nums">{e.number ?? "–"}</td>
          <td class="text-muted-foreground whitespace-nowrap tabular-nums">{formatDate(e.issueDate)}</td>
          <td class="{EXTRA_WIDE_ONLY} text-muted-foreground whitespace-nowrap tabular-nums">
            {e.dueDate ? formatDate(e.dueDate) : "–"}
          </td>
          <td class="whitespace-nowrap"><StatusBadge status={e.status} table={EXPENSE_STATUS} /></td>
          <td class="text-right font-semibold whitespace-nowrap tabular-nums">{centsToEur(e.total)}</td>
        </tr>
      {/each}
    </tbody>
  </table>
  <ListSummary segments={summary} />
</QueryBoundary>

<BulkActionBar count={selection.selected.length} label={selectionLabel} onClear={selection.clear}>
  {#if canBulkMarkPaid}
    <Button size="sm" variant="outline" onclick={openPaidDialog} disabled={selection.busy}>
      <CheckCircle2 class="size-3.5" />
      Als bezahlt
    </Button>
  {/if}
  {#if canBulkDelete}
    <Button size="sm" variant="destructive" onclick={() => (bulkDeleteConfirmOpen = true)} disabled={selection.busy}>
      <Trash2 class="size-3.5" />
      Löschen
    </Button>
  {/if}
</BulkActionBar>

<DateConfirmDialog
  bind:open={paidDialogOpen}
  bind:date={paidDate}
  title="Als bezahlt markieren"
  description="{selection.selected.length} {selectionLabel} werden mit diesem Zahldatum als bezahlt markiert; was offen ist, wird als eine Zahlung erfasst."
  dateInputId="expense-paid-date"
  dateLabel="Zahldatum"
  hint="Standard ist heute. Bei Nacherfassung das echte Zahldatum eintragen."
  confirmLabel="Bestätigen"
  warning={paidWarning}
  onConfirm={confirmBulkPaid}
/>

<ConfirmDialog
  bind:open={bulkDeleteConfirmOpen}
  title="{selection.selected.length} {selectionLabel} löschen?"
  description="Nur Entwürfe und stornierte Belege werden gelöscht. Offene und bezahlte bleiben unangetastet."
  confirmLabel="Löschen"
  destructive
  onConfirm={confirmBulkDelete}
/>
