<script lang="ts">
  import { link } from "svelte-spa-router";
  import ArrowLeft from "$lib/brand-icons/ArrowLeft.svelte";

  type Props = { href: string; label: string };

  let { href, label }: Props = $props();
</script>

<a {href} use:link class="mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground">
  <ArrowLeft class="size-4" />
  {label}
</a>
