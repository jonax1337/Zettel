<script lang="ts">
  import { link } from "svelte-spa-router";
  import ChevronRight from "$lib/brand-icons/ChevronRight.svelte";

  type Props = { href: string; label: string; detail?: string };

  let { href, label, detail }: Props = $props();
</script>

<li>
  <a {href} use:link class="flex items-center justify-between gap-3 px-4 py-3.5">
    <span class="min-w-0">
      <span class="block font-bold">{label}</span>
      {#if detail}
        <span class="block truncate text-sm text-muted-foreground">{detail}</span>
      {/if}
    </span>
    <ChevronRight class="size-4 shrink-0 text-muted-foreground" />
  </a>
</li>
