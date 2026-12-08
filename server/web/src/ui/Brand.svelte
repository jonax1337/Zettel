<script lang="ts">
  import logo from "../../../../src/assets/brand/horizontal-on-dark.svg";

  type Props = {
    /** The name of the page next to the mark, one word: "Servereinrichtung", "Serververwaltung". Without it only the mark shows. */
    label?: string;
  };
  let { label }: Props = $props();
</script>

<div class="flex items-center gap-3">
  <img src={logo} alt="Zettel" class="block w-[104px]" draggable="false" />
  {#if label}
    <span class="border-l border-sidebar-line pl-3 text-[13px] font-semibold whitespace-nowrap text-sidebar-muted">{label}</span>
  {/if}
</div>
