<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "$lib/ui/Button.svelte";

  type Props = {
    /** The step before; left out on the first one. */
    back?: () => void;
    busy?: boolean;
    children: Snippet;
  };
  let { back, busy = false, children }: Props = $props();
</script>

<!-- The filled button ends the form; on a phone it comes first, where the thumb is. -->
<div class="mt-7 flex flex-col-reverse gap-2.5 border-t pt-5 sm:flex-row sm:items-center">
  {#if back}
    <Button type="button" variant="ghost" disabled={busy} onclick={back}>Zurück</Button>
  {/if}
  <div class="flex flex-col-reverse gap-2.5 sm:ml-auto sm:flex-row sm:items-center">{@render children()}</div>
</div>
