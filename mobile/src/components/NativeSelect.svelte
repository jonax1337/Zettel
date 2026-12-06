<script lang="ts">
  import ChevronDown from "$lib/brand-icons/ChevronDown.svelte";
  import { cn } from "$lib/utils";

  // The phone's own picker: a list as large as the screen, reliable under a finger.
  type Props = {
    items: { value: string; label: string }[];
    value: string;
    placeholder: string;
    disabled?: boolean;
  };

  let { items, value = $bindable(), placeholder, disabled = false }: Props = $props();
</script>

<div class="relative">
  <select
    bind:value
    {disabled}
    class={cn(
      "border-input bg-paper h-9 w-full appearance-none truncate rounded-md border py-1 pr-9 pl-3 text-sm outline-none",
      "focus-visible:border-ring focus-visible:ring-ring/20 focus-visible:ring-[3px] aria-invalid:border-destructive disabled:opacity-50",
      value === "" && "text-muted-foreground",
    )}
  >
    <option value="" disabled>{placeholder}</option>
    {#each items as item (item.value)}
      <option value={item.value}>{item.label}</option>
    {/each}
  </select>
  <ChevronDown class="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 opacity-50" />
</div>
