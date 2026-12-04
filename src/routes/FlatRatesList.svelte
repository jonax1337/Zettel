<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { link, push } from "svelte-spa-router";
  import { getFlatRateYears, listFlatRates, type FlatRateFilter } from "$lib/db/flat-rates";
  import type { FlatRate } from "$lib/db/schema";
  import { FLAT_RATE_TYPE_LABELS, flatRateReference, QUANTITY_UNITS } from "$lib/flat-rates/rules";
  import { centsToEur } from "$lib/utils/money";
  import { formatDate } from "$lib/utils/date";
  import { Button, PageHeader, QueryBoundary, Select, toast } from "$lib/ui";
  import { Plus } from "$lib/brand-icons";
  import { ALL, numberOrAll, WIDE_ONLY, yearFilterItems } from "./invoice/list-support";
  import { pluralize } from "./parts/entity/format";
  import { createListFilters } from "./parts/entity/list-filters.svelte";
  import ListEmptyState from "./parts/entity/ListEmptyState.svelte";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import SearchInput from "./parts/entity/SearchInput.svelte";
  import ListSummary from "./parts/list/ListSummary.svelte";
  import ListToolbar from "./parts/list/ListToolbar.svelte";
  import TransactionTabs from "./parts/list/TransactionTabs.svelte";
  import { flatRateSummary } from "./parts/list/list-summary";

  const NEW_ROUTE = "/flat-rates/new";

  const filters = createListFilters<{ year: string; search: string }>("flat-rates", { year: ALL, search: "" });
  const f = filters.values;

  let years = $state<number[]>([]);
  const yearItems = $derived(yearFilterItems(years));

  const filter = $derived<FlatRateFilter>({ year: numberOrAll(f.year), search: f.search });
  const entries = createQueryState<FlatRate[]>([], () => listFlatRates(filter));
  $effect(() => {
    entries.reload();
  });
  $effect(() => {
    getFlatRateYears()
      .then((y) => (years = y))
      .catch((e) => toast.error("Jahre konnten nicht geladen werden", errorMessage(e)));
  });

  const summary = $derived(flatRateSummary(entries.data));

  function quantityOf(entry: FlatRate): string {
    const unit = QUANTITY_UNITS[entry.type];
    const count = `${entry.quantity} ${pluralize(entry.quantity, unit.one, unit.many)}`;
    return entry.distanceKm ? `${count}, ${entry.distanceKm} km` : count;
  }
</script>

<PageHeader title="Vorgänge" subtitle="Pauschalen ohne Beleg: Homeoffice, Verpflegung, Fahrten, der Firmenwagen und die private Nutzung von Anlagegütern.">
  {#snippet actions()}
    <Button onclick={() => push(NEW_ROUTE)}>
      <Plus />
      Pauschale erfassen
    </Button>
  {/snippet}
</PageHeader>

<TransactionTabs active="/flat-rates" />

<ListToolbar>
  <SearchInput
    bind:value={f.search}
    placeholder="Pauschalen durchsuchen"
    class="min-w-[200px] flex-1 basis-[240px] max-w-[300px]"
  />
  <Select bind:value={f.year} items={yearItems} aria-label="Jahr" class="w-[120px]" />
</ListToolbar>

<QueryBoundary query={entries} isEmpty={entries.data.length === 0}>
  {#snippet empty()}
    <ListEmptyState
      filtered={filters.isFiltered}
      onResetFilters={filters.reset}
      filteredMessage="Keine Pauschalen für diese Filter."
      emptyMessage="Noch keine Pauschalen erfasst."
      createLabel="Pauschale erfassen"
      onCreate={() => push(NEW_ROUTE)}
    />
  {/snippet}
  <table class="data-list">
    <thead>
      <tr>
        <th class="whitespace-nowrap">Nr.</th>
        <th class="whitespace-nowrap">Datum</th>
        <th class="w-full">Art</th>
        <th class="{WIDE_ONLY} whitespace-nowrap">Menge</th>
        <th class="text-right whitespace-nowrap">Betrag</th>
      </tr>
    </thead>
    <tbody>
      {#each entries.data as entry (entry.id)}
        <tr class="cursor-pointer" onclick={() => push(`/flat-rates/${entry.id}`)}>
          <td class="font-semibold whitespace-nowrap tabular-nums">
            <a
              href={`/flat-rates/${entry.id}`}
              use:link
              onclick={(ev) => ev.stopPropagation()}
              class="hover:underline focus-visible:underline"
            >
              {flatRateReference(entry.id)}
            </a>
          </td>
          <td class="text-muted-foreground whitespace-nowrap tabular-nums">{formatDate(entry.entryDate)}</td>
          <td class="w-full">
            <span class="line-clamp-1">{FLAT_RATE_TYPE_LABELS[entry.type]}</span>
            {#if entry.description}
              <span class="line-clamp-1 text-[13px] text-muted-foreground" title={entry.description}>{entry.description}</span>
            {/if}
          </td>
          <td class="{WIDE_ONLY} text-muted-foreground whitespace-nowrap tabular-nums">{quantityOf(entry)}</td>
          <td class="text-right font-semibold whitespace-nowrap tabular-nums">{centsToEur(entry.amountCent)}</td>
        </tr>
      {/each}
    </tbody>
  </table>
  <ListSummary segments={summary} />
</QueryBoundary>
