<script lang="ts">
  import CopyButton from "./CopyButton.svelte";

  /** A command or value to copy, shown as it is typed. */
  let { text, ariaLabel }: { text: string; ariaLabel: string } = $props();
</script>

<div class="flex items-center gap-2.5 rounded-lg border bg-surface py-2 pr-2 pl-3.5">
  <code class="mono min-w-0 flex-1 select-all">{text}</code>
  <CopyButton {text} {ariaLabel} />
</div>
