<script lang="ts">
  import { onMount } from "svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, CheckField, ConfirmDialog, Field, FormSection, Segmented, toast } from "$lib/ui";
  import PairingForm from "$lib/components/PairingForm.svelte";
  import ServerDevices from "./ServerDevices.svelte";
  import { connectionWatch } from "$lib/device/connection-watch.svelte";
  import { relaunchApp } from "$lib/device/relaunch";
  import { isConnected } from "$lib/core/transport";
  import { nextConnectionMode, type ConnectionMode } from "$lib/device/connection-mode";
  import {
    coreServerAddress,
    coreServerInfo,
    localTimeZone,
    timeZoneNotice,
    unpairCoreServer,
    type ServerInfo,
  } from "$lib/device/core-server";
  import {
    applyRestart,
    askRestart,
    canChooseConnected,
    canPair,
    canRestart,
    cancelRestart,
    infoFromWatch,
    openingState,
    restartTarget,
    switchDeveloper,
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

  onMount(() => {
    loadNextMode();
    if (section.developer) loadPairing();
  });

  async function loadNextMode() {
    try {
      section.chosenMode = await nextConnectionMode();
    } catch (e) {
      toast.error("Betriebsart konnte nicht gelesen werden", errorMessage(e));
    }
  }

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

  async function toggleDeveloper(on: boolean) {
    try {
      section = await switchDeveloper(section, on);
    } catch (e) {
      section.developer = !on;
      toast.error("Betriebsart konnte nicht gespeichert werden", errorMessage(e));
      return;
    }
    if (on) loadPairing();
  }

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
      section = await unpaired(section);
      toast.success("Kopplung entfernt", "Am Server lässt sich das Gerät in der Geräteverwaltung sperren.");
    } catch (e) {
      toast.error("Kopplung konnte nicht entfernt werden", errorMessage(e));
    } finally {
      busy = false;
    }
  }

  async function restart() {
    try {
      await applyRestart(section);
      await relaunchApp();
    } catch (e) {
      toast.error("Zettel konnte nicht neu starten", errorMessage(e));
    }
  }
</script>

<FormSection
  level={3}
  title="Zettel Server (in Entwicklung)"
  description="Entwicklerfunktion: Die App arbeitet dann mit den Daten eines Zettel Servers statt mit denen auf diesem Rechner. Was Dateien liest oder schreibt (PDF, Belege, Backups, Exporte), geht verbunden noch nicht."
>
  <CheckField
    bind:checked={section.developer}
    label="Verbindung zu einem Zettel Server erlauben"
    hint="Ohne diesen Schalter arbeitet Zettel wie bisher nur mit den Daten auf diesem Rechner. Ausschalten behält die Kopplung: Sie bleibt bis zum Entkoppeln gespeichert."
    onCheckedChange={toggleDeveloper}
  />

  {#if section.developer}
    {#if section.paired}
      <div class="mt-4 space-y-1 text-sm">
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
      <div class="mt-4">
        <PairingForm onPaired={paired} />
      </div>
    {:else}
      <p class="mt-4 text-sm text-muted-foreground">Koppeln geht nach dem Neustart wieder.</p>
    {/if}

    <div class="mt-5 space-y-2">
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
  {/if}
</FormSection>

{#if section.developer && section.paired && info}
  <ServerDevices ownId={info.deviceId} />
{/if}

<ConfirmDialog
  bind:open={section.restartOpen}
  title="Zettel neu starten?"
  description={restartTarget(section) === "local"
    ? "Zettel startet neu und arbeitet dann wieder mit den Daten auf diesem Rechner."
    : "Zettel startet neu und arbeitet dann mit den Daten des Zettel Servers."}
  confirmLabel="Neu starten"
  cancelLabel="Abbrechen"
  onConfirm={restart}
  onCancel={() => (section = cancelRestart(section))}
/>
