<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { Panel } from "$lib/ui";
  import { listOfferHistory, type AuditEntry } from "$lib/db/audit";
  import type { Offer } from "$lib/db/schema";
  import AuditEntryList from "../invoice/AuditEntryList.svelte";

  type Props = { offer: Offer };
  let { offer }: Props = $props();

  let open = $state(false);
  let entries = $state<AuditEntry[]>([]);
  let error = $state<string | null>(null);
  let loading = $state(false);
  let loadToken = 0;

  // `offer` is replaced on every reload of the page, which re-runs this.
  $effect(() => {
    if (!open) return;
    const offerId = offer.id;
    const token = ++loadToken;
    void offer;
    loading = true;
    listOfferHistory(offerId)
      .then((history) => {
        if (token !== loadToken) return;
        entries = history;
        error = null;
      })
      .catch((e) => {
        if (token === loadToken) error = errorMessage(e);
      })
      .finally(() => {
        if (token === loadToken) loading = false;
      });
  });
</script>

<Panel title="Verlauf">
  {#snippet aside()}
    <button
      type="button"
      class="cursor-pointer font-semibold transition-colors hover:text-foreground"
      aria-expanded={open}
      aria-label={open ? "Änderungsverlauf ausblenden" : "Änderungsverlauf anzeigen"}
      onclick={() => (open = !open)}
    >
      {open ? "Weniger" : "Alles zeigen"}
    </button>
  {/snippet}

  {#if error}
    <p class="text-sm break-words text-destructive">Änderungsverlauf konnte nicht geladen werden: {error}</p>
  {/if}

  {#if open}
    <AuditEntryList {entries} {loading} failed={error !== null} currency={offer.currency} />
  {:else}
    <p class="text-sm text-muted-foreground">Jede Änderung am Angebot und seinen Positionen wird protokolliert.</p>
  {/if}
</Panel>
