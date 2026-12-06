<script lang="ts">
  import Button from "$lib/ui/Button.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { connection } from "../connection.svelte";

  let starting = $state(false);
  let error = $state<string | null>(null);

  async function start() {
    starting = true;
    error = null;
    try {
      await connection.startDemo();
    } catch (e) {
      error = errorMessage(e);
    } finally {
      starting = false;
    }
  }
</script>

<div class="flex flex-col items-center gap-2">
  <Button variant="outline" onclick={start} disabled={starting}>Ohne Server ausprobieren</Button>
  {#if error}
    <p class="text-sm text-destructive" role="alert">{error}</p>
  {/if}
</div>
