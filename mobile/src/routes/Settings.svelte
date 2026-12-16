<script lang="ts">
  import { getVersion } from "@tauri-apps/api/app";
  import { isTauri } from "@tauri-apps/api/core";
  import Button from "$lib/ui/Button.svelte";
  import ConfirmDialog from "$lib/ui/ConfirmDialog.svelte";
  import Segmented from "$lib/ui/Segmented.svelte";
  import { theme, type ThemeMode } from "$lib/theme.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import NavRow from "../components/NavRow.svelte";
  import PageTitle from "../components/PageTitle.svelte";
  import StartDemo from "../components/StartDemo.svelte";
  import { isTimeOp } from "../api";
  import { connection } from "../connection.svelte";
  import { outbox } from "../outbox.svelte";
  import { phoneTimer } from "../phone-timer.svelte";

  const THEME_ITEMS: { value: ThemeMode; label: string }[] = [
    { value: "system", label: "System" },
    { value: "light", label: "Hell" },
    { value: "dark", label: "Dunkel" },
  ];

  let themeMode = $state<string>(theme.mode);
  $effect(() => theme.set(themeMode as ThemeMode));

  const version = isTauri() ? getVersion() : Promise.resolve(null);

  let confirmUnpair = $state(false);

  const outboxDetail = $derived.by(() => {
    const unfinished = outbox.unfinished;
    if (unfinished.length === 0) return "Alles gesendet";
    const rejected = unfinished.filter((op) => op.state === "rejected").length;
    const waiting = unfinished.length - rejected;
    return [waiting > 0 && `${waiting} wartend`, rejected > 0 && `${rejected} abgelehnt`].filter(Boolean).join(", ");
  });

  const unpairLoss = $derived.by(() => {
    const unsent = outbox.unfinished;
    const entries = unsent.filter(isTimeOp).length;
    const receipts = unsent.length - entries;
    const things = [
      entries > 0 && (entries === 1 ? "ein Eintrag" : `${entries} Einträge`),
      receipts > 0 && (receipts === 1 ? "ein Beleg" : `${receipts} Belege`),
    ].filter(Boolean);
    const parts = [
      things.length > 0 && `${things.join(" und ")}, ${unsent.length === 1 ? "den" : "die"} der Server noch nicht bestätigt hat`,
      phoneTimer.timer && "der laufende Timer",
    ].filter(Boolean);
    return parts.length > 0 ? ` Verloren gehen dabei ${parts.join(", sowie ")}.` : "";
  });
  let unpairError = $state<string | null>(null);

  const checkText = $derived.by(() => {
    const check = connection.check;
    if (check.state === "checking") return "Prüfe …";
    if (check.state === "online") return check.server.version ? `Verbunden, Server ${check.server.version}` : "Verbunden";
    if (check.state === "failed") return errorMessage(check.error);
    return "";
  });

  async function unpair() {
    unpairError = null;
    try {
      await connection.unpair();
    } catch (e) {
      unpairError = errorMessage(e);
    }
  }
</script>

<PageTitle title="Einstellungen" />

<section class="mb-4 divide-y rounded-xl bg-surface" aria-label="Verbindung">
  {#if !connection.info}
    <div class="flex items-center justify-between gap-3 px-4 py-3">
      <div class="min-w-0">
        <p class="font-bold">Verbindung</p>
        <p class="text-sm text-muted-foreground">Nicht gekoppelt</p>
      </div>
      {#if connection.loaded}
        <Button href="/einstellungen/koppeln">Koppeln</Button>
      {/if}
    </div>
    {#if connection.loaded}
      <div class="px-4 py-3">
        <p class="mb-3 text-sm text-muted-foreground">Ohne Server lässt sich die App mit Beispieldaten ausprobieren.</p>
        <StartDemo />
      </div>
    {/if}
  {:else if connection.info.demo}
    <div class="px-4 py-3">
      <p class="font-bold">Demo</p>
      <p class="text-sm text-muted-foreground">
        Beispieldaten auf diesem Telefon, ohne Server. Was hier erfasst wird, bleibt auf dem Telefon und wird mit der
        Demo gelöscht.
      </p>
    </div>
    <div class="flex gap-2 px-4 py-3">
      <Button href="/einstellungen/koppeln">Koppeln</Button>
      <Button variant="outline" onclick={unpair}>Demo beenden</Button>
    </div>
    {#if unpairError}
      <p class="px-4 py-3 text-sm text-destructive" role="alert">{unpairError}</p>
    {/if}
  {:else}
    <div class="px-4 py-3">
      <p class="font-bold">{connection.info.serverName ?? "Zettel Server"}</p>
      <p class="truncate text-sm text-muted-foreground">{connection.info.server}</p>
      <p
        class={["mt-1 text-sm", connection.check.state === "failed" ? "text-destructive" : "text-muted-foreground"]}
        role="status"
      >
        {checkText}
      </p>
    </div>
    <div class="flex gap-2 px-4 py-3">
      <Button variant="outline" onclick={() => connection.verify()} disabled={connection.check.state === "checking"}>
        Prüfen
      </Button>
      <Button variant="destructive" onclick={() => (confirmUnpair = true)}>Entkoppeln</Button>
    </div>
    {#if unpairError}
      <p class="px-4 py-3 text-sm text-destructive" role="alert">{unpairError}</p>
    {/if}
  {/if}
</section>

{#if connection.info}
  <ul class="mb-4 divide-y rounded-xl bg-surface">
    <NavRow href="/einstellungen/ausgangskorb" label="Ausgangskorb" detail={outboxDetail} />
  </ul>
{/if}

<section class="divide-y rounded-xl bg-surface">
  <div class="flex items-center justify-between gap-3 px-4 py-3">
    <span class="font-bold">Darstellung</span>
    <Segmented bind:value={themeMode} items={THEME_ITEMS} ariaLabel="Darstellung" />
  </div>
  {#await version then number}
    {#if number}
      <div class="flex items-center justify-between gap-3 px-4 py-3.5">
        <span class="font-bold">Version</span>
        <span class="text-muted-foreground tabular-nums">{number}</span>
      </div>
    {/if}
  {/await}
</section>

<ConfirmDialog
  bind:open={confirmUnpair}
  title="Entkoppeln?"
  description={`Das Telefon vergisst den Server, sein Token und alles, was es von ihm gelesen hat. Am Server bleibt es eingetragen; sperren lässt es sich dort in der Geräteverwaltung.${unpairLoss}`}
  confirmLabel="Entkoppeln"
  destructive
  onConfirm={unpair}
/>
