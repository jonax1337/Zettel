<script lang="ts">
  import RefreshCw from "$lib/brand-icons/RefreshCw.svelte";
  import Button from "$lib/ui/Button.svelte";
  import { nowUnix } from "$lib/utils/date";
  import { errorMessage } from "$lib/utils/error-message";
  import { freshnessText } from "../freshness";
  import type { Reading } from "../reading.svelte";

  type Props = { reading: Reading<unknown> };

  let { reading }: Props = $props();

  const AGE_TICK_MS = 30_000;
  let now = $state(nowUnix());
  $effect(() => {
    const timer = setInterval(() => (now = nowUnix()), AGE_TICK_MS);
    return () => clearInterval(timer);
  });
</script>

<div class="mb-4 flex items-center justify-between gap-3">
  <div class="min-w-0 text-sm" role="status">
    {#if reading.fetchedAt !== null}
      <p class="text-muted-foreground">{freshnessText(reading.fetchedAt, now)}</p>
    {:else if reading.loading}
      <p class="text-muted-foreground">Lädt …</p>
    {/if}
    {#if reading.error && !reading.loading}
      <p class={reading.data === null ? "text-destructive" : "text-status-warn"}>{errorMessage(reading.error)}</p>
    {/if}
  </div>
  <Button variant="ghost" size="icon" title="Aktualisieren" onclick={() => reading.load()} disabled={reading.loading}>
    <RefreshCw class={reading.loading ? "animate-spin" : ""} />
  </Button>
</div>
