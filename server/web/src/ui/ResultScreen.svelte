<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    image: string;
    title: string;
    message: string;
    /** Below the text: the way on, one filled button at most. */
    children?: Snippet;
  };
  let { image, title, message, children }: Props = $props();
</script>

<div class="animate-enter mx-auto flex max-w-md flex-col items-center gap-3 py-10 text-center">
  <img src={image} alt="" class="h-36 w-auto" draggable="false" />
  <h2 class="font-display text-xl font-extrabold">{title}</h2>
  <p class="text-sm text-muted-foreground">{message}</p>
  {#if children}<div class="mt-2 flex w-full flex-col items-center gap-3">{@render children()}</div>{/if}
</div>
