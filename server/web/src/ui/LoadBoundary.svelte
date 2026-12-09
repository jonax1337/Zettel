<script lang="ts" generics="T">
  import type { Snippet } from "svelte";
  import { Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import type { Loader } from "../loader.svelte";
  import Notice from "./Notice.svelte";

  type Props = { loader: Loader<T>; what: string; children: Snippet<[T]> };
  let { loader, what, children }: Props = $props();
</script>

{#if loader.data !== null}
  {@render children(loader.data)}
{:else if loader.error}
  <div class="max-w-xl space-y-3">
    <Notice tone="bad"><b>{what} lassen sich nicht laden.</b> {loader.error}</Notice>
    <Button type="button" variant="outline" onclick={loader.load}>Erneut versuchen</Button>
  </div>
{:else}
  <p role="status" class="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 class="size-4 animate-spin" />{what} werden geladen…</p>
{/if}
