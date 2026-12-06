<script lang="ts">
  import Button from "$lib/ui/Button.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { connection } from "../connection.svelte";

  let error = $state<string | null>(null);

  async function leave() {
    error = null;
    try {
      await connection.unpair();
    } catch (e) {
      error = errorMessage(e);
    }
  }
</script>

<section class="mb-4 rounded-xl bg-primary/10 px-4 py-3 text-sm" aria-label="Demo">
  <div class="flex items-center justify-between gap-3">
    <p><b>Demo</b> · Beispieldaten, nichts geht an einen Server.</p>
    <Button size="sm" variant="outline" onclick={leave}>Beenden</Button>
  </div>
  {#if error}
    <p class="mt-2 text-destructive" role="alert">{error}</p>
  {/if}
</section>
