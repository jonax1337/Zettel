<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, DatePicker, Field, toast } from "$lib/ui";
  import {
    countInvoicesWithOldStatus,
    FROM_THE_BEGINNING,
    listKleinunternehmerPeriods,
    recordKleinunternehmerChange,
    removeLatestKleinunternehmerChange,
    statusChangeError,
    type InvoicesWithOldStatus,
    type KleinunternehmerPeriod,
  } from "$lib/db/kleinunternehmer";
  import { addDaysUnix, formatDate, fromIsoDate, nowUnix, startOfDayUnix, toIsoDate } from "$lib/utils/date";

  type Props = {
    /** Called with the current status whenever it is loaded or changed. */
    onchange: (isKleinunternehmer: boolean) => void;
  };
  let { onchange }: Props = $props();

  let periods = $state<KleinunternehmerPeriod[]>([]);
  let recording = $state(false);
  let validFromIso = $state(`${new Date().getFullYear()}-01-01`);
  let error = $state<string | null>(null);
  let busy = $state(false);
  const NONE: InvoicesWithOldStatus = { issued: 0, drafts: 0 };
  let invoicesWithOldStatus = $state<InvoicesWithOldStatus>(NONE);

  const latest = $derived(periods.at(-1));
  const isKleinunternehmer = $derived(latest?.isKleinunternehmer ?? false);
  const todayIso = toIsoDate(nowUnix());

  function statusLabel(kleinunternehmer: boolean): string {
    return kleinunternehmer ? "Kleinunternehmer:in nach § 19 UStG" : "Regelbesteuerung";
  }

  function rangeLabel(index: number): string {
    const period = periods[index];
    const next = periods[index + 1];
    const from = period.validFrom === FROM_THE_BEGINNING ? "" : `ab ${formatDate(period.validFrom)}`;
    const until = next ? `bis ${formatDate(addDaysUnix(next.validFrom, -1))}` : "";
    return [from, until].filter(Boolean).join(" ") || "von Beginn an";
  }

  async function reload() {
    try {
      periods = await listKleinunternehmerPeriods();
      onchange(periods.at(-1)?.isKleinunternehmer ?? false);
    } catch (e) {
      toast.error("Besteuerung konnte nicht geladen werden", errorMessage(e));
    }
  }

  $effect(() => {
    reload();
  });

  $effect(() => {
    if (!recording || !validFromIso) {
      invoicesWithOldStatus = NONE;
      return;
    }
    const requested = validFromIso;
    countInvoicesWithOldStatus(fromIsoDate(requested), !isKleinunternehmer).then(
      (counts) => {
        if (requested === validFromIso) invoicesWithOldStatus = counts;
      },
      () => (invoicesWithOldStatus = NONE),
    );
  });

  async function saveChange() {
    const validFrom = validFromIso ? fromIsoDate(validFromIso) : Number.NaN;
    error = statusChangeError(periods, validFrom, startOfDayUnix(new Date()));
    if (error) return;
    busy = true;
    try {
      await recordKleinunternehmerChange(validFrom);
      recording = false;
      toast.success(`Wechsel zur ${isKleinunternehmer ? "Regelbesteuerung" : "Kleinunternehmerregelung"} erfasst`);
      await reload();
    } catch (e) {
      error = errorMessage(e);
    } finally {
      busy = false;
    }
  }

  async function undoLatestChange() {
    busy = true;
    try {
      await removeLatestKleinunternehmerChange();
      toast.success("Wechsel zurückgenommen");
      await reload();
    } catch (e) {
      toast.error("Wechsel konnte nicht zurückgenommen werden", errorMessage(e));
    } finally {
      busy = false;
    }
  }
</script>

<div class="col-span-2 flex flex-col gap-2">
  <p class="text-sm font-bold">Kleinunternehmerregelung</p>
  {#if latest}
    <p class="text-sm">
      {statusLabel(isKleinunternehmer)}{#if latest.validFrom !== FROM_THE_BEGINNING}, seit {formatDate(latest.validFrom)}{/if}
    </p>
    {#if periods.length > 1}
      <ul class="flex flex-col gap-1 text-[13px] text-muted-foreground">
        {#each periods as period, index (period.id)}
          <li class="flex items-center gap-2">
            <span class="min-w-48 tabular-nums">{rangeLabel(index)}</span>
            <span>{statusLabel(period.isKleinunternehmer)}</span>
            {#if index === periods.length - 1}
              <Button type="button" variant="ghost" size="sm" disabled={busy} onclick={undoLatestChange}>
                Zurücknehmen
              </Button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  {#if recording}
    <div class="mt-1 flex flex-col gap-3 rounded-md border border-border p-3">
      <Field
        label={`Wechsel zur ${isKleinunternehmer ? "Regelbesteuerung" : "Kleinunternehmerregelung"} ab`}
        required
        {error}
        hint={isKleinunternehmer
          ? "Ab diesem Tag weist du Umsatzsteuer aus. Ab dem 1. Januar, wenn der Vorjahresumsatz 25.000 € überschritten hat oder du auf die Regelung verzichtest (bindet fünf Jahre); im laufenden Jahr ab dem Umsatz, mit dem 100.000 € überschritten werden."
          : "Ab diesem Tag ohne Umsatzsteuer. Möglich ab dem 1. Januar eines Jahres, wenn der Vorjahresumsatz 25.000 € nicht überschritten hat und ein Verzicht dich nicht mehr bindet."}
      >
        <DatePicker bind:value={validFromIso} maxValue={todayIso} required class="max-w-xs" />
      </Field>
      {#if invoicesWithOldStatus.issued > 0}
        <p class="text-[12.5px] font-medium text-status-warn" role="note">
          {invoicesWithOldStatus.issued === 1
            ? "Eine ausgestellte Rechnung trägt"
            : `${invoicesWithOldStatus.issued} ausgestellte Rechnungen tragen`}
          ab diesem Tag noch den bisherigen Status. Ausgestellte Rechnungen bleiben, wie sie sind; korrigiere sie bei Bedarf
          per Stornorechnung.
        </p>
      {/if}
      {#if invoicesWithOldStatus.drafts > 0}
        <p class="text-[12.5px] font-medium text-status-warn" role="note">
          {invoicesWithOldStatus.drafts === 1
            ? "Ein Rechnungsentwurf behält"
            : `${invoicesWithOldStatus.drafts} Rechnungsentwürfe behalten`}
          den bisherigen Status auch beim Ausstellen. Lege sie nach dem Wechsel neu an.
        </p>
      {/if}
      <div class="flex gap-2">
        <Button type="button" variant="outline" disabled={busy} onclick={saveChange}>Wechsel erfassen</Button>
        <Button type="button" variant="ghost" disabled={busy} onclick={() => ((recording = false), (error = null))}>
          Abbrechen
        </Button>
      </div>
    </div>
  {:else}
    <div>
      <Button type="button" variant="outline" size="sm" disabled={busy || !latest} onclick={() => (recording = true)}>
        Wechsel zur {isKleinunternehmer ? "Regelbesteuerung" : "Kleinunternehmerregelung"} erfassen
      </Button>
    </div>
  {/if}
  <p class="text-[12.5px] text-muted-foreground">
    Auswertungen nehmen den Status zum Datum des Belegs, ein Wechsel ändert abgeschlossene Jahre also nicht. Neue Rechnungen
    erhalten den aktuellen Status, Entwürfe und ausgestellte Rechnungen behalten ihren. Ein Wechsel gilt sofort, nicht erst mit
    „Speichern“.
  </p>
</div>
