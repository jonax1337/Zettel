<script lang="ts">
  import { link, push } from "svelte-spa-router";
  import { listAssets, type AssetFilter, type AssetRecord, type AssetStatusFilter } from "$lib/db/assets";
  import { bookValueAt } from "$lib/assets/depreciation";
  import { ASSET_GROUP_LABELS, ASSET_METHOD_LABELS, assetReference } from "$lib/assets/rules";
  import { methodShortLabel } from "./parts/asset/asset-form";
  import { centsToEur } from "$lib/utils/money";
  import { formatDate } from "$lib/utils/date";
  import { Button, PageHeader, QueryBoundary, Select } from "$lib/ui";
  import { Plus } from "$lib/brand-icons";
  import { WIDE_ONLY } from "./invoice/list-support";
  import { createListFilters } from "./parts/entity/list-filters.svelte";
  import ListEmptyState from "./parts/entity/ListEmptyState.svelte";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import SearchInput from "./parts/entity/SearchInput.svelte";
  import ListSummary from "./parts/list/ListSummary.svelte";
  import ListToolbar from "./parts/list/ListToolbar.svelte";
  import { assetSummary } from "./parts/list/list-summary";

  const NEW_ROUTE = "/assets/new";
  const year = new Date().getFullYear();

  const statusItems = [
    { value: "held", label: "Im Bestand" },
    { value: "disposed", label: "Ausgeschieden" },
    { value: "all", label: "Alle" },
  ];

  const filters = createListFilters<{ status: string; search: string }>("assets", { status: "held", search: "" });
  const f = filters.values;

  const filter = $derived<AssetFilter>({ status: f.status as AssetStatusFilter, search: f.search });
  const assets = createQueryState<AssetRecord[]>([], () => listAssets(filter));
  $effect(() => {
    assets.reload();
  });

  const summary = $derived(assetSummary(assets.data, year));
</script>

<PageHeader title="Anlagen" subtitle="Das Anlageverzeichnis: abnutzbare Anschaffungen, ihre AfA und ihr Abgang.">
  {#snippet actions()}
    <Button onclick={() => push(NEW_ROUTE)}>
      <Plus />
      Anlagegut erfassen
    </Button>
  {/snippet}
</PageHeader>

<ListToolbar>
  <SearchInput
    bind:value={f.search}
    placeholder="Anlagen durchsuchen"
    class="min-w-[200px] flex-1 basis-[240px] max-w-[300px]"
  />
  <Select bind:value={f.status} items={statusItems} aria-label="Bestand" class="w-[160px]" />
</ListToolbar>

<QueryBoundary query={assets} isEmpty={assets.data.length === 0}>
  {#snippet empty()}
    <ListEmptyState
      filtered={filters.isFiltered}
      onResetFilters={filters.reset}
      filteredMessage="Keine Anlagegüter für diese Filter."
      emptyMessage="Noch keine Anlagegüter erfasst. Kaufst du etwas, das länger als ein Jahr hält und mehr als 800 € kostet, gehört es hierher."
      createLabel="Anlagegut erfassen"
      onCreate={() => push(NEW_ROUTE)}
    />
  {/snippet}
  <table class="data-list">
    <thead>
      <tr>
        <th class="whitespace-nowrap">Nr.</th>
        <th class="whitespace-nowrap">Angeschafft</th>
        <th class="w-full">Bezeichnung</th>
        <th class="{WIDE_ONLY} whitespace-nowrap">Abschreibung</th>
        <th class="text-right whitespace-nowrap">Kosten</th>
        <th class="text-right whitespace-nowrap">Buchwert Ende {year}</th>
      </tr>
    </thead>
    <tbody>
      {#each assets.data as asset (asset.id)}
        <tr class="cursor-pointer" onclick={() => push(`/assets/${asset.id}`)}>
          <td class="font-semibold whitespace-nowrap tabular-nums">
            <a
              href={`/assets/${asset.id}`}
              use:link
              onclick={(ev) => ev.stopPropagation()}
              class="hover:underline focus-visible:underline"
            >
              {assetReference(asset.id)}
            </a>
          </td>
          <td class="text-muted-foreground whitespace-nowrap tabular-nums">{formatDate(asset.acquiredOn)}</td>
          <td class="w-full">
            <span class="line-clamp-1">{asset.name}</span>
            <span class="line-clamp-1 text-[13px] text-muted-foreground">
              {ASSET_GROUP_LABELS[asset.group]}{asset.disposedOn !== null ? ` · ausgeschieden am ${formatDate(asset.disposedOn)}` : ""}
            </span>
          </td>
          <td class="{WIDE_ONLY} text-muted-foreground whitespace-nowrap" title={ASSET_METHOD_LABELS[asset.method]}>
            {methodShortLabel(asset)}
          </td>
          <td class="text-right whitespace-nowrap tabular-nums">{centsToEur(asset.costCent)}</td>
          <td class="text-right font-semibold whitespace-nowrap tabular-nums">{centsToEur(bookValueAt(asset, year))}</td>
        </tr>
      {/each}
    </tbody>
  </table>
  <ListSummary segments={summary} />
</QueryBoundary>
