<script lang="ts">
  import type { Snippet } from "svelte";
  import { ArrowLeft } from "$lib/brand-icons";
  import { Button } from "$lib/ui";

  type Props = {
    /** Without it there is no way back (the first step, or one that cannot be undone). */
    onBack?: () => void;
    disabled?: boolean;
    /** The one filled button of the view. */
    children: Snippet;
  };
  let { onBack, disabled = false, children }: Props = $props();
</script>

<div class="mt-6 flex items-center gap-2">
  {#if onBack}
    <Button type="button" variant="outline" {disabled} onclick={onBack}>
      <ArrowLeft class="size-4" />
      Zurück
    </Button>
  {/if}
  <div class="ml-auto flex items-center gap-2">{@render children()}</div>
</div>
