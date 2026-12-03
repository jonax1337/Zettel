<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { Badge, Panel } from "$lib/ui";
  import { AlertTriangle, ShieldCheck } from "$lib/brand-icons";
  import { listInvoiceHistory, type AuditEntry } from "$lib/db/audit";
  import AuditEntryList from "./AuditEntryList.svelte";
  import type { Invoice } from "$lib/db/schema";
  import { checkInvoiceSeal, type InvoiceSealStatus } from "$lib/db/seals";
  import { formatDate } from "$lib/utils/date";

  type Props = { invoice: Invoice };
  let { invoice }: Props = $props();

  const SHORT_HASH_LENGTH = 12;

  let open = $state(false);
  let entries = $state<AuditEntry[]>([]);
  let seal = $state<InvoiceSealStatus | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(false);
  let loadToken = 0;

  // `invoice` is replaced on every reload of the page, which re-runs this.
  $effect(() => {
    const invoiceId = invoice.id;
    const shouldLoadEntries = open;
    const token = ++loadToken;
    void invoice;
    loading = shouldLoadEntries;
    Promise.all([checkInvoiceSeal(invoiceId), shouldLoadEntries ? listInvoiceHistory(invoiceId) : null])
      .then(([status, history]) => {
        if (token !== loadToken) return;
        seal = status;
        if (history) entries = history;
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

  {#if seal?.state === "sealed" && seal.sealedAt !== null && seal.hash}
    <div class="flex flex-wrap items-center gap-2 text-sm">
      <Badge variant="paid"><ShieldCheck /> Versiegelt am {formatDate(seal.sealedAt)}</Badge>
      <code class="text-xs text-muted-foreground" title={seal.hash}>{seal.hash.slice(0, SHORT_HASH_LENGTH)}</code>
    </div>
  {:else if seal?.state === "changed"}
    <div class="flex items-center gap-2 rounded-md bg-status-bad-bg px-3 py-2 text-sm font-bold text-status-bad">
      <AlertTriangle class="size-4 shrink-0" />
      Inhalt seit dem Versiegeln verändert
    </div>
  {:else if seal?.state === "unsealed"}
    <Badge variant="open"><AlertTriangle /> Noch nicht versiegelt</Badge>
  {/if}

  {#if error}
    <p class="text-sm break-words text-destructive">Änderungsverlauf konnte nicht geladen werden: {error}</p>
  {/if}

  {#if open}
    <AuditEntryList {entries} {loading} failed={error !== null} currency={invoice.currency} />
  {/if}
</Panel>
