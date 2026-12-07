<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { onMount } from "svelte";
  import { readNextSandbox, readSandboxFlag, setSandbox } from "$lib/device/data-set";
  import { Button, ConfirmDialog, toast, FormSection } from "$lib/ui";
  import { switchSandboxAndRelaunch } from "$lib/device/sandbox-switch";

  // `sandbox` is this run's data set; `nextSandbox` the next start's, which differs only while a switch waits for the restart.
  let sandbox = $state(false);
  let nextSandbox = $state(false);
  let busy = $state(false);
  let confirmOpen = $state(false);
  let pendingSandbox = $state(false);

  onMount(async () => {
    try {
      [sandbox, nextSandbox] = await Promise.all([readSandboxFlag(), readNextSandbox()]);
    } catch (e) {
      toast.error("Sandbox-Status konnte nicht gelesen werden", errorMessage(e));
    }
  });

  function requestToggle() {
    pendingSandbox = !sandbox;
    confirmOpen = true;
  }

  async function applyToggle() {
    busy = true;
    const result = await switchSandboxAndRelaunch(pendingSandbox, sandbox);
    if (result.outcome === "not-set") {
      toast.error("Sandbox konnte nicht umgeschaltet werden", errorMessage(result.error));
      busy = false;
      return;
    }
    nextSandbox = result.outcome === "restart-failed" && result.failed.takenBack ? sandbox : pendingSandbox;
    // The process is about to exit: stay locked, a take-back now could write the flag while the new process reads it.
    if (result.outcome === "restarting") return;
    const { failed } = result;
    const kept = failed.takenBack
      ? `Zettel bleibt ${sandbox ? "in der Sandbox" : "bei deinen echten Daten"}.`
      : "Der nächste Start übernimmt die Umschaltung.";
    toast.error("Neustart fehlgeschlagen", `${errorMessage(failed.error)} ${kept}`);
    busy = false;
  }

  async function takeBackSwitch() {
    busy = true;
    try {
      await setSandbox(sandbox);
      nextSandbox = sandbox;
    } catch (e) {
      toast.error("Umschaltung konnte nicht zurückgenommen werden", errorMessage(e));
    } finally {
      busy = false;
    }
  }
</script>

<FormSection level={3}
  title="Sandbox"
  description="Zum gefahrlosen Testen. Daten werden getrennt gespeichert, deine echte Buchhaltung bleibt unberührt. Die App startet beim Umschalten neu."
>
  <Button
    type="button"
    variant={sandbox ? "destructive" : "outline"}
    class={sandbox ? "border-destructive/50" : ""}
    disabled={busy}
    onclick={requestToggle}
  >
    {sandbox ? "Sandbox verlassen" : "Sandbox aktivieren"}
  </Button>
  {#if nextSandbox !== sandbox}
    <p class="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      {nextSandbox
        ? "Beim nächsten Start arbeitet Zettel in der Sandbox."
        : "Beim nächsten Start verlässt Zettel die Sandbox."}
      <Button type="button" variant="ghost" size="sm" disabled={busy} onclick={takeBackSwitch}>Zurücknehmen</Button>
    </p>
  {/if}
</FormSection>

<ConfirmDialog
  bind:open={confirmOpen}
  title={pendingSandbox ? "Sandbox aktivieren?" : "Sandbox verlassen?"}
  description={pendingSandbox
    ? "Die App startet neu. Du wechselst in einen Testbereich – deine echten Daten bleiben unverändert."
    : "Die App startet neu und zeigt wieder deine echte Buchhaltung. Test-Daten bleiben gespeichert."}
  confirmLabel="Neu starten"
  cancelLabel="Abbrechen"
  onConfirm={applyToggle}
/>
