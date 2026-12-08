<script lang="ts">
  import CopyButton from "./CopyButton.svelte";

  type Row = { label: string; value: string; note?: string; mono?: boolean; copy?: boolean };
  let { rows }: { rows: Row[] } = $props();
</script>

<dl class="divide-y border-y">
  {#each rows as row (row.label)}
    <div class="grid gap-x-6 gap-y-0.5 py-2.5 text-sm sm:grid-cols-[13rem_minmax(0,1fr)] sm:items-start">
      <dt class="text-muted-foreground">{row.label}</dt>
      <dd class="flex min-w-0 items-start gap-2.5">
        <span class={["min-w-0 flex-1", row.mono ? "mono" : "font-semibold [overflow-wrap:anywhere]"]}>
          {row.value}{#if row.note}<span class="block text-[12.5px] font-normal text-muted-foreground">{row.note}</span>{/if}
        </span>
        {#if row.copy}<CopyButton text={row.value} ariaLabel="{row.label} kopieren" />{/if}
      </dd>
    </div>
  {/each}
</dl>
