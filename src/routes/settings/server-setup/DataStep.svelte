<script lang="ts">
  import { onMount } from "svelte";
  import { ArrowRight } from "$lib/brand-icons";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, FormSection } from "$lib/ui";
  import {
    RestoreRunningError,
    takeOverData,
    takeOverUnderway,
    waitForRestore,
    type TakenOver,
  } from "../server-setup-run";
  import {
    TAKEOVER_REPLACES_NOTE,
    dataChoices,
    takeOverUnavailableReason,
    type DataChoice,
    type DataContext,
  } from "../server-setup-state";
  import StepButtons from "./StepButtons.svelte";

  type Props = {
    context: DataContext;
    /** The server has data of its own that a takeover replaces. */
    replacesData: boolean;
    onNext: () => void;
  };
  let { context, replacesData, onNext }: Props = $props();

  const choices = $derived(dataChoices(context));
  const unavailable = $derived(takeOverUnavailableReason(context));

  let picked = $state<DataChoice>("empty");
  // A choice the context does not offer (the sandbox, a connected app) falls back to the first one that it does.
  $effect.pre(() => {
    if (!choices.includes(picked)) picked = choices[0];
  });
  let busy = $state(false);
  let failure = $state<string | null>(null);
  let taken = $state<TakenOver | null>(null);
  /** A takeover of an earlier run is going on at the server; this one waits for it. */
  let waitingForServer = $state(false);
  let doneByEarlierRun = $state(false);

  const done = $derived(taken !== null || doneByEarlierRun);

  // The assistant was left while the takeover ran: this step is its view again, not the offer of a second one.
  onMount(() => {
    const underway = takeOverUnderway();
    if (!underway) return;
    picked = "takeOver";
    void follow(underway);
  });

  async function follow(pending: Promise<TakenOver>) {
    busy = true;
    failure = null;
    try {
      taken = await pending;
    } catch (e) {
      if (e instanceof RestoreRunningError) await waitForEarlierRun();
      else failure = errorMessage(e);
    } finally {
      busy = false;
    }
  }

  async function waitForEarlierRun() {
    waitingForServer = true;
    try {
      await waitForRestore();
      doneByEarlierRun = true;
    } catch (e) {
      failure = errorMessage(e);
    } finally {
      waitingForServer = false;
    }
  }

  const takeOver = () => follow(takeOverData(context));
</script>

<FormSection level={3} title="Daten" description="Womit der Server anfängt.">
  {#if doneByEarlierRun}
    <p class="text-sm font-semibold" role="status">Die Daten liegen jetzt auf dem Server. Die Übernahme lief schon, Zettel hat auf sie gewartet.</p>
  {:else if taken}
    <div class="space-y-2 text-sm" role="status">
      <p class="font-semibold">Die Daten dieses PCs liegen jetzt auf dem Server.</p>
      <p class="text-muted-foreground">
        Die Kopie, die Zettel dafür angelegt hat, bleibt als Sicherung liegen:
        <code class="[overflow-wrap:anywhere]">{taken.backupPath}</code>
      </p>
      {#each taken.report.warnings as warning (warning)}
        <p class="text-status-warn">{warning}</p>
      {/each}
    </div>
  {:else}
    <fieldset class="space-y-2" disabled={busy}>
      <legend class="sr-only">Womit der Server anfängt</legend>
      {#if choices.includes("takeOver")}
        <label class="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm select-none has-[:checked]:border-primary">
          <input type="radio" name="server-data" class="mt-1 accent-primary" value="takeOver" bind:group={picked} />
          <span>
            <span class="block font-semibold">Daten dieses PCs übernehmen</span>
            <span class="block text-[12.5px] text-muted-foreground">
              Zettel legt zuerst ein Backup in den Backup-Ordner dieser App an. Diese Datei ist deine Sicherung; genau sie spielt Zettel dann in den Server ein.
            </span>
          </span>
        </label>
      {/if}
      <label class="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm select-none has-[:checked]:border-primary">
        <input type="radio" name="server-data" class="mt-1 accent-primary" value="empty" bind:group={picked} />
        <span>
          <span class="block font-semibold">Leer anfangen</span>
          <span class="block text-[12.5px] text-muted-foreground">
            Der Server startet ohne Daten. Die Daten auf diesem PC bleiben unverändert.
          </span>
        </span>
      </label>
    </fieldset>
    {#if unavailable}
      <p class="mt-3 text-[13px] text-muted-foreground">{unavailable}</p>
    {/if}
    {#if replacesData && picked === "takeOver"}
      <p class="mt-3 text-sm text-status-warn" role="note">{TAKEOVER_REPLACES_NOTE}</p>
    {/if}
    {#if waitingForServer}
      <p class="mt-3 text-sm" role="status">Auf dem Server läuft schon eine Übernahme. Zettel wartet, bis sie fertig ist.</p>
    {/if}
    {#if failure}
      <p class="mt-3 text-sm text-destructive" role="alert">{failure}</p>
    {/if}
  {/if}
</FormSection>

<StepButtons disabled={busy}>
  {#if done || picked === "empty"}
    <Button type="button" disabled={busy} onclick={onNext}>
      {done ? "Weiter" : "Leer anfangen"}
      <ArrowRight class="size-4" />
    </Button>
  {:else}
    <Button type="button" disabled={busy} onclick={takeOver}>{busy ? "Übernehme…" : "Daten übernehmen"}</Button>
  {/if}
</StepButtons>
