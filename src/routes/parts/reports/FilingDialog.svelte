<script lang="ts" generics="Channel extends string">
  import type { Snippet } from "svelte";
  import { importFilingProtocol } from "$lib/documents";
  import { open as openDialog } from "$lib/device/dialog";
  import { pathForCore } from "$lib/device/upload";
  import { Button, DatePicker, Dialog, Field, Input, Select, Textarea, toast } from "$lib/ui";
  import { fromIsoDate, nowUnix, toIsoDate } from "$lib/utils/date";
  import { errorMessage } from "$lib/utils/error-message";

  /** What the user enters about any filing; the figures come from the report or from `fields`. */
  type FilingEntry = {
    filedAt: number;
    channel: Channel;
    transferTicket: string;
    protocolPath: string | null;
    note: string;
  };

  type Props = {
    open: boolean;
    title: string;
    description: string;
    /** The first channel is preselected. */
    channelLabels: Record<Channel, string>;
    /** Decides the folder below `Steuer/` that keeps the protocol. */
    protocolForm: "ustva" | "euer" | "ust" | "zm";
    year: number;
    record: (entry: FilingEntry) => Promise<unknown>;
    onRecorded: () => void;
    /** Fields of the filing's own, above the common ones; `complete` is false while they lack a value. */
    fields?: Snippet;
    complete?: boolean;
  };
  let {
    open = $bindable(),
    title,
    description,
    channelLabels,
    protocolForm,
    year,
    record,
    onRecorded,
    fields,
    complete = true,
  }: Props = $props();

  const channels = $derived(Object.keys(channelLabels) as Channel[]);
  const channelItems = $derived(channels.map((value) => ({ value, label: channelLabels[value] })));

  let filedOn = $state("");
  let channel = $state<Channel | "">("");
  let transferTicket = $state("");
  let note = $state("");
  let protocolSource = $state<string | null>(null);
  let busy = $state(false);

  $effect(() => {
    if (!open) return;
    filedOn = toIsoDate(nowUnix());
    channel = channels[0];
    transferTicket = "";
    note = "";
    protocolSource = null;
  });

  const protocolName = $derived(protocolSource?.split(/[\\/]/).at(-1) ?? null);

  /** Connected, the protocol goes to the server when it is picked; `protocolSource` is the path the core can use. */
  async function pickProtocol() {
    try {
      const picked = await openDialog({ multiple: false, filters: [{ name: "PDF", extensions: ["pdf"] }] });
      if (typeof picked !== "string") return;
      busy = true;
      protocolSource = await pathForCore(picked, "protocol");
    } catch (e) {
      toast.error("Protokoll konnte nicht gewählt werden", errorMessage(e));
    } finally {
      busy = false;
    }
  }

  async function submit(chosen: Channel) {
    busy = true;
    try {
      const protocolPath = protocolSource
        ? await importFilingProtocol(protocolSource, protocolForm, year)
        : null;
      await record({ filedAt: fromIsoDate(filedOn), channel: chosen, transferTicket, protocolPath, note });
      toast.success("Abgabe vermerkt");
      open = false;
      onRecorded();
    } catch (e) {
      toast.error("Vermerk fehlgeschlagen", errorMessage(e));
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open dismissible={!busy} {title} {description}>
  {@render fields?.()}
  <Field label="Abgegeben am">
    <DatePicker bind:value={filedOn} required />
  </Field>
  <Field label="Weg">
    <Select items={channelItems} bind:value={channel} />
  </Field>
  <Field label="Transferticket" hint="Steht im Übermittlungsprotokoll von ELSTER.">
    <Input bind:value={transferTicket} />
  </Field>
  <Field label="Übermittlungsprotokoll (PDF)">
    <div class="flex items-center gap-2">
      <Button variant="outline" size="sm" onclick={pickProtocol} disabled={busy}>PDF wählen…</Button>
      <span class="truncate text-[13px] text-muted-foreground">{protocolName ?? "keine Datei"}</span>
    </div>
  </Field>
  <Field label="Notiz">
    <Textarea rows={2} bind:value={note} />
  </Field>
  {#snippet footer()}
    <Button variant="outline" onclick={() => (open = false)} disabled={busy}>Abbrechen</Button>
    <Button onclick={() => channel && submit(channel)} disabled={busy || !complete || filedOn === "" || channel === ""}>
      {busy ? "Vermerke…" : "Vermerken"}
    </Button>
  {/snippet}
</Dialog>
