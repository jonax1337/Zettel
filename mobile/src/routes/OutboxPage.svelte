<script lang="ts">
  import Button from "$lib/ui/Button.svelte";
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import { formatDate, formatDateTime, fromIsoDate } from "$lib/utils/date";
  import BackLink from "../components/BackLink.svelte";
  import { isTimeOp } from "../api";
  import EntryRow from "../components/EntryRow.svelte";
  import PageTitle from "../components/PageTitle.svelte";
  import ReceiptRow from "../components/ReceiptRow.svelte";
  import RequiresPairing from "../components/RequiresPairing.svelte";
  import { minutesOf } from "../entry-form";
  import { OP_STATES } from "../op-state";
  import { isDiscardable, outbox } from "../outbox.svelte";

  let sending = $state(false);

  async function sendNow() {
    sending = true;
    try {
      await outbox.changed();
    } finally {
      sending = false;
    }
  }

  const waiting = $derived(outbox.ops.some((op) => op.state === "waiting" || op.state === "sending"));
</script>

<BackLink href="/einstellungen" label="Einstellungen" />
<PageTitle
  title="Ausgangskorb"
  subtitle="Was auf dem Telefon erfasst wurde, in der Reihenfolge des Erfassens. Gesendetes bleibt sieben Tage sichtbar."
/>
<RequiresPairing message="Der Ausgangskorb füllt sich, sobald die App mit einem Zettel Server gekoppelt ist.">
  {#if outbox.lastError && waiting}
    <p class="mb-3 text-sm text-status-warn" role="status">
      {outbox.lastError}
      {#if outbox.retryAt}Nächster Versuch {formatDateTime(outbox.retryAt)}.{/if}
    </p>
  {/if}
  {#if outbox.ops.length === 0}
    <EmptyState message="Der Ausgangskorb ist leer." />
  {:else}
    {#if waiting}
      <Button class="mb-4 w-full" onclick={sendNow} disabled={sending}>{sending ? "Sendet …" : "Jetzt senden"}</Button>
    {/if}
    <ul class="divide-y rounded-xl bg-surface">
      {#each outbox.ops as op (op.opId)}
        {#if isTimeOp(op)}
          <EntryRow
            project={op.entry.projectName}
            description={`${formatDate(fromIsoDate(op.entry.date))}${op.entry.description ? ` · ${op.entry.description}` : ""}`}
            minutes={minutesOf(op.entry)}
            href={isDiscardable(op) ? `/einstellungen/ausgangskorb/${op.opId}` : undefined}
            badge={OP_STATES[op.state]}
            note={op.error}
          />
        {:else}
          <ReceiptRow {op} href={isDiscardable(op) ? "/belege" : undefined} />
        {/if}
      {/each}
    </ul>
  {/if}
</RequiresPairing>
