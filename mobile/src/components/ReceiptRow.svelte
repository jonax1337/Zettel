<script lang="ts">
  import { link } from "svelte-spa-router";
  import ChevronRight from "$lib/brand-icons/ChevronRight.svelte";
  import Badge from "$lib/ui/Badge.svelte";
  import Button from "$lib/ui/Button.svelte";
  import { formatDateTime } from "$lib/utils/date";
  import type { ReceiptOp } from "../api";
  import { OP_STATES } from "../op-state";
  import { receiptKind } from "../receipt-capture";

  type Props = {
    op: ReceiptOp;
    /** The page that handles the receipt, from the outbox. */
    href?: string;
    /** Offered while the receipt may still be dropped. */
    onDiscard?: () => void;
  };

  let { op, href, onDiscard }: Props = $props();

  const megabytes = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
  const size = $derived(
    op.receipt.size < 1024 * 1024
      ? `${Math.max(1, Math.round(op.receipt.size / 1024))} KB`
      : `${megabytes.format(op.receipt.size / 1024 / 1024)} MB`,
  );
</script>

{#snippet body()}
  <span class="min-w-0 flex-1">
    <span class="block font-bold">{receiptKind(op.receipt.ext)}</span>
    <span class="block truncate text-sm text-muted-foreground">{formatDateTime(op.receipt.capturedAt)} · {size}</span>
    {#if op.error}
      <span class="block text-sm text-destructive">{op.error}</span>
    {/if}
  </span>
  <span class="flex shrink-0 flex-col items-end gap-1">
    <Badge variant={OP_STATES[op.state].variant}>{OP_STATES[op.state].label}</Badge>
    {#if onDiscard}
      <Button variant="ghost" size="sm" onclick={onDiscard}>Verwerfen</Button>
    {/if}
  </span>
{/snippet}

<li>
  {#if href}
    <a {href} use:link class="flex items-center gap-3 px-4 py-3">
      {@render body()}
      <ChevronRight class="size-4 shrink-0 text-muted-foreground" />
    </a>
  {:else}
    <div class="flex items-center gap-3 px-4 py-3">{@render body()}</div>
  {/if}
</li>
