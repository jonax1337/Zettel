<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, toast } from "$lib/ui";
  import { setConnectionMode } from "$lib/device/connection-mode";
  import { connectionWatch } from "$lib/device/connection-watch.svelte";
  import { relaunchApp } from "$lib/device/relaunch";
  import { connectionNotice } from "./connection-notice";
  import PairingForm from "./PairingForm.svelte";

  const notice = $derived(connectionNotice(connectionWatch.view));
  let asking = $state(false);
  let heading = $state<HTMLElement | null>(null);

  // The pages are inert under the notice: focus moves to it when it appears, so a screen reader announces it.
  $effect(() => heading?.focus());

  async function retry() {
    asking = true;
    try {
      await connectionWatch.refresh();
    } finally {
      asking = false;
    }
  }

  async function backToLocal() {
    try {
      await setConnectionMode("local");
      await relaunchApp();
    } catch (e) {
      toast.error("Zettel konnte nicht neu starten", errorMessage(e));
    }
  }

  // The pairing may lead to another server: the pages start over with whatever it holds.
  const paired = () => location.reload();
</script>

{#if notice}
  <div class="absolute inset-0 z-[45] overflow-auto bg-background/95 px-7 pt-16 backdrop-blur-sm" role="alertdialog" aria-labelledby="connection-gate-title" aria-describedby="connection-gate-message">
    <div class="mx-auto max-w-[520px] space-y-4">
      <h2 id="connection-gate-title" bind:this={heading} tabindex="-1" class="outline-none">{notice.title}</h2>
      <p id="connection-gate-message" class="text-sm">{notice.message}</p>
      <p class="text-[13px] text-muted-foreground">{notice.hint}</p>
      <div class="flex flex-wrap gap-2">
        {#if notice.retry}
          <Button type="button" variant={notice.pairing ? "outline" : "default"} disabled={asking} onclick={retry}>{asking ? "Frage…" : notice.retry}</Button>
        {/if}
        <Button type="button" variant="outline" onclick={backToLocal}>Mit den Daten dieses Rechners neu starten</Button>
      </div>
      {#if notice.pairing}
        <div class="border-t pt-4">
          <PairingForm onPaired={paired} />
        </div>
      {/if}
    </div>
  </div>
{/if}
