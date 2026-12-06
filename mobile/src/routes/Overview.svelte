<script lang="ts">
  import { link } from "svelte-spa-router";
  import { formatDuration } from "$lib/time/duration";
  import { centsToEur } from "$lib/utils/money";
  import type { Overview } from "../api";
  import Freshness from "../components/Freshness.svelte";
  import NavRow from "../components/NavRow.svelte";
  import PageTitle from "../components/PageTitle.svelte";
  import RequiresPairing from "../components/RequiresPairing.svelte";
  import { loadWhilePaired, Reading } from "../reading.svelte";

  const overview = new Reading<Overview>({ kind: "overview" });
  loadWhilePaired(() => overview);

  const invoiceCount = (count: number) => (count === 1 ? "1 Rechnung" : `${count} Rechnungen`);
</script>

<PageTitle title="Übersicht" />
<RequiresPairing
  message="Offene Rechnungen, Zeiten der Woche und Belege zum Erfassen erscheinen hier, sobald die App mit einem Zettel Server gekoppelt ist."
>
  <Freshness reading={overview} />
  {#if overview.data}
    {@const { invoices, time, receipts } = overview.data}
    <section class="mb-4 grid grid-cols-2 gap-3" aria-label="Zahlen">
      <a href="/uebersicht/rechnungen/offen" use:link class="rounded-xl bg-surface p-4">
        <span class="text-sm text-muted-foreground">Offen</span>
        <b class="block font-display text-xl font-extrabold tabular-nums">{centsToEur(invoices.open.openEurCent)}</b>
        <span class="text-xs text-muted-foreground">{invoiceCount(invoices.open.count)}</span>
      </a>
      <a href="/uebersicht/rechnungen/ueberfaellig" use:link class="rounded-xl bg-surface p-4">
        <span class="text-sm text-muted-foreground">Überfällig</span>
        <b
          class={[
            "block font-display text-xl font-extrabold tabular-nums",
            invoices.overdue.count > 0 && "text-status-bad",
          ]}
        >
          {centsToEur(invoices.overdue.openEurCent)}
        </b>
        <span class="text-xs text-muted-foreground">{invoiceCount(invoices.overdue.count)}</span>
      </a>
      <div class="rounded-xl bg-surface p-4">
        <span class="text-sm text-muted-foreground">Zeit heute</span>
        <b class="block font-display text-xl font-extrabold tabular-nums">{formatDuration(time.todayMinutes)} h</b>
        <span class="text-xs text-muted-foreground">Woche: {formatDuration(time.weekMinutes)} h</span>
      </div>
      <div class="rounded-xl bg-surface p-4">
        <span class="text-sm text-muted-foreground">Belege</span>
        <b class="block font-display text-xl font-extrabold tabular-nums">{receipts.toRecord}</b>
        <span class="text-xs text-muted-foreground">zu erfassen</span>
      </div>
    </section>
  {/if}
  <ul class="divide-y rounded-xl bg-surface">
    <NavRow href="/uebersicht/rechnungen/offen" label="Rechnungen" detail="Offen und überfällig" />
    <NavRow href="/uebersicht/kunden" label="Kunden" detail="Kontakt, Adresse, offene Rechnungen" />
    <NavRow href="/uebersicht/projekte" label="Projekte" detail="Aktive Projekte mit Stundensatz" />
  </ul>
</RequiresPairing>
