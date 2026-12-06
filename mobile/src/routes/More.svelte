<script lang="ts">
  import { getVersion } from "@tauri-apps/api/app";
  import { isTauri } from "@tauri-apps/api/core";
  import Button from "$lib/ui/Button.svelte";
  import ConfirmDialog from "$lib/ui/ConfirmDialog.svelte";
  import Segmented from "$lib/ui/Segmented.svelte";
  import { theme, type ThemeMode } from "$lib/theme.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import PageTitle from "../components/PageTitle.svelte";
  import { connection } from "../connection.svelte";

  const THEME_ITEMS: { value: ThemeMode; label: string }[] = [
    { value: "system", label: "System" },
    { value: "light", label: "Hell" },
    { value: "dark", label: "Dunkel" },
  ];

  let themeMode = $state<string>(theme.mode);
  $effect(() => theme.set(themeMode as ThemeMode));

  const version = isTauri() ? getVersion() : Promise.resolve(null);

  let confirmUnpair = $state(false);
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

<PageTitle title="Mehr" />

<section class="mb-4 divide-y rounded-xl bg-surface" aria-label="Verbindung">
  {#if !connection.info}
    <div class="flex items-center justify-between gap-3 px-4 py-3">
      <div class="min-w-0">
        <p class="font-bold">Verbindung</p>
        <p class="text-sm text-muted-foreground">Nicht gekoppelt</p>
      </div>
      {#if connection.loaded}
        <Button href="/mehr/koppeln">Koppeln</Button>
      {/if}
    </div>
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
  description="Das Telefon vergisst den Server und sein Token. Am Server bleibt es eingetragen; sperren lässt es sich dort in der Geräteverwaltung."
  confirmLabel="Entkoppeln"
  destructive
  onConfirm={unpair}
/>
