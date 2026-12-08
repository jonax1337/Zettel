<script lang="ts">
  import { onMount } from "svelte";
  import { Check, Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import FormSection from "$lib/ui/FormSection.svelte";
  import type { SetupApi } from "../api";
  import type { RestoreReport, SetupInfo } from "../contract";
  import Notice from "../ui/Notice.svelte";
  import StepActions from "../ui/StepActions.svelte";
  import { summarize } from "./setup-flow";

  type Props = {
    api: SetupApi;
    info: SetupInfo;
    imported: RestoreReport | null;
    codes: number;
    onFinished: () => void;
    onBack: () => void;
    fail: (e: unknown) => string | null;
  };
  let { api, info, imported, codes, onFinished, onBack, fail }: Props = $props();

  let busy = $state(false);
  let formError = $state<string | null>(null);
  // A device pairs while the earlier steps are open, so the count is read again when the summary comes up.
  let freshPairedDevices = $state<number | null>(null);
  const rows = $derived(summarize(info, imported !== null, codes, freshPairedDevices ?? info.pairedDevices));

  onMount(async () => {
    try {
      freshPairedDevices = (await api.info()).pairedDevices;
    } catch {
      // The summary keeps the count it has; "Fertig" shows the failure of a server that is gone.
    }
  });

  async function finish() {
    busy = true;
    formError = null;
    try {
      await api.finish();
      onFinished();
    } catch (e) {
      formError = fail(e);
    } finally {
      busy = false;
    }
  }
</script>

<FormSection title="Abschluss" description="Das ist eingerichtet. Mit „Fertig“ schließt du die Einrichtung: Danach lässt sich diese Seite nicht mehr öffnen.">
  <dl class="divide-y rounded-lg border">
    {#each rows as row (row.label)}
      <div class="flex items-start gap-3 px-4 py-3 text-sm">
        <span class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-status-ok-bg text-status-ok"><Check class="size-3" /></span>
        <div class="min-w-0">
          <dt class="font-bold">{row.label}</dt>
          <dd class="text-muted-foreground [overflow-wrap:anywhere]">{row.value}</dd>
        </div>
      </div>
    {/each}
  </dl>
  {#if formError}<Notice tone="bad" class="mt-4">{formError}</Notice>{/if}
</FormSection>

<StepActions back={onBack} {busy}>
  <Button type="button" disabled={busy} onclick={finish}>
    {#if busy}<Loader2 class="size-4 animate-spin" />Schließe ab…{:else}Fertig{/if}
  </Button>
</StepActions>
