<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, toast } from "$lib/ui";
  import { version as appVersion } from "../../../package.json";
  import { setConnectionMode } from "$lib/device/connection-mode";
  import { connectionWatch } from "$lib/device/connection-watch.svelte";
  import { relaunchApp } from "$lib/device/relaunch";
  import { openUrl } from "$lib/device/opener";
  import { versionLabel } from "$lib/utils/version-order";
  import { checkForUpdate } from "$lib/device/updater";
  import { SERVER_UPDATE_GUIDE_URL } from "$lib/device/update-gate";
  import { connectionNotice } from "./connection-notice";
  import PairingForm from "./PairingForm.svelte";

  const notice = $derived(connectionNotice(connectionWatch.view, appVersion));
  let asking = $state(false);
  let updating = $state(false);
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

  // The server's version decides: the check is pinned to it, whatever channel is chosen.
  async function updateApp(version: string) {
    updating = true;
    try {
      const result = await checkForUpdate({ kind: "exact", version });
      if (!result.available || !result.install) {
        toast.error("Update nicht verfügbar", result.notice ?? "Zettel hat kein Update für diese Version des Servers gefunden.");
        return;
      }
      await result.install();
    } catch (e) {
      toast.error("Update fehlgeschlagen", errorMessage(e));
    } finally {
      updating = false;
    }
  }

  async function openServerGuide() {
    try {
      await openUrl(SERVER_UPDATE_GUIDE_URL);
    } catch (e) {
      toast.error("Die Anleitung ließ sich nicht öffnen", `${errorMessage(e)} Adresse: ${SERVER_UPDATE_GUIDE_URL}`);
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
        {#if notice.remedy?.kind === "update-app"}
          {@const version = notice.remedy.version}
          <Button type="button" disabled={updating} onclick={() => updateApp(version)}>{updating ? "Installiere…" : `Auf ${versionLabel(version)} aktualisieren`}</Button>
        {/if}
        {#if notice.retry}
          <Button type="button" variant={notice.pairing || notice.remedy?.kind === "update-app" ? "outline" : "default"} disabled={asking || updating} onclick={retry}>{asking ? "Frage…" : notice.retry}</Button>
        {/if}
        {#if notice.remedy?.kind === "update-server"}
          <Button type="button" variant="outline" onclick={openServerGuide}>Anleitung: Zettel Server aktualisieren</Button>
        {/if}
        <Button type="button" variant="outline" disabled={updating} onclick={backToLocal}>Mit den Daten dieses Rechners neu starten</Button>
      </div>
      {#if notice.pairing}
        <div class="border-t pt-4">
          <PairingForm onPaired={paired} />
        </div>
      {/if}
    </div>
  </div>
{/if}
