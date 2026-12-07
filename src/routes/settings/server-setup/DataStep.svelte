<script lang="ts">
  import { ArrowRight } from "$lib/brand-icons";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, FormSection } from "$lib/ui";
  import { takeOverData, type TakenOver } from "../server-setup-run";
  import {
    dataChoices,
    takeOverUnavailableReason,
    type DataChoice,
    type DataContext,
  } from "../server-setup-state";
  import StepButtons from "./StepButtons.svelte";

  type Props = {
    context: DataContext;
    onNext: () => void;
  };
  let { context, onNext }: Props = $props();

  const choices = $derived(dataChoices(context));
  const unavailable = $derived(takeOverUnavailableReason(context));

  let picked = $state<DataChoice>("empty");
  // Without the choice of the takeover there is only the empty start; with it, the takeover is the first.
  $effect.pre(() => {
    if (!choices.includes(picked)) picked = choices[0];
  });
  let busy = $state(false);
  let failure = $state<string | null>(null);
  let taken = $state<TakenOver | null>(null);

  async function takeOver() {
    busy = true;
    failure = null;
    try {
      taken = await takeOverData(context);
    } catch (e) {
      failure = errorMessage(e);
    } finally {
      busy = false;
    }
  }
</script>

<FormSection level={3} title="Daten" description="Womit der Server anfängt.">
  {#if taken}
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
    {#if failure}
      <p class="mt-3 text-sm text-destructive" role="alert">{failure}</p>
    {/if}
  {/if}
</FormSection>

<StepButtons disabled={busy}>
  {#if taken || picked === "empty"}
    <Button type="button" disabled={busy} onclick={onNext}>
      {taken ? "Weiter" : "Leer anfangen"}
      <ArrowRight class="size-4" />
    </Button>
  {:else}
    <Button type="button" disabled={busy} onclick={takeOver}>{busy ? "Übernehme…" : "Daten übernehmen"}</Button>
  {/if}
</StepButtons>
