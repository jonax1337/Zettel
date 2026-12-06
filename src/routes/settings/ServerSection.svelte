<script lang="ts">
  import { onMount, tick } from "svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, CheckField, ConfirmDialog, Field, FormSection, Input, Segmented, focusFirstInvalid, toast } from "$lib/ui";
  import { relaunchApp } from "$lib/device/relaunch";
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
  import {
    serverDeveloperSwitch,
    setConnectionMode,
    setServerDeveloperSwitch,
    storedConnectionMode,
    type ConnectionMode,
  } from "$lib/device/connection-mode";

  const MODES: { value: ConnectionMode; label: string }[] = [
    { value: "local", label: "Lokal" },
    { value: "connected", label: "Verbunden" },
  ];
  /** The mode this run started with; a change takes effect after a restart. */
  const runningMode: ConnectionMode = isConnected() ? "connected" : "local";

  let developer = $state(serverDeveloperSwitch());
  let address = $state<string | null>(null);
  let info = $state<ServerInfo | null>(null);
  let infoError = $state<string | null>(null);
  let link = $state("");
  let deviceName = $state("");
  let linkError = $state<string | null>(null);
  let nameError = $state<string | null>(null);
  let chosenMode = $state<string>(storedConnectionMode());
  let busy = $state(false);
  let restartOpen = $state(false);
  /** The developer switch went off during a connected run: the restart returns to the local data. */
  let leaving = $state(false);
  let form = $state<HTMLFormElement | null>(null);

  const notice = $derived(info ? timeZoneNotice(info.timeZone, localTimeZone()) : null);
  const canRestart = $derived(chosenMode !== runningMode && (chosenMode === "local" || address !== null));

  onMount(() => {
    if (developer) loadPairing();
  });

  async function loadPairing() {
    try {
      address = await coreServerAddress();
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
    if (!on && runningMode === "connected") {
      leaving = true;
      restartOpen = true;
      return;
    }
    setServerDeveloperSwitch(on);
    chosenMode = storedConnectionMode();
    if (on) loadPairing();
  }

  function keepRunning() {
    if (!leaving) return;
    leaving = false;
    developer = true;
  }

  async function pair(event: SubmitEvent) {
    event.preventDefault();
    linkError = link.trim() ? null : "Bitte den Kopplungslink einfügen.";
    nameError = deviceName.trim() ? null : "Bitte einen Namen für diesen Rechner angeben.";
    if (!linkError && !nameError) {
      busy = true;
      try {
        info = await pairCoreServer(link, deviceName);
        infoError = null;
        address = info.address;
        link = "";
        toast.success("Mit dem Zettel Server gekoppelt", info.address);
        return;
      } catch (e) {
        linkError = errorMessage(e);
      } finally {
        busy = false;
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
      chosenMode = "local";
      setConnectionMode("local");
      toast.success("Kopplung entfernt", "Am Server lässt sich das Gerät in der Geräteverwaltung sperren.");
      if (runningMode === "connected") restartOpen = true;
    } catch (e) {
      toast.error("Kopplung konnte nicht entfernt werden", errorMessage(e));
    } finally {
      busy = false;
    }
  }

  async function restart() {
    try {
      if (leaving) setServerDeveloperSwitch(false);
      else setConnectionMode(chosenMode === "connected" ? "connected" : "local");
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
    bind:checked={developer}
    label="Verbindung zu einem Zettel Server erlauben"
    hint="Ohne diesen Schalter arbeitet Zettel wie bisher nur mit den Daten auf diesem Rechner."
    onCheckedChange={toggleDeveloper}
  />

  {#if developer}
    {#if address}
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
    {:else}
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
    {/if}

    <div class="mt-5 space-y-2">
      <p class="text-sm font-semibold">Betriebsart</p>
      <Segmented bind:value={chosenMode} items={MODES} ariaLabel="Betriebsart" />
      {#if chosenMode === "connected" && !address}
        <p class="text-[12.5px] text-muted-foreground">Verbunden geht erst nach dem Koppeln.</p>
      {:else if canRestart}
        <p class="text-[12.5px] text-muted-foreground">Die Betriebsart wechselt beim Neustart.</p>
        <Button type="button" variant="outline" onclick={() => (restartOpen = true)}>Neu starten</Button>
      {/if}
    </div>
  {/if}
</FormSection>

<ConfirmDialog
  bind:open={restartOpen}
  title="Zettel neu starten?"
  description={leaving || chosenMode === "local"
    ? "Zettel startet neu und arbeitet dann wieder mit den Daten auf diesem Rechner."
    : "Zettel startet neu und arbeitet dann mit den Daten des Zettel Servers."}
  confirmLabel="Neu starten"
  cancelLabel="Abbrechen"
  onConfirm={restart}
  onCancel={keepRunning}
/>
