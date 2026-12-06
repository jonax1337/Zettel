<script lang="ts">
  import { onMount, tick } from "svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, CheckField, ConfirmDialog, Field, FormSection, Input, Segmented, focusFirstInvalid, toast } from "$lib/ui";
  import { relaunchApp } from "$lib/device/relaunch";
  import { resumeServerChanges } from "$lib/device/server-changes";
  import { isConnected } from "$lib/core/transport";
  import {
    coreServerAddress,
    coreServerInfo,
    localTimeZone,
    pairCoreServer,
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
    openingState,
    restartTarget,
    switchDeveloper,
    unpaired,
  } from "./server-section-state";

  const MODES: { value: ConnectionMode; label: string }[] = [
    { value: "local", label: "Lokal" },
    { value: "connected", label: "Verbunden" },
  ];

  let section = $state(openingState(isConnected() ? "connected" : "local"));
  let address = $state<string | null>(null);
  let info = $state<ServerInfo | null>(null);
  let infoError = $state<string | null>(null);
  let link = $state("");
  let deviceName = $state("");
  let linkError = $state<string | null>(null);
  let nameError = $state<string | null>(null);
  let busy = $state(false);
  let form = $state<HTMLFormElement | null>(null);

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
    if (section.developer) loadPairing();
  });

  async function loadPairing() {
    try {
      address = await coreServerAddress();
      section.paired = address !== null;
      if (address) await loadInfo();
    } catch (e) {
      toast.error("Kopplung konnte nicht gelesen werden", errorMessage(e));
    }
  }

  async function loadInfo() {
    info = null;
    infoError = null;
    try {
      info = await coreServerInfo();
    } catch (e) {
      infoError = errorMessage(e);
    }
  }

  function toggleDeveloper(on: boolean) {
    section = switchDeveloper(section, on);
    if (on) loadPairing();
  }

  async function pair(event: SubmitEvent) {
    event.preventDefault();
    linkError = link.trim() ? null : "Bitte den Kopplungslink einfügen.";
    nameError = deviceName.trim() ? null : "Bitte einen Namen für diesen Rechner angeben.";
    if (!linkError && !nameError) {
      busy = true;
      let paired: ServerInfo | null = null;
      try {
        paired = await pairCoreServer(link, deviceName);
      } catch (e) {
        linkError = errorMessage(e);
      } finally {
        busy = false;
      }
      if (paired) {
        address = paired.address;
        section.paired = true;
        link = "";
        toast.success("Mit dem Zettel Server gekoppelt", paired.address);
        // Connected, unpairing ended the change feed; it follows the new pairing from now on.
        void resumeServerChanges();
        // Without a name the server did not describe itself yet: ask again, so that error shows as the info error.
        if (paired.name) {
          info = paired;
          infoError = null;
        } else {
          await loadInfo();
        }
        return;
      }
    }
    await tick();
    if (form) focusFirstInvalid(form);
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
        <Button type="button" variant="outline" disabled={busy} onclick={loadInfo}>Server prüfen</Button>
        <Button type="button" variant="outline" disabled={busy} onclick={unpair}>Kopplung entfernen</Button>
      </div>
    {:else if canPair(section)}
      <form bind:this={form} class="mt-4 space-y-3" onsubmit={pair} novalidate>
        <Field
          label="Kopplungslink"
          required
          error={linkError}
          hint="Aus „zettel-server pair --role desktop“ oder der Verwaltungsseite des Servers (Rolle Desktop)."
        >
          <Input bind:value={link} placeholder="zettel://pair?…" autocomplete="off" spellcheck={false} />
        </Field>
        <Field label="Name dieses Rechners" required error={nameError} hint="So erscheint der Rechner in der Geräteverwaltung des Servers.">
          <Input bind:value={deviceName} placeholder="Büro-PC" autocomplete="off" />
        </Field>
        <Button type="submit" disabled={busy}>{busy ? "Kopple…" : "Koppeln"}</Button>
      </form>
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
