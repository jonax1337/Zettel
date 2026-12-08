<script lang="ts">
  import { onMount } from "svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, ConfirmDialog, Field, FormSection, Segmented, toast } from "$lib/ui";
  import PairingForm from "$lib/components/PairingForm.svelte";
  import SettingsShell from "./SettingsShell.svelte";
  import ServerDevices from "./ServerDevices.svelte";
  import LocalServerSection from "./LocalServerSection.svelte";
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
    askUnpair,
    canChooseConnected,
    canPair,
    canRestart,
    cancelRestart,
    cancelUnpair,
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
  // Until the key store has answered, the pairing is not known: no pairing form that a paired app would only see flash.
  let pairingKnown = $state(false);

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
    loadPairing();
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
    } catch (e) {
      toast.error("Kopplung konnte nicht gelesen werden", errorMessage(e));
    } finally {
      pairingKnown = true;
    }
  }

  // Connected, the watch knows the server. Locally nothing asks it on a visit either: a locked or unknown device pays for
  // every request with the server's failed-attempt limit, so only "Server prüfen" asks.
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
      // Rust makes the next start local before it removes the pairing: that may have happened.
      await loadNextMode();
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

<SettingsShell
  page="/settings/server"
  description="Arbeite mit den Daten eines Zettel Servers, den du selbst betreibst, etwa zusammen mit der Handy-App."
>
  <FormSection level={3} title="Kopplung">
    {#if !pairingKnown}
      <p class="text-sm text-muted-foreground">Lade Kopplung…</p>
    {:else if section.paired}
      <div class="space-y-1 text-sm">
        <p>Gekoppelt mit <code>{address}</code></p>
        {#if info}
          <p class="text-muted-foreground">
            {info.name ?? "Server"}, Version {info.version ?? "unbekannt"}, Zeitzone {info.timeZone ?? "unbekannt"}
          </p>
        {:else if infoError}
          <p class="text-destructive">{infoError}</p>
        {:else if !connected}
          <p class="text-muted-foreground">Lokal fragt Zettel den Server nur, wenn du „Server prüfen“ wählst.</p>
        {/if}
        {#if notice}<p class="text-muted-foreground">{notice}</p>{/if}
      </div>
      <div class="mt-3 flex gap-2">
        <Button type="button" variant="outline" disabled={busy} onclick={checkServer}>Server prüfen</Button>
        <Button type="button" variant="outline" disabled={busy} onclick={() => (section = askUnpair(section))}>
          Kopplung entfernen
        </Button>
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
    description="Lokal liegen die Daten auf diesem Rechner. Verbunden liegen sie auf dem Zettel Server, und dieser Rechner legt keine Kopie des Datenbestands an; Mandanten und Sandbox gibt es dann nicht, und der Server sichert selbst. Die Daten auf diesem Rechner bleiben unverändert und erscheinen nach dem Zurückwechseln wieder. Beide Bestände gleichen sich nicht ab; ein Datenbestand zieht per Backup um (Anleitung im Abschnitt Umzug von docs/server-betrieb.md)."
  >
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

  {#if pairingKnown}
    <LocalServerSection pairedAddress={address} runningMode={section.runningMode} />
  {/if}

  {#if section.paired && info}
    <ServerDevices ownId={info.deviceId} />
  {/if}
</SettingsShell>

<ConfirmDialog
  bind:open={section.unpairOpen}
  title="Kopplung entfernen?"
  description={`Dieser Rechner vergisst die Kopplung mit ${address ?? "dem Zettel Server"}. Um wieder zu koppeln, brauchst du einen neuen Kopplungscode vom Server. Dort bleibt das Gerät eingetragen, bis du es in der Geräteverwaltung sperrst.${connected ? " Danach fragt Zettel nach dem Neustart, ab dem es wieder mit den Daten auf diesem Rechner arbeitet." : ""}`}
  confirmLabel="Kopplung entfernen"
  cancelLabel="Abbrechen"
  destructive
  onConfirm={unpair}
  onCancel={() => (section = cancelUnpair(section))}
/>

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
