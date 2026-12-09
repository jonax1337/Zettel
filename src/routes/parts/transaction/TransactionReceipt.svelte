<script lang="ts">
  import { openStoredFile } from "$lib/device/download";
  import { Button, toast } from "$lib/ui";
  import { errorMessage } from "$lib/utils/error-message";
  import { fileNameOf } from "../bank/statement-summary";
  import ReceiptDropZone from "../expense/ReceiptDropZone.svelte";

  type Props = {
    /** The Beleg already stored with the Vorgang. */
    storedPath: string | null;
    /** A file picked but not yet copied; the page copies it when it saves. */
    pendingSource: string | null;
    onAttach: (path: string) => void;
    onRemove: () => void;
  };
  let { storedPath, pendingSource, onAttach, onRemove }: Props = $props();

  function attachFirst([path, ...more]: string[]) {
    if (more.length > 0) toast.warning("Nur ein Beleg pro Vorgang", "Die erste Datei wird verwendet.");
    onAttach(path);
  }

  async function openStored(path: string) {
    try {
      await openStoredFile(path);
    } catch (e) {
      toast.error("Beleg konnte nicht geöffnet werden", errorMessage(e));
    }
  }
</script>

<ReceiptDropZone
  importing={false}
  multiple={false}
  onFiles={attachFirst}
  title="Beleg hierher ziehen."
  hint="PDF, E-Rechnung (XML) oder Foto, zum Beispiel der Kassenbon oder der Steuerbescheid."
/>
{#if pendingSource}
  <p class="mt-2 text-[13px] text-muted-foreground">
    {fileNameOf(pendingSource)} wird beim Speichern abgelegt.
  </p>
{:else if storedPath}
  <p class="mt-2 text-[13px] text-muted-foreground" title={storedPath}>Beleg: {fileNameOf(storedPath)}</p>
{/if}
{#if storedPath || pendingSource}
  <div class="mt-1 flex gap-1">
    {#if storedPath && !pendingSource}
      <Button type="button" variant="outline" size="sm" onclick={() => openStored(storedPath)}>Öffnen</Button>
    {/if}
    <Button type="button" variant="ghost" size="sm" onclick={onRemove}>
      {pendingSource ? "Auswahl verwerfen" : "Beleg entfernen"}
    </Button>
  </div>
{/if}
