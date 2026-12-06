<script lang="ts" module>
  // Outlive the page: leaving it while a receipt is handed over must not free the camera, whose
  // next photo the handover's tidying would remove, nor hide that the handover failed.
  let preparing = $state(false);
  let error = $state<string | null>(null);
</script>

<script lang="ts">
  import Camera from "$lib/brand-icons/Camera.svelte";
  import FileUp from "$lib/brand-icons/FileUp.svelte";
  import Button from "$lib/ui/Button.svelte";
  import ConfirmDialog from "$lib/ui/ConfirmDialog.svelte";
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import { formatDateTime } from "$lib/utils/date";
  import { errorMessage } from "$lib/utils/error-message";
  import { isReceiptOp, type Overview, type ReceiptOp } from "../api";
  import PageTitle from "../components/PageTitle.svelte";
  import ReceiptRow from "../components/ReceiptRow.svelte";
  import RequiresPairing from "../components/RequiresPairing.svelte";
  import { isDiscardable, outbox } from "../outbox.svelte";
  import { loadWhilePaired, Reading } from "../reading.svelte";
  import { ACCEPTED_FILES, queueReceipt } from "../receipt-capture";

  // How many receipts wait in the Eingang folder; a sent one counts there once it arrived.
  const overview = new Reading<Overview>({ kind: "overview" });
  loadWhilePaired(() => overview);
  $effect(() => outbox.onSent(() => void overview.load()));

  let camera: HTMLInputElement;
  let picker: HTMLInputElement;
  let cameraClosed = $state(false);
  let confirmOpen = $state(false);
  let toDiscard = $state<ReceiptOp | null>(null);

  // Newest first: the photo just taken is at the top.
  const receipts = $derived(outbox.ops.filter(isReceiptOp).reverse());
  const waiting = $derived(receipts.some((op) => op.state === "waiting" || op.state === "sending"));
  const toRecord = $derived(overview.data?.receipts.toRecord);

  async function take(event: Event & { currentTarget: HTMLInputElement }) {
    cameraClosed = false;
    const input = event.currentTarget;
    const file = input.files?.[0];
    // Emptied, so the same file can be chosen again.
    input.value = "";
    if (!file) return;
    preparing = true;
    error = null;
    try {
      await queueReceipt(file);
      await outbox.changed();
    } catch (e) {
      error = errorMessage(e);
    } finally {
      preparing = false;
    }
  }

  function askDiscard(op: ReceiptOp) {
    toDiscard = op;
    confirmOpen = true;
  }

  async function discard() {
    if (!toDiscard) return;
    try {
      await outbox.discard(toDiscard.opId);
    } catch (e) {
      error = errorMessage(e);
    }
  }
</script>

<PageTitle title="Belege" subtitle="Fotos und Dateien gehen in den Eingang der Desktop-App; erfasst werden sie dort." />
<RequiresPairing message="Fotografierte Belege gehen von hier in den Eingang der Desktop-App, sobald die App mit einem Zettel Server gekoppelt ist.">
  <!-- Closing the camera, or a camera the user did not allow, comes back as "cancel". -->
  <input
    bind:this={camera}
    type="file"
    accept="image/*"
    capture="environment"
    class="hidden"
    onchange={take}
    oncancel={() => (cameraClosed = true)}
  />
  <input bind:this={picker} type="file" accept={ACCEPTED_FILES} class="hidden" onchange={take} />
  <div class="mb-4 flex flex-col gap-2">
    <Button
      size="lg"
      onclick={() => {
        cameraClosed = false;
        camera.click();
      }}
      disabled={preparing}
    >
      <Camera />
      Foto aufnehmen
    </Button>
    <Button variant="outline" size="lg" onclick={() => picker.click()} disabled={preparing}>
      <FileUp />
      Datei wählen
    </Button>
  </div>
  {#if preparing}
    <p class="mb-3 text-sm text-muted-foreground" role="status">Der Beleg wird vorbereitet …</p>
  {/if}
  {#if error}
    <p class="mb-3 text-sm text-destructive" role="alert">{error}</p>
  {:else if cameraClosed}
    <p class="mb-3 text-sm text-muted-foreground" role="status">
      Kein Foto aufgenommen. Öffnet sich die Kamera nicht, braucht Zettel die Erlaubnis dafür in den Einstellungen des
      Telefons; ein Foto aus der Galerie geht über „Datei wählen“.
    </p>
  {/if}
  {#if outbox.lastError && waiting}
    <p class="mb-3 text-sm text-status-warn" role="status">
      {outbox.lastError}
      {#if outbox.retryAt}Nächster Versuch {formatDateTime(outbox.retryAt)}.{/if}
    </p>
  {/if}
  {#if toRecord !== undefined}
    <p class="mb-4 text-sm text-muted-foreground">
      Im Eingang am Rechner zu erfassen: <b class="text-foreground tabular-nums">{toRecord}</b>
    </p>
  {/if}

  <h2 class="mb-2 text-base font-bold">Von diesem Telefon</h2>
  {#if receipts.length > 0}
    <ul class="divide-y rounded-xl bg-surface">
      {#each receipts as op (op.opId)}
        <ReceiptRow {op} onDiscard={isDiscardable(op) ? () => askDiscard(op) : undefined} />
      {/each}
    </ul>
  {:else}
    <EmptyState message="Noch keine Belege von diesem Telefon. Gesendete bleiben sieben Tage sichtbar." />
  {/if}
</RequiresPairing>

<ConfirmDialog
  bind:open={confirmOpen}
  title="Beleg verwerfen?"
  description={toDiscard?.attempted
    ? "Er ging schon an den Server, ohne dass eine Antwort kam; vielleicht liegt er dort bereits im Eingang. Verworfen wird die Kopie auf dem Telefon."
    : "Die Datei wird vom Telefon gelöscht und nicht gesendet."}
  confirmLabel="Verwerfen"
  destructive
  onConfirm={discard}
/>
