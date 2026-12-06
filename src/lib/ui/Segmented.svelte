<script lang="ts">
  import { cn } from "$lib/utils";

  type Props = {
    value: string;
    items: { value: string; label: string; disabled?: boolean }[];
    ariaLabel: string;
  };

  let { value = $bindable(), items, ariaLabel }: Props = $props();
</script>

<!-- data-field-describes: a Field around the group links its hint here (field-a11y). -->
<div role="group" aria-label={ariaLabel} data-field-describes class="inline-flex gap-0.5 rounded-md bg-muted p-[3px]">
  {#each items as item (item.value)}
    {@const pressed = item.value === value}
    <button
      type="button"
      aria-pressed={pressed}
      disabled={item.disabled}
      onclick={() => (value = item.value)}
      class={cn(
        "h-[30px] rounded-[7px] px-3 text-[13px] font-bold transition-colors disabled:pointer-events-none disabled:opacity-50",
        pressed
          ? "bg-background text-foreground shadow-[0_1px_2px_rgb(0_0_0/12%)]"
          : "text-muted-foreground enabled:hover:text-foreground",
      )}
    >
      {item.label}
    </button>
  {/each}
</div>
