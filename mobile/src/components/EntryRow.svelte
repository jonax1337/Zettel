<script lang="ts">
  import { link } from "svelte-spa-router";
  import ChevronRight from "$lib/brand-icons/ChevronRight.svelte";
  import Badge, { type BadgeVariant } from "$lib/ui/Badge.svelte";
  import { formatDuration } from "$lib/time/duration";

  type Props = {
    project: string;
    description: string;
    minutes: number | null;
    /** A sub-page to change the entry; none for entries that can no longer change. */
    href?: string;
    badge?: { label: string; variant: BadgeVariant };
    /** The server's reason for refusing it. */
    note?: string | null;
  };

  let { project, description, minutes, href, badge, note }: Props = $props();
</script>

{#snippet body()}
  <span class="min-w-0 flex-1">
    <span class="block font-bold">{project}</span>
    {#if description}
      <span class="block truncate text-sm text-muted-foreground">{description}</span>
    {/if}
    {#if note}
      <span class="block text-sm text-destructive">{note}</span>
    {/if}
  </span>
  <span class="flex shrink-0 flex-col items-end gap-1">
    <b class="tabular-nums">{minutes === null ? "läuft" : `${formatDuration(minutes)} h`}</b>
    {#if badge}
      <Badge variant={badge.variant}>{badge.label}</Badge>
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
