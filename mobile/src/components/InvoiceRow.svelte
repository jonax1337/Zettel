<script lang="ts">
  import Badge from "$lib/ui/Badge.svelte";
  import { centsToEur } from "$lib/utils/money";
  import { formatMoney } from "$lib/utils/currency";
  import { formatDate, fromIsoDate } from "$lib/utils/date";
  import type { Invoice } from "../api";

  type Props = { invoice: Invoice; showCustomer?: boolean };

  let { invoice, showCustomer = true }: Props = $props();

  const foreign = $derived(invoice.currency !== "EUR");
</script>

<li class="flex items-start justify-between gap-3 px-4 py-3">
  <div class="min-w-0">
    <p class="font-bold tabular-nums">{invoice.number}</p>
    {#if showCustomer && invoice.customerName}
      <p class="truncate text-sm">{invoice.customerName}</p>
    {/if}
    <p class="text-sm text-muted-foreground">fällig {formatDate(fromIsoDate(invoice.dueDate))}</p>
  </div>
  <div class="flex shrink-0 flex-col items-end gap-1">
    <b class="tabular-nums">{formatMoney(invoice.openCent, invoice.currency)}</b>
    {#if foreign}
      <span class="text-xs text-muted-foreground tabular-nums">≈ {centsToEur(invoice.openEurCent)}</span>
    {/if}
    {#if invoice.overdue}
      <Badge variant="late">Überfällig</Badge>
    {:else if invoice.status === "partial"}
      <Badge variant="open">Teilbezahlt</Badge>
    {/if}
  </div>
</li>
