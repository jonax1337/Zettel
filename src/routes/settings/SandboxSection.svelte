<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { onMount } from "svelte";
  import { device } from "$lib/device/commands";
  import { Button, ConfirmDialog, toast, FormSection } from "$lib/ui";
  import { relaunchApp } from "$lib/device/relaunch";

  let sandbox = $state(false);
  let busy = $state(false);
  let confirmOpen = $state(false);
  let pendingSandbox = $state(false);

  onMount(async () => {
    try {
      sandbox = await device.call("is_sandbox");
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
    try {
      await device.call("set_sandbox", { enabled: pendingSandbox });
      await relaunchApp();
    } catch (e) {
      toast.error("Sandbox konnte nicht umgeschaltet werden", errorMessage(e));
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
