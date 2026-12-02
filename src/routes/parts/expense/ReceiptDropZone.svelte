<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { onMount } from "svelte";
  import { open as openDialog } from "@tauri-apps/plugin-dialog";
  import { Button, toast } from "$lib/ui";
  import { FileUp, Loader2 } from "$lib/brand-icons";
  import { RECEIPT_FILE_FILTER, splitDroppedReceipts } from "$lib/expense-documents";
  import { listenForFileDrop } from "../entity/file-drop";
  import { pluralize } from "../entity/format";

  type Props = {
    importing: boolean;
    /** The readable receipts among the dropped or picked files, at least one. */
    onFiles: (paths: string[]) => void;
    multiple?: boolean;
    title?: string;
    hint?: string;
    busyLabel?: string;
    class?: string;
  };
  let {
    importing,
    onFiles,
    multiple = true,
    title = "Beleg hierher ziehen.",
    hint = "PDF, E-Rechnung (XML) oder Foto: Zettel liest Lieferant, Datum und Betrag aus.",
    busyLabel = "Beleg wird gelesen…",
    class: klass = "",
  }: Props = $props();

  let dropHover = $state(false);

  function handleDrop(paths: string[]) {
    const { receipts, unsupportedCount } = splitDroppedReceipts(paths);
    if (unsupportedCount > 0) {
      toast.warning(
        `${unsupportedCount} ${pluralize(unsupportedCount, "Datei", "Dateien")} übersprungen`,
        "Belege sind PDFs, E-Rechnungen als XML oder Bilder (JPG, PNG, HEIC, TIFF, WebP).",
      );
    }
    if (receipts.length > 0) onFiles(receipts);
  }

  async function pickFiles() {
    try {
      const selected = await openDialog({ multiple, directory: false, filters: [RECEIPT_FILE_FILTER] });
      const paths = typeof selected === "string" ? [selected] : (selected ?? []);
      if (paths.length > 0) onFiles(paths);
    } catch (e) {
      toast.error("Datei-Dialog fehlgeschlagen", errorMessage(e));
    }
  }

  onMount(() => listenForFileDrop({ onHover: (over) => (dropHover = over), onDrop: handleDrop }));
</script>

<div
  class="flex items-center gap-3.5 rounded-xl border-[1.5px] border-dashed px-4 py-3.5 text-sm text-muted-foreground transition-colors {dropHover
    ? 'border-ring bg-surface'
    : 'border-input'} {klass}"
>
  {#if importing}
    <Loader2 class="size-5 shrink-0 animate-spin" />
    <span>{busyLabel}</span>
  {:else}
    <FileUp class="size-5 shrink-0" />
    <div class="min-w-0">
      <span class="font-semibold text-foreground">{title}</span>
      {hint}
    </div>
    <Button type="button" variant="outline" class="ml-auto" onclick={pickFiles}>Datei wählen</Button>
  {/if}
</div>
