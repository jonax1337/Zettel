<script lang="ts">
  import type { AuditEntry } from "$lib/db/audit";
  import { formatDateTime } from "$lib/utils/date";
  import { describeAuditEntry } from "./audit-description";

  type Props = { entries: AuditEntry[]; loading: boolean; failed: boolean; currency: string };
  let { entries, loading, failed, currency }: Props = $props();
</script>

{#if loading && entries.length === 0}
  <p class="text-sm text-muted-foreground">Änderungsverlauf wird geladen …</p>
{:else if entries.length === 0 && !failed}
  <p class="text-sm text-muted-foreground">Keine Änderungen protokolliert.</p>
{:else}
  <ul class="grid grid-cols-1 gap-2.5 text-[13px]">
    {#each entries as entry (entry.id)}
      <li class="grid grid-cols-[84px_minmax(0,1fr)] gap-2">
        <time class="text-muted-foreground">{formatDateTime(entry.changedAt)}</time>
        <span class="break-words">{describeAuditEntry(entry, currency)}</span>
      </li>
    {/each}
  </ul>
{/if}
