<script lang="ts">
  import logo from "../../../../src/assets/brand/horizontal-on-dark.svg";

  type Props = {
    /** After "Server" in the bar: "Einrichtung", "Verwaltung". Without it only the mark shows. */
    suffix?: string;
  };
  let { suffix }: Props = $props();
</script>

<div class="flex items-center gap-3">
  <img src={logo} alt="Zettel" class="block w-[104px]" draggable="false" />
  {#if suffix}
    <span class="border-l border-sidebar-line pl-3 text-[13px] font-semibold whitespace-nowrap text-sidebar-muted">Server {suffix}</span>
  {/if}
</div>
