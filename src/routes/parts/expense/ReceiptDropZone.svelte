<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { onMount } from "svelte";
  import { open as openDialog } from "$lib/device/dialog";
  import { pathsForCore } from "$lib/device/upload";
  import { Button, toast } from "$lib/ui";
  import { FileUp, Loader2 } from "$lib/brand-icons";
  import { RECEIPT_FILE_FILTER, splitDroppedReceipts } from "$lib/expense-documents";
  import { listenForFileDrop } from "../entity/file-drop";
  import { pluralize } from "../entity/format";

  type Props = {
    importing: boolean;
    /** The readable receipts among the dropped or picked files, at least one. */
    /** Paths the core can use: connected, those of the copies the server keeps. */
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
  let uploading = $state(false);

  /** A connected app sends the files to the server first; the parent gets the paths the core can use. */
  async function deliver(paths: string[]) {
    if (uploading) {
      toast.warning("Bitte warte kurz", "Die vorigen Belege werden noch hochgeladen.");
      return;
    }
    uploading = true;
    try {
      onFiles(await pathsForCore(paths, "document"));
    } catch (e) {
      toast.error("Beleg konnte nicht hochgeladen werden", errorMessage(e));
    } finally {
      uploading = false;
    }
  }

  function handleDrop(paths: string[]) {
    const { receipts, unsupportedCount } = splitDroppedReceipts(paths);
    if (unsupportedCount > 0) {
      toast.warning(
        `${unsupportedCount} ${pluralize(unsupportedCount, "Datei", "Dateien")} übersprungen`,
        "Belege sind PDFs, E-Rechnungen als XML oder Bilder (JPG, PNG, HEIC, TIFF, WebP).",
      );
    }
    if (receipts.length > 0) void deliver(receipts);
  }

  async function pickFiles() {
    try {
      const selected = await openDialog({ multiple, directory: false, filters: [RECEIPT_FILE_FILTER] });
      const paths = typeof selected === "string" ? [selected] : (selected ?? []);
      if (paths.length > 0) await deliver(paths);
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
  {#if importing || uploading}
    <Loader2 class="size-5 shrink-0 animate-spin" />
    <span>{uploading ? "Beleg wird hochgeladen…" : busyLabel}</span>
  {:else}
    <FileUp class="size-5 shrink-0" />
    <div class="min-w-0">
      <span class="font-semibold text-foreground">{title}</span>
      {hint}
    </div>
    <Button type="button" variant="outline" class="ml-auto" onclick={pickFiles}>Datei wählen</Button>
  {/if}
</div>
