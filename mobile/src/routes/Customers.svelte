<script lang="ts">
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import Input from "$lib/ui/Input.svelte";
  import type { CustomerRow } from "../api";
  import BackLink from "../components/BackLink.svelte";
  import Freshness from "../components/Freshness.svelte";
  import NavRow from "../components/NavRow.svelte";
  import PageTitle from "../components/PageTitle.svelte";
  import RequiresPairing from "../components/RequiresPairing.svelte";
  import { loadWhilePaired, Reading } from "../reading.svelte";

  const customers = new Reading<{ customers: CustomerRow[] }>({ kind: "customers" });
  loadWhilePaired(() => customers);

  let search = $state("");
  const shown = $derived.by(() => {
    const all = customers.data?.customers ?? [];
    const needle = search.trim().toLocaleLowerCase("de-DE");
    if (!needle) return all;
    return all.filter((c) => [c.name, c.number, c.city].some((text) => text?.toLocaleLowerCase("de-DE").includes(needle)));
  });
</script>

<BackLink href="/uebersicht" label="Übersicht" />
<PageTitle title="Kunden" />
<RequiresPairing message="Kunden erscheinen hier, sobald die App mit einem Zettel Server gekoppelt ist.">
  <Freshness reading={customers} />
  {#if customers.data}
    {#if customers.data.customers.length === 0}
      <EmptyState message="Noch keine Kunden." />
    {:else}
      <Input
        bind:value={search}
        type="search"
        placeholder="Name, Nummer oder Ort"
        aria-label="Kunden suchen"
        class="mb-3"
      />
      {#if shown.length === 0}
        <EmptyState variant="no-results" message="Kein Kunde passt zur Suche." />
      {:else}
        <ul class="divide-y rounded-xl bg-surface">
          {#each shown as customer (customer.id)}
            <NavRow
              href={`/uebersicht/kunden/${customer.id}`}
              label={customer.name}
              detail={[customer.number, customer.city].filter(Boolean).join(" · ")}
            />
          {/each}
        </ul>
      {/if}
    {/if}
  {/if}
</RequiresPairing>
