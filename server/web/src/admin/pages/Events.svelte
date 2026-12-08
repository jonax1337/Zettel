<script lang="ts">
  import { onMount } from "svelte";
  import { RefreshCw } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import AdminPageHeader from "../../ui/AdminPageHeader.svelte";
  import { createLoader } from "../../loader.svelte";
  import { formatDateTime } from "../../format";
  import ListSummary from "../../ui/ListSummary.svelte";
  import LoadBoundary from "../../ui/LoadBoundary.svelte";
  import { EVENT_VIA_LABEL, eventActionLabel, eventDetailText } from "../admin-state";
  import { adminApi } from "../session.svelte";

  const EVENT_LIMIT = 200;
  const events = createLoader(() => adminApi.events(EVENT_LIMIT));
  onMount(events.load);
</script>

<AdminPageHeader title="Protokoll" subtitle="Was auf dem Server geschehen ist, das Neueste zuerst. Das Protokoll enthält nie Passwörter.">
  {#snippet actions()}
    <Button variant="outline" onclick={events.load} disabled={events.loading}><RefreshCw class="size-4" />Aktualisieren</Button>
  {/snippet}
</AdminPageHeader>

<LoadBoundary loader={events} what="Das Protokoll">
  {#snippet children(rows)}
    {#if rows.length === 0}
      <EmptyState message="Noch nichts protokolliert. Anmeldungen, Backups und Änderungen an Geräten erscheinen hier." />
    {:else}
      <table class="data-list hidden md:table">
        <thead><tr><th>Zeit</th><th>Aktion</th><th>Details</th><th>Adresse</th><th>Über</th></tr></thead>
        <tbody>
          {#each rows as row}
            <tr>
              <td class="whitespace-nowrap tabular-nums">{formatDateTime(row.at)}</td>
              <td class="font-semibold whitespace-nowrap">{eventActionLabel(row.action)}</td>
              <td class="max-w-[28rem] [overflow-wrap:anywhere]">{eventDetailText(row) || "–"}</td>
              <td class="whitespace-nowrap tabular-nums">{row.address || "–"}</td>
              <td class="whitespace-nowrap">{EVENT_VIA_LABEL[row.via]}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      <ul class="divide-y border-y md:hidden">
        {#each rows as row}
          <li class="py-3 text-sm">
            <p class="flex flex-wrap items-baseline gap-x-2"><b>{eventActionLabel(row.action)}</b><span class="text-[13px] text-muted-foreground tabular-nums">{formatDateTime(row.at)}</span></p>
            {#if eventDetailText(row)}<p class="mt-0.5 [overflow-wrap:anywhere]">{eventDetailText(row)}</p>{/if}
            <p class="mt-0.5 text-[13px] text-muted-foreground">{EVENT_VIA_LABEL[row.via]}{row.address ? ` · ${row.address}` : ""}</p>
          </li>
        {/each}
      </ul>
      <ListSummary segments={[{ label: "Einträge", value: String(rows.length) }, { label: "Aufbewahrt werden die letzten", value: String(EVENT_LIMIT) }]} />
    {/if}
  {/snippet}
</LoadBoundary>
