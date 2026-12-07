<script lang="ts">
  import { ArrowRight, Check } from "$lib/brand-icons";
  import type { ConnectionMode } from "$lib/device/connection-mode";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, ConfirmDialog, FormSection, toast } from "$lib/ui";
  import { connectAndRestart } from "../server-setup-run";
  import { modeOffer } from "../server-setup-state";
  import StepButtons from "./StepButtons.svelte";

  type Props = {
    runningMode: ConnectionMode;
    nextMode: ConnectionMode;
    /** Leaves the assistant for the settings page of the server. */
    onFinish: () => void;
  };
  let { runningMode, nextMode, onFinish }: Props = $props();

  const offer = $derived(modeOffer(runningMode, nextMode));
  let restartOpen = $state(false);

  async function restart() {
    try {
      const failed = await connectAndRestart(nextMode);
      if (failed) {
        toast.error("Zettel konnte nicht neu starten", errorMessage(failed.error));
      }
    } catch (e) {
      toast.error("Zettel konnte nicht neu starten", errorMessage(e));
    }
  }
</script>

<FormSection
  level={3}
  title="Verbunden"
  description="Verbunden liegen die Daten auf dem Zettel Server, und dieser PC legt keine Kopie an. Die Daten, die jetzt auf diesem PC liegen, bleiben unverändert und erscheinen nach dem Zurückwechseln auf „Lokal“ wieder."
>
  {#if offer === "connected"}
    <p class="flex items-center gap-2 text-sm font-semibold"><Check class="size-4 text-status-ok" /> Diese App arbeitet schon mit dem Server auf diesem PC.</p>
  {:else if offer === "restartOnly"}
    <p class="text-sm">Beim nächsten Start arbeitet Zettel mit dem Server. Starte Zettel dafür neu.</p>
  {:else}
    <p class="text-sm">
      Der Server ist eingerichtet und diese App mit ihm gekoppelt. Willst du jetzt mit seinen Daten arbeiten? Du kannst die Betriebsart jederzeit unter Einstellungen → Zettel Server ändern.
    </p>
  {/if}
</FormSection>

<StepButtons>
  {#if offer === "connected"}
    <Button type="button" onclick={onFinish}>Fertig</Button>
  {:else}
    <Button type="button" variant="outline" onclick={onFinish}>{offer === "offer" ? "Lokal bleiben" : "Später"}</Button>
    <Button type="button" onclick={() => (restartOpen = true)}>
      {offer === "offer" ? "Auf Verbunden wechseln" : "Neu starten"}
      <ArrowRight class="size-4" />
    </Button>
  {/if}
</StepButtons>

<ConfirmDialog
  bind:open={restartOpen}
  title="Zettel neu starten?"
  description="Zettel startet neu und arbeitet dann mit den Daten des Zettel Servers."
  confirmLabel="Neu starten"
  onConfirm={restart}
/>
