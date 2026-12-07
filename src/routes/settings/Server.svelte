<script lang="ts">
  import { onMount } from "svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, ConfirmDialog, Field, FormSection, Segmented, toast } from "$lib/ui";
  import PairingForm from "$lib/components/PairingForm.svelte";
  import SettingsShell from "./SettingsShell.svelte";
  import ServerDevices from "./ServerDevices.svelte";
  import { connectionWatch } from "$lib/device/connection-watch.svelte";
  import { relaunchApp } from "$lib/device/relaunch";
  import { isConnected } from "$lib/core/transport";
  import {
    coreServerAddress,
    coreServerInfo,
    localTimeZone,
    timeZoneNotice,
    unpairCoreServer,
    type ServerInfo,
  } from "$lib/device/core-server";
  import type { ConnectionMode } from "$lib/device/connection-mode";
  import {
    applyRestart,
    askRestart,
    canChooseConnected,
    canPair,
    canRestart,
    cancelRestart,
    infoFromWatch,
    openingState,
    unpaired,
  } from "./server-section-state";

  const MODES: { value: ConnectionMode; label: string }[] = [
    { value: "local", label: "Lokal" },
    { value: "connected", label: "Verbunden" },
  ];

  const connected = isConnected();
  let section = $state(openingState(connected ? "connected" : "local"));
  let address = $state<string | null>(null);
  let info = $state<ServerInfo | null>(null);
  let infoError = $state<string | null>(null);
  let busy = $state(false);

  const modes = $derived(
    MODES.map((mode) => ({ ...mode, disabled: mode.value === "connected" && !canChooseConnected(section) })),
  );
  const notice = $derived(info ? timeZoneNotice(info.timeZone, localTimeZone()) : null);
  const modeHint = $derived(
    section.chosenMode === "connected" && !section.paired
      ? "Verbunden geht erst nach dem Koppeln."
      : canRestart(section)
        ? "Die Betriebsart wechselt beim Neustart."
        : undefined,
  );

  onMount(loadPairing);

  async function loadPairing() {
    try {
      address = await coreServerAddress();
      section.paired = address !== null;
      if (address) await loadInfo();
    } catch (e) {
      toast.error("Kopplung konnte nicht gelesen werden", errorMessage(e));
    }
  }

  // Connected, the watch knows the server: a visit to this page must not ask it, which a locked device pays for.
  $effect(() => {
    if (!connected) return;
    ({ info, error: infoError } = infoFromWatch(connectionWatch.view));
  });

  async function loadInfo() {
    if (connected) return;
    info = null;
    infoError = null;
    try {
      info = await coreServerInfo();
    } catch (e) {
      infoError = errorMessage(e);
    }
  }

  /** The user's own check: asks the server now. */
  const checkServer = () => (connected ? connectionWatch.refresh() : loadInfo());

  async function paired(result: ServerInfo) {
    address = result.address;
    section.paired = true;
    toast.success("Mit dem Zettel Server gekoppelt", result.address);
    // Without a name the server did not describe itself yet: ask again, so that error shows as the info error.
    if (result.name) {
      info = result;
      infoError = null;
    } else {
      await loadInfo();
    }
  }

  async function unpair() {
    busy = true;
    try {
      await unpairCoreServer();
      address = null;
      info = null;
      section = unpaired(section);
      toast.success("Kopplung entfernt", "Am Server lässt sich das Gerät in der Geräteverwaltung sperren.");
    } catch (e) {
      toast.error("Kopplung konnte nicht entfernt werden", errorMessage(e));
    } finally {
      busy = false;
    }
  }

  async function restart() {
    try {
      applyRestart(section);
      await relaunchApp();
    } catch (e) {
      toast.error("Zettel konnte nicht neu starten", errorMessage(e));
    }
  }
</script>

<SettingsShell
  page="/settings/server"
  description="Arbeite mit den Daten eines Zettel Servers, den du selbst betreibst, etwa zusammen mit der Handy-App."
>
  <FormSection level={3} title="Kopplung">
    {#if section.paired}
      <div class="space-y-1 text-sm">
        <p>Gekoppelt mit <code>{address}</code></p>
        {#if info}
          <p class="text-muted-foreground">
            {info.name ?? "Server"}, Version {info.version ?? "unbekannt"}, Zeitzone {info.timeZone ?? "unbekannt"}
          </p>
        {:else if infoError}
          <p class="text-destructive">{infoError}</p>
        {/if}
        {#if notice}<p class="text-muted-foreground">{notice}</p>{/if}
      </div>
      <div class="mt-3 flex gap-2">
        <Button type="button" variant="outline" disabled={busy} onclick={checkServer}>Server prüfen</Button>
        <Button type="button" variant="outline" disabled={busy} onclick={unpair}>Kopplung entfernen</Button>
      </div>
    {:else if canPair(section)}
      <PairingForm onPaired={paired} />
    {:else}
      <p class="text-sm text-muted-foreground">Koppeln geht nach dem Neustart wieder.</p>
    {/if}
  </FormSection>

  <FormSection
    level={3}
    title="Lokal oder verbunden"
    description="Lokal liegen die Daten auf diesem Rechner, verbunden auf dem Zettel Server; dieser Rechner legt dann keine Kopie des Datenbestands an. Die Daten auf diesem Rechner bleiben, wie sie sind, und erscheinen nach dem Zurückwechseln wieder."
  >
    <p class="mb-4 text-[13px] text-muted-foreground">
      Verbunden gibt es keine Mandanten und keine Sandbox, und der Server sichert selbst. Lokale und verbundene Daten
      gleichen sich nicht ab; ein Datenbestand zieht per Backup um (Anleitung im Abschnitt Umzug von
      <code>docs/server-betrieb.md</code>).
    </p>
    <div class="space-y-2">
      <Field label="Betriebsart" hint={modeHint}>
        <Segmented
          bind:value={() => section.chosenMode, (mode) => (section.chosenMode = mode as ConnectionMode)}
          items={modes}
          ariaLabel="Betriebsart"
        />
      </Field>
      {#if canRestart(section)}
        <Button type="button" variant="outline" onclick={() => (section = askRestart(section))}>Neu starten</Button>
      {/if}
    </div>
  </FormSection>

  {#if section.paired && info}
    <ServerDevices ownId={info.deviceId} />
  {/if}
</SettingsShell>

<ConfirmDialog
  bind:open={section.restartOpen}
  title="Zettel neu starten?"
  description={section.chosenMode === "local"
    ? "Zettel startet neu und arbeitet dann wieder mit den Daten auf diesem Rechner."
    : "Zettel startet neu und arbeitet dann mit den Daten des Zettel Servers."}
  confirmLabel="Neu starten"
  cancelLabel="Abbrechen"
  onConfirm={restart}
  onCancel={() => (section = cancelRestart(section))}
/>
