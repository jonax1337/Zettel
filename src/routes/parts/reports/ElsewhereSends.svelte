<script lang="ts">
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { listTenants, type TenantEntry } from "$lib/device/data-set";
  import type { PendingEricFiling } from "$lib/elster/eric";
  import { dataSetName, discardPendingEricFiling, saveEricProtocol } from "$lib/elster/eric-pending";
  import { Button, ConfirmDialog, toast } from "$lib/ui";
  import { errorMessage } from "$lib/utils/error-message";
  import Notice from "./Notice.svelte";

  type KeptSend = PendingEricFiling & { id: string };
  type Props = {
    /** Accepted sends of another data set: Zettel records them only there. */
    sends: PendingEricFiling[];
    disabled: boolean;
    onDiscarded: () => void;
  };
  let { sends, disabled, onDiscarded }: Props = $props();

  let tenants = $state<TenantEntry[]>([]);
  let discarding = $state<KeptSend | null>(null);
  let confirmOpen = $state(false);
  /** Sends whose protocol was saved here: discarding them loses nothing more. */
  const saved = new SvelteSet<string>();

  const kept = $derived(sends.filter((send): send is KeptSend => send.id !== null));

  onMount(() => {
    // Without the tenants a send is named by its key; nothing else depends on them.
    listTenants()
      .then((list) => (tenants = list))
      .catch(() => {});
  });

  async function save(send: KeptSend) {
    try {
      const path = await saveEricProtocol(send);
      if (path) {
        saved.add(send.id);
        toast.success("Übermittlungsprotokoll gespeichert", path);
      }
    } catch (e) {
      toast.error("Übermittlungsprotokoll nicht gespeichert", errorMessage(e));
    }
  }

  function protocolNote(send: KeptSend): string {
    if (send.protocolPath === null) return "";
    return saved.has(send.id)
      ? " Das Übermittlungsprotokoll hast du gespeichert."
      : " Das Übermittlungsprotokoll ist noch nicht gespeichert: Brich ab und wähle „Protokoll speichern…“, sonst ist es weg.";
  }

  function askDiscard(send: KeptSend) {
    discarding = send;
    confirmOpen = true;
  }

  async function discard() {
    if (discarding === null) return;
    const send = discarding;
    try {
      await discardPendingEricFiling(send);
      toast.success("Abgabe verworfen", `Transferticket ${send.transferTicket}`);
      onDiscarded();
    } catch (e) {
      toast.error("Abgabe nicht verworfen", errorMessage(e));
    }
  }
</script>

<Notice tone="warn">
  ELSTER hat {kept.length === 1 ? "eine Abgabe" : `${kept.length} Abgaben`} aus einem anderen Datenbestand angenommen, die
  Zettel erst vermerkt, wenn dieser wieder geöffnet ist. Gibt es ihn nicht mehr, speichere das Protokoll, verwirf die Abgabe
  und vermerke sie im richtigen Datenbestand von Hand.
  <ul class="mt-2 space-y-2 font-normal text-foreground">
    {#each kept as send (send.id)}
      <li class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span class="text-[13px]">Transferticket {send.transferTicket}, {dataSetName(send.dataSet, tenants)}</span>
        {#if send.protocolPath !== null}
          <Button variant="outline" size="sm" onclick={() => save(send)} {disabled}>Protokoll speichern…</Button>
        {/if}
        <Button variant="outline" size="sm" onclick={() => askDiscard(send)} {disabled}>Verwerfen</Button>
      </li>
    {/each}
  </ul>
</Notice>

<ConfirmDialog
  bind:open={confirmOpen}
  title="Abgabe verwerfen?"
  description={discarding
    ? `ELSTER hat die Abgabe mit dem Transferticket ${discarding.transferTicket} angenommen. Zettel vergisst sie auf diesem Rechner, ohne sie zu vermerken. Den Abgabevermerk musst du dann im richtigen Datenbestand (${dataSetName(discarding.dataSet, tenants)}) von Hand eintragen, mit diesem Transferticket.${protocolNote(discarding)}`
    : undefined}
  confirmLabel="Verwerfen"
  destructive
  onConfirm={discard}
/>
