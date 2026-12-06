<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { onMount } from "svelte";
  import { pathsForCore, pickFiles, type PickedFile } from "$lib/device/upload";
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
  async function deliver(files: PickedFile[]) {
    if (uploading) {
      toast.warning("Bitte warte kurz", "Die vorigen Belege werden noch hochgeladen.");
      return;
    }
    uploading = true;
    try {
      onFiles(await pathsForCore(files, "document"));
    } catch (e) {
      toast.error("Beleg konnte nicht hochgeladen werden", errorMessage(e));
    } finally {
      uploading = false;
    }
  }

  function handleDrop(files: PickedFile[]) {
    const { receipts, unsupportedCount } = splitDroppedReceipts(files.map((file) => file.path));
    if (unsupportedCount > 0) {
      toast.warning(
        `${unsupportedCount} ${pluralize(unsupportedCount, "Datei", "Dateien")} übersprungen`,
        "Belege sind PDFs, E-Rechnungen als XML oder Bilder (JPG, PNG, HEIC, TIFF, WebP).",
      );
    }
    if (receipts.length > 0) void deliver(files.filter((file) => receipts.includes(file.path)));
  }

  async function chooseFiles() {
    try {
      const picked = await pickFiles({ multiple, filters: [RECEIPT_FILE_FILTER] });
      if (picked.length > 0) await deliver(picked);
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
    <Button type="button" variant="outline" class="ml-auto" onclick={chooseFiles}>Datei wählen</Button>
  {/if}
</div>
