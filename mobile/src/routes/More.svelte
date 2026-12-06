<script lang="ts">
  import { getVersion } from "@tauri-apps/api/app";
  import { isTauri } from "@tauri-apps/api/core";
  import Segmented from "$lib/ui/Segmented.svelte";
  import { theme, type ThemeMode } from "$lib/theme.svelte";
  import PageTitle from "../components/PageTitle.svelte";

  const THEME_ITEMS: { value: ThemeMode; label: string }[] = [
    { value: "system", label: "System" },
    { value: "light", label: "Hell" },
    { value: "dark", label: "Dunkel" },
  ];

  let themeMode = $state<string>(theme.mode);
  $effect(() => theme.set(themeMode as ThemeMode));

  const version = isTauri() ? getVersion() : Promise.resolve(null);
</script>

<PageTitle title="Mehr" />

<section class="divide-y rounded-xl bg-surface">
  <div class="flex items-center justify-between gap-3 px-4 py-3.5">
    <span class="font-bold">Verbindung</span>
    <span class="text-muted-foreground">Nicht gekoppelt</span>
  </div>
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
