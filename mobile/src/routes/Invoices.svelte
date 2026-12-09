<script lang="ts">
  import { replace } from "svelte-spa-router";
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import Segmented from "$lib/ui/Segmented.svelte";
  import type { Invoice, InvoiceFilter } from "../api";
  import BackLink from "../components/BackLink.svelte";
  import Freshness from "../components/Freshness.svelte";
  import InvoiceRow from "../components/InvoiceRow.svelte";
  import PageTitle from "../components/PageTitle.svelte";
  import RequiresPairing from "../components/RequiresPairing.svelte";
  import { loadWhilePaired, Reading } from "../reading.svelte";

  type Props = { params: { filter: string } };

  let { params }: Props = $props();

  /** The address names the filter in German; the API in English. */
  const FILTER_BY_SLUG: Record<string, InvoiceFilter> = { offen: "open", ueberfaellig: "overdue" };
  const ITEMS = [
    { value: "offen", label: "Offen" },
    { value: "ueberfaellig", label: "Überfällig" },
  ];
  const EMPTY: Record<InvoiceFilter, string> = {
    open: "Keine offenen Rechnungen.",
    overdue: "Keine überfälligen Rechnungen.",
  };

  const filter = $derived(FILTER_BY_SLUG[params.filter] ?? "open");
  const readings: Record<InvoiceFilter, Reading<{ invoices: Invoice[] }>> = {
    open: new Reading({ kind: "invoices", filter: "open" }),
    overdue: new Reading({ kind: "invoices", filter: "overdue" }),
  };
  const current = $derived(readings[filter]);
  loadWhilePaired(() => current);

  let slug = $derived(params.filter in FILTER_BY_SLUG ? params.filter : "offen");
  $effect(() => {
    if (slug !== params.filter) void replace(`/uebersicht/rechnungen/${slug}`);
  });
</script>

<BackLink href="/uebersicht" label="Übersicht" />
<PageTitle title="Rechnungen" />
<RequiresPairing message="Offene Rechnungen erscheinen hier, sobald die App mit einem Zettel Server gekoppelt ist.">
  <div class="mb-3">
    <Segmented bind:value={slug} items={ITEMS} ariaLabel="Rechnungen" />
  </div>
  <Freshness reading={current} />
  {#if current.data}
    {#if current.data.invoices.length === 0}
      <EmptyState message={EMPTY[filter]} />
    {:else}
      <ul class="divide-y rounded-xl bg-surface">
        {#each current.data.invoices as invoice (invoice.id)}
          <InvoiceRow {invoice} />
        {/each}
      </ul>
    {/if}
  {/if}
</RequiresPairing>
