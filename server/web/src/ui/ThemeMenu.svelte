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

  // After a pointer pick, Chrome carries the keyboard focus ring over to the trigger when the menu was opened by keyboard; the ring is for keyboard use only.
  let lastInputWasPointer = false;
  const keepFocusOffAfterPointer = (event: Event) => {
    if (lastInputWasPointer) event.preventDefault();
  };
</script>

<svelte:window onpointerdowncapture={() => (lastInputWasPointer = true)} onkeydowncapture={() => (lastInputWasPointer = false)} />

<DropdownMenu
  triggerLabel={`Darstellung: ${current.label}`}
  triggerClass={BAR_BUTTON}
  onCloseAutoFocus={keepFocusOffAfterPointer}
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
