<script lang="ts">
  import type { Snippet } from "svelte";
  import { push } from "svelte-spa-router";
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import { connection } from "../connection.svelte";

  type Props = { message: string; children: Snippet };

  let { message, children }: Props = $props();
</script>

{#if connection.info}
  {@render children()}
{:else if connection.loaded}
  <EmptyState {message} actionLabel="Koppeln" onAction={() => push("/mehr/koppeln")} />
{/if}
