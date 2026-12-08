<script lang="ts">
  import { Check, Monitor, Moon, Sun } from "$lib/brand-icons";
  import DropdownItem from "$lib/ui/DropdownItem.svelte";
  import DropdownMenu from "$lib/ui/DropdownMenu.svelte";
  import { theme, type ThemeMode } from "$lib/theme.svelte";
  import { BAR_BUTTON } from "./bar";

  const MODES: { mode: ThemeMode; label: string; icon: typeof Sun }[] = [
    { mode: "light", label: "Hell", icon: Sun },
    { mode: "dark", label: "Dunkel", icon: Moon },
    { mode: "system", label: "System", icon: Monitor },
  ];
  const current = $derived(MODES.find((m) => m.mode === theme.mode)!);
</script>

<DropdownMenu
  triggerLabel={`Darstellung: ${current.label}`}
  triggerClass={BAR_BUTTON}
>
  {#snippet trigger()}
    <current.icon class="size-4" />
    {current.label}
  {/snippet}
  {#each MODES as { mode, label, icon: Icon } (mode)}
    <DropdownItem onSelect={() => theme.set(mode)}>
      <Icon />
      {label}
      {#if mode === theme.mode}<Check class="ml-auto" />{/if}
    </DropdownItem>
  {/each}
</DropdownMenu>
