<script lang="ts">
  import Button from "$lib/ui/Button.svelte";
  import { cancelScan } from "../scanner.svelte";
</script>

<!-- Drawn over the camera, which shows through the transparent page. -->
<div class="scan-overlay fixed inset-0 z-50 flex flex-col items-center justify-between px-6 pt-[calc(var(--inset-top)+24px)] pb-[calc(var(--inset-bottom)+24px)] text-white">
  <p class="rounded-full bg-black/60 px-4 py-2 text-center text-sm font-bold">QR-Code des Servers ins Bild halten</p>
  <div class="aspect-square w-3/4 max-w-72 rounded-3xl border-4 border-white/90" aria-hidden="true"></div>
  <Button size="lg" variant="outline" class="w-full max-w-72 border-white/70 bg-black/60 text-white" onclick={cancelScan}>Abbrechen</Button>
</div>
