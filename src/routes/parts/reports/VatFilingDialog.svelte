<script lang="ts">
  import { invoke } from "@tauri-apps/api/core";
  import { open as openDialog } from "@tauri-apps/plugin-dialog";
  import { Button, DatePicker, Dialog, Field, Input, Select, Textarea, toast } from "$lib/ui";
  import { recordVatFiling, VAT_FILING_CHANNEL_LABELS, type VatFilingChannel } from "$lib/db/vat-filings";
  import type { UstvaFiledValues } from "$lib/elster/ustva-xml";
  import { vatPeriodLabel, type VatPeriod } from "$lib/reports/vat-period";
  import { fromIsoDate, nowUnix, toIsoDate } from "$lib/utils/date";
  import { errorMessage } from "$lib/utils/error-message";
  import { centsToEur } from "$lib/utils/money";

  type Props = {
    open: boolean;
    period: VatPeriod;
    /** The values the filing records: what Zettel computes for the period now. */
    values: UstvaFiledValues;
    isCorrection: boolean;
    onRecorded: () => void;
  };
  let { open = $bindable(), period, values, isCorrection, onRecorded }: Props = $props();

  const channelItems = (Object.keys(VAT_FILING_CHANNEL_LABELS) as VatFilingChannel[]).map((value) => ({
    value,
    label: VAT_FILING_CHANNEL_LABELS[value],
  }));

  let filedOn = $state("");
  let channel = $state<VatFilingChannel>("elster_upload");
  let transferTicket = $state("");
  let note = $state("");
  let protocolSource = $state<string | null>(null);
  let busy = $state(false);

  $effect(() => {
    if (!open) return;
    filedOn = toIsoDate(nowUnix());
    channel = "elster_upload";
    transferTicket = "";
    note = "";
    protocolSource = null;
  });

  const protocolName = $derived(protocolSource?.split(/[\\/]/).at(-1) ?? null);

  async function pickProtocol() {
    const picked = await openDialog({ multiple: false, filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (typeof picked === "string") protocolSource = picked;
  }

  async function record() {
    busy = true;
    try {
      const protocolPath = protocolSource
        ? await invoke<string>("import_vat_filing_protocol", { srcPath: protocolSource, year: period.year })
        : null;
      await recordVatFiling({
        ...values,
        period,
        filedAt: fromIsoDate(filedOn),
        channel,
        transferTicket,
        protocolPath,
        note,
      });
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

<Dialog
  bind:open
  dismissible={!busy}
  title={isCorrection ? "Berichtigte Abgabe vermerken" : "Abgabe vermerken"}
  description={`Voranmeldung ${vatPeriodLabel(period)}. Zettel hält die Kennzahlen fest, wie sie jetzt berechnet sind; ein Vermerk lässt sich danach nicht mehr ändern. Vermerke nur, was so abgegeben ist: Im Übermittlungsprotokoll muss Kennzahl 83 ${centsToEur(values.payableCent)} lauten.`}
>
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
    <Button onclick={record} disabled={busy || filedOn === ""}>{busy ? "Vermerke…" : "Vermerken"}</Button>
  {/snippet}
</Dialog>
