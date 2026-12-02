<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { link, push } from "svelte-spa-router";
  import {
    getTransactionYears,
    listTransactions,
    type TransactionFilter,
    type TransactionKindGroup,
    type TransactionListRow,
  } from "$lib/db/transactions";
  import {
    isIncoming,
    isTaxKind,
    PAYMENT_METHOD_LABELS,
    TAX_TYPE_LABELS,
    TRANSACTION_KIND_LABELS,
    transactionReference,
  } from "$lib/transactions/rules";
  import { centsToEur } from "$lib/utils/money";
  import { formatDate } from "$lib/utils/date";
  import { Button, PageHeader, QueryBoundary, Segmented, Select, toast } from "$lib/ui";
  import { Plus } from "$lib/brand-icons";
  import { ALL, numberOrAll, WIDE_ONLY, yearFilterItems } from "./invoice/list-support";
  import { createListFilters } from "./parts/entity/list-filters.svelte";
  import ListEmptyState from "./parts/entity/ListEmptyState.svelte";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import SearchInput from "./parts/entity/SearchInput.svelte";
  import ListSummary from "./parts/list/ListSummary.svelte";
  import ListToolbar from "./parts/list/ListToolbar.svelte";
  import TransactionTabs from "./parts/list/TransactionTabs.svelte";
  import { transactionSummary } from "./parts/list/list-summary";

  const NEW_ROUTE = "/transactions/new";

  const filters = createListFilters<{ group: TransactionKindGroup | typeof ALL; year: string; search: string }>(
    "transactions",
    { group: ALL, year: ALL, search: "" },
  );
  const f = filters.values;

  const groupItems: { value: TransactionKindGroup | typeof ALL; label: string }[] = [
    { value: ALL, label: "Alle" },
    { value: "income", label: "Einnahmen" },
    { value: "expense", label: "Ausgaben" },
    { value: "private", label: "Privat" },
    { value: "tax", label: "Steuern" },
  ];

  let years = $state<number[]>([]);
  const yearItems = $derived(yearFilterItems(years));

  const filter = $derived<TransactionFilter>({ group: f.group, year: numberOrAll(f.year), search: f.search });
  const transactions = createQueryState<TransactionListRow[]>([], () => listTransactions(filter));
  $effect(() => {
    transactions.reload();
  });
  $effect(() => {
    getTransactionYears()
      .then((y) => (years = y))
      .catch((e) => toast.error("Jahre konnten nicht geladen werden", errorMessage(e)));
  });

  const summary = $derived(transactionSummary(transactions.data));

  /** What the row is about besides its description: the tax and period, or the category. */
  function detailOf(t: TransactionListRow): string | null {
    if (isTaxKind(t.kind) && t.taxType) {
      const period = t.periodQuarter ? `${t.periodQuarter}. Quartal ${t.periodYear}` : String(t.periodYear);
      return `${TAX_TYPE_LABELS[t.taxType].split(" (")[0]}, ${period}`;
    }
    return t.categoryName ?? t.counterparty;
  }
</script>

<PageHeader title="Vorgänge" subtitle="Geld ohne Rechnung: sonstige Einnahmen und Ausgaben, Privatentnahmen und -einlagen, Steuerzahlungen.">
  {#snippet actions()}
    <Button onclick={() => push(NEW_ROUTE)}>
      <Plus />
      Vorgang erfassen
    </Button>
  {/snippet}
</PageHeader>

<TransactionTabs active="/transactions" />

<ListToolbar>
  <SearchInput
    bind:value={f.search}
    placeholder="Vorgänge durchsuchen"
    class="min-w-[200px] flex-1 basis-[240px] max-w-[300px]"
  />
  <Segmented bind:value={() => f.group, (v) => (f.group = v as typeof f.group)} items={groupItems} ariaLabel="Art" />
  <Select bind:value={f.year} items={yearItems} aria-label="Jahr" class="w-[120px]" />
</ListToolbar>

<QueryBoundary query={transactions} isEmpty={transactions.data.length === 0}>
  {#snippet empty()}
    <ListEmptyState
      filtered={filters.isFiltered}
      onResetFilters={filters.reset}
      filteredMessage="Keine Vorgänge für diese Filter."
      emptyMessage="Noch keine Vorgänge erfasst."
      createLabel="Vorgang erfassen"
      onCreate={() => push(NEW_ROUTE)}
    />
  {/snippet}
  <table class="data-list">
    <thead>
      <tr>
        <th class="whitespace-nowrap">Nr.</th>
        <th class="whitespace-nowrap">Datum</th>
        <th class="whitespace-nowrap">Art</th>
        <th class="w-full">Beschreibung</th>
        <th class="{WIDE_ONLY} whitespace-nowrap">Zahlung</th>
        <th class="text-right whitespace-nowrap">Betrag</th>
      </tr>
    </thead>
    <tbody>
      {#each transactions.data as t (t.id)}
        {@const detail = detailOf(t)}
        <tr class="cursor-pointer" onclick={() => push(`/transactions/${t.id}`)}>
          <td class="font-semibold whitespace-nowrap tabular-nums">
            <a
              href={`/transactions/${t.id}`}
              use:link
              onclick={(ev) => ev.stopPropagation()}
              class="hover:underline focus-visible:underline"
            >
              {transactionReference(t.id)}
            </a>
          </td>
          <td class="text-muted-foreground whitespace-nowrap tabular-nums">{formatDate(t.paidAt)}</td>
          <td class="whitespace-nowrap">{TRANSACTION_KIND_LABELS[t.kind]}</td>
          <td class="w-full">
            <span class="line-clamp-1" title={t.description}>{t.description}</span>
            {#if detail}
              <span class="line-clamp-1 text-[13px] text-muted-foreground">{detail}</span>
            {/if}
          </td>
          <td class="{WIDE_ONLY} text-muted-foreground whitespace-nowrap">{PAYMENT_METHOD_LABELS[t.paymentMethod]}</td>
          <td class="text-right font-semibold whitespace-nowrap tabular-nums">
            {isIncoming(t.kind) ? "+" : "−"}{centsToEur(t.amountCent)}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
  <ListSummary segments={summary} />
</QueryBoundary>
