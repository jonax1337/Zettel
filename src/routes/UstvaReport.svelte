<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, Field, Input, QueryBoundary, Select, Stat, StatRow, toast } from "$lib/ui";
  import { loadSettings } from "$lib/db/queries";
  import type { Settings } from "$lib/db/schema";
  import {
    listVatFilings,
    MANUAL_VAT_FILING_CHANNEL_LABELS,
    recordVatFiling,
    VAT_FILING_CHANNEL_LABELS,
    type VatFiling,
  } from "$lib/db/vat-filings";
  import {
    ANNUAL_FILING_CHANNEL_LABELS,
    MANUAL_ANNUAL_FILING_CHANNEL_LABELS,
    listAnnualFilings,
    recordAnnualFiling,
    type AnnualFiling,
  } from "$lib/db/annual-filings";
  import {
    buildUstvaXml,
    encodeLatin9,
    sameFiledValues,
    ustvaFiledValues,
    ustvaXmlFileName,
    ustvaXmlProblems,
  } from "$lib/elster/ustva-xml";
  import {
    formatUstvaAmount,
    loadUstvaPeriod,
    owesSpecialPrepayment,
    remainingPayableCent,
    ustvaToCsv,
    VAT_ACCOUNTING_LABELS,
    type LoadedUstva,
    type UstvaReport,
    type UstvaSummary,
  } from "$lib/reports/ustva";
  import {
    sameVatPeriod,
    vatPeriodContaining,
    vatPeriodKind,
    vatPeriodLabel,
    vatPeriodNoun,
    vatPeriodsOfYear,
    type VatPeriod,
  } from "$lib/reports/vat-period";
  import { formatDate, nowUnix } from "$lib/utils/date";
  import { loadSpecialPrepaymentProposal, type SpecialPrepaymentProposal } from "$lib/reports/vat-special-prepayment";
  import { centsToEur } from "$lib/utils/money";
  import { Download } from "$lib/brand-icons";
  import { untrack } from "svelte";
  import { link, router } from "svelte-spa-router";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import EmptyLinesToggle from "./parts/reports/EmptyLinesToggle.svelte";
  import { partitionEmptyLines } from "./parts/reports/empty-lines";
  import Notice from "./parts/reports/Notice.svelte";
  import ReportsShell from "./parts/reports/ReportsShell.svelte";
  import ReportToolbar from "./parts/reports/ReportToolbar.svelte";
  import { saveBinaryFileWithDialog, saveTextFileWithDialog } from "./parts/reports/save-text-file";
  import { isEmptyUstvaRow, isUstvaPeriodRunning, payableLabel } from "./parts/reports/ustva-view";
  import FilingDialog from "./parts/reports/FilingDialog.svelte";
  import EricSendDialog from "./parts/reports/EricSendDialog.svelte";
  import { ericStatus, ustvaEricFiling, type EricStatus } from "$lib/elster/eric";
  import { openFilingProtocol } from "./parts/reports/filing-protocol";
  import { intQueryParam } from "./invoice/route-query";

  const SELECTABLE_YEARS = 3;
  const CENTS_PER_EURO = 100;

  const isWholeEuroAmount = (euros: number | null): boolean => euros !== null && Number.isInteger(euros) && euros >= 0;

  const now = new Date();
  const currentYear = now.getFullYear();

  // A link from the to-do list opens its month or quarter.
  const linkedYear = untrack(() => intQueryParam(router.querystring, "year"));
  const linkedIndex = untrack(() => intQueryParam(router.querystring, "period"));
  const isSelectableYear = (year: number | null) => year !== null && year <= currentYear && year > currentYear - SELECTABLE_YEARS;

  let settings = $state<Settings | null>(null);
  let yearStr = $state(String(isSelectableYear(linkedYear) ? linkedYear : currentYear));
  /** Empty until the user picks a period: then the current month or quarter is shown. */
  let pickedIndex = $state(linkedIndex === null ? "" : String(linkedIndex));
  let saving = $state(false);
  let showEmptyRows = $state(false);
  let filingDialogOpen = $state(false);
  let ericDialogOpen = $state(false);
  let eric = $state<EricStatus | null>(null);
  let prepaymentDialogOpen = $state(false);
  /** Whole euros as announced; the dialog starts from Zettel's proposal. */
  let announcedPrepaymentEuros = $state<number | null>(null);

  const kind = $derived(vatPeriodKind(settings?.vatFilingPeriod ?? "quarter"));
  const isPeriodOfKind = (index: string) => Number(index) >= 1 && Number(index) <= vatPeriodsOfYear(currentYear, kind).length;
  const periodIndex = $derived(isPeriodOfKind(pickedIndex) ? pickedIndex : String(vatPeriodContaining(now, kind).index));
  const selected = $derived<VatPeriod>({ year: Number.parseInt(yearStr, 10), kind, index: Number.parseInt(periodIndex, 10) });

  const yearItems = Array.from({ length: SELECTABLE_YEARS }, (_, i) => {
    const year = String(currentYear - i);
    return { value: year, label: year };
  });
  const periodItems = $derived(
    vatPeriodsOfYear(currentYear, kind).map((period) => ({
      value: String(period.index),
      label: vatPeriodLabel(period).replace(` ${currentYear}`, ""),
    })),
  );

  $effect(() => {
    loadSettings()
      .then((loaded) => (settings = loaded))
      .catch((e) => toast.error("Einstellungen nicht geladen", errorMessage(e)));
  });

  function loadEricStatus() {
    ericStatus()
      .then((loaded) => (eric = loaded))
      .catch((e) => toast.error("ELSTER-Schnittstelle nicht geprüft", errorMessage(e)));
  }
  $effect(loadEricStatus);
  const canSend = $derived(eric?.available === true);

  type SpecialPrepayment = { proposal: SpecialPrepaymentProposal; filings: AnnualFiling[] };
  type PageData = LoadedUstva & { filings: VatFiling[]; specialPrepayment: SpecialPrepayment | null };

  /** Shown while the settings call for one, or when one was announced for the year anyway. */
  async function loadSpecialPrepayment(companySettings: Settings, year: number): Promise<SpecialPrepayment | null> {
    const filings = await listAnnualFilings("vat_special_prepayment", year);
    if (!owesSpecialPrepayment(companySettings) && filings.length === 0) return null;
    return { proposal: await loadSpecialPrepaymentProposal(year), filings };
  }

  const ustva = createQueryState<PageData | null>(null, async () => {
    if (!settings) return null;
    const period = selected;
    const [loaded, filings, specialPrepayment] = await Promise.all([
      loadUstvaPeriod(period),
      listVatFilings(period),
      loadSpecialPrepayment(settings, period.year),
    ]);
    return { ...loaded, filings, specialPrepayment };
  });
  $effect(() => {
    ustva.reload();
  });

  const rows = $derived(partitionEmptyLines(ustva.data?.report.rows ?? [], isEmptyUstvaRow, showEmptyRows));

  // The shown report can be the previous period's while a new one loads, or after it failed; never export that.
  const exportable = $derived(
    !ustva.loading && !ustva.error && ustva.data !== null && sameVatPeriod(ustva.data.report.period, selected),
  );
  const filedValues = $derived(ustva.data && ustvaFiledValues(ustva.data.report, ustva.data.summary));
  const lastFiling = $derived(ustva.data?.filings.at(-1) ?? null);
  const isCorrection = $derived((ustva.data?.filings.length ?? 0) > 0);
  const changedSinceFiling = $derived(lastFiling !== null && filedValues !== null && !sameFiledValues(lastFiling, filedValues));
  const xmlProblems = $derived(ustva.data && settings ? ustvaXmlProblems(ustva.data.report, ustva.data.summary, settings) : []);

  async function onSaveCsv(current: UstvaReport) {
    saving = true;
    try {
      const saved = await saveTextFileWithDialog({
        defaultPath: `${ustvaXmlFileName(current.period, false).replace(/\.xml$/, "")}.csv`,
        filterName: "CSV",
        extension: "csv",
        content: ustvaToCsv(current),
      });
      if (saved) toast.success("CSV gespeichert");
    } catch (e) {
      toast.error("Speichern fehlgeschlagen", errorMessage(e));
    } finally {
      saving = false;
    }
  }

  async function onSaveXml(current: PageData, companySettings: Settings) {
    saving = true;
    try {
      const xml = buildUstvaXml({
        report: current.report,
        summary: current.summary,
        settings: companySettings,
        isCorrection,
        createdOn: new Date(),
      });
      const saved = await saveBinaryFileWithDialog({
        defaultPath: ustvaXmlFileName(current.report.period, isCorrection),
        filterName: "XML",
        extension: "xml",
        content: encodeLatin9(xml),
      });
      if (saved) toast.success("XML gespeichert", "In Mein ELSTER unter Umsatzsteuer-Voranmeldung › Datenübernahme › XML-Import hochladen.");
    } catch (e) {
      toast.error("Speichern fehlgeschlagen", errorMessage(e));
    } finally {
      saving = false;
    }
  }

</script>

<ReportsShell active="/reports/ustva">
  <ReportToolbar>
    <Select class="h-8 w-24 text-[13px]" bind:value={yearStr} items={yearItems} aria-label="Jahr" />
    <Select
      class="h-8 w-44 text-[13px]"
      value={periodIndex}
      onValueChange={(value) => (pickedIndex = value)}
      items={periodItems}
      aria-label={kind === "month" ? "Monat" : "Quartal"}
    />
    {#snippet actions()}
      <Button
        variant="outline"
        size="sm"
        onclick={() => ustva.data && onSaveCsv(ustva.data.report)}
        disabled={saving || !exportable}
      >
        <Download />
        Als CSV speichern
      </Button>
      <Button
        variant={canSend ? "outline" : "default"}
        size="sm"
        onclick={() => ustva.data && settings && onSaveXml(ustva.data, settings)}
        disabled={saving || !exportable || xmlProblems.length > 0}
      >
        <Download />
        {saving ? "Speichere…" : "XML für Mein ELSTER"}
      </Button>
      {#if canSend}
        <Button size="sm" onclick={() => (ericDialogOpen = true)} disabled={saving || !exportable || xmlProblems.length > 0}>
          {isCorrection ? "Berichtigung senden" : "An ELSTER senden"}
        </Button>
      {/if}
    {/snippet}
  </ReportToolbar>

  {#if settings?.vatFilingPeriod === "none"}
    <Notice>
      In den Einstellungen steht „keine Voranmeldung“: Das Finanzamt hat dich befreit, du gibst nur die Jahreserklärung
      ab. Die Quartale stehen hier zur Übersicht.
    </Notice>
  {/if}

  <QueryBoundary query={ustva}>
    {#if ustva.data}
      {@const { report, summary, filings } = ustva.data}
      {@const running = isUstvaPeriodRunning(report, nowUnix())}
      {@const noun = vatPeriodNoun(report.period)}
      {#if summary.kind === "computed"}
        <StatRow>
          <Stat label="Umsatzsteuer" value={centsToEur(summary.outputVatCent)} hint="aus KZ 81, 86, 47, 85 und 89" />
          <Stat label="Abziehbare Vorsteuer" value={centsToEur(summary.inputVatCent)} hint="KZ 61, 66 und 67" />
          {@const remaining = remainingPayableCent(report, summary)}
          <Stat
            label={payableLabel(remaining, running)}
            value={centsToEur(Math.abs(remaining))}
            hint={remaining === summary.payableCent ? "KZ 83" : "KZ 83, nach Abzug der Sondervorauszahlung"}
          />
        </StatRow>
      {:else if summary.kind === "kleinunternehmerOwing"}
        <StatRow>
          <Stat label={payableLabel(summary.payableCent, running)} value={centsToEur(summary.payableCent)} hint="aus KZ 47, 85, 89 und 66" />
        </StatRow>
        <Notice>
          Im ganzen {noun} Kleinunternehmer (§ 19 UStG), aber mit Steuer, die du trotzdem schuldest: Umsatzsteuer auf
          Bezüge nach § 13b UStG oder innergemeinschaftlichen Erwerb, die du nicht als Vorsteuer abziehen kannst
          (§ 18 Abs. 4a UStG), oder Vorsteuer, die ein Skonto auf eine Ausgabe aus der Zeit der Regelbesteuerung
          zurücknimmt (§ 17 UStG, negative KZ 66). Für diesen Zeitraum gibst du deshalb eine Voranmeldung ab.
        </Notice>
      {:else}
        <Notice>
          Im ganzen {noun} Kleinunternehmer (§ 19 UStG): Du schuldest keine Umsatzsteuer und kannst keine Vorsteuer abziehen.
          Umsatzsteuer, Vorsteuer und Zahllast entfallen deshalb.
        </Notice>
      {/if}

      <div class="mb-2.5 flex flex-wrap items-baseline gap-x-2.5">
        <h2>{vatPeriodLabel(report.period)}</h2>
        <span class="text-[13px] text-muted-foreground">
          Zeitraum {formatDate(report.dateFrom)} – {formatDate(report.dateTo)}
          · {VAT_ACCOUNTING_LABELS[report.vatAccounting]}
        </span>
      </div>

      <table class="data-list">
        <thead>
          <tr>
            <th class="w-24">Kennzahl</th>
            <th>Beschreibung</th>
            <th class="text-right">Betrag</th>
          </tr>
        </thead>
        <tbody>
          {#each rows.lines as row (row.kz)}
            <tr>
              <td class="py-3 align-top font-bold tabular-nums">{row.kz}</td>
              <td class="py-3">
                <div>{row.label}</div>
                <div class="text-[13px] text-muted-foreground">{row.computedFrom}</div>
              </td>
              <td class="py-3 text-right align-top font-bold whitespace-nowrap tabular-nums">{formatUstvaAmount(row)}</td>
            </tr>
          {:else}
            <tr>
              <td colspan="3" class="text-muted-foreground">Für diesen Zeitraum gibt es keine Beträge.</td>
            </tr>
          {/each}
        </tbody>
      </table>
      <EmptyLinesToggle count={rows.emptyCount} noun={{ singular: "Kennzahl", plural: "Kennzahlen" }} bind:open={showEmptyRows} />

      {#if filedValues}
        <section class="mt-8" aria-labelledby="ustva-filing">
          <div class="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
            <h3 id="ustva-filing">Abgabe</h3>
            <Button variant="outline" size="sm" class="ml-auto" onclick={() => (filingDialogOpen = true)} disabled={!exportable}>
              {isCorrection ? "Berichtigte Abgabe vermerken" : "Abgabe vermerken"}
            </Button>
          </div>
          {#if changedSinceFiling && lastFiling}
            <Notice tone="warn">
              Die Werte haben sich seit der Abgabe am {formatDate(lastFiling.filedAt)} geändert. Gib eine berichtigte
              Voranmeldung ab; die nächste XML-Datei ist als berichtigte Anmeldung gekennzeichnet (Kennzahl 10).
            </Notice>
          {/if}
          {#if xmlProblems.length > 0}
            <Notice>
              Keine XML-Datei: {xmlProblems.join(" ")}
              {#if summary.kind === "computed"}
                Steuernummer und Bundesland stehen unter
                <a href="/settings/tax" use:link class="underline underline-offset-2 hover:text-foreground">Einstellungen › Steuern</a>,
                die Anschrift unter
                <a href="/settings/company" use:link class="underline underline-offset-2 hover:text-foreground">Unternehmen</a>.
              {/if}
            </Notice>
          {/if}
          {#if filings.length === 0}
            <p class="text-[13px] text-muted-foreground">Für {vatPeriodLabel(report.period)} ist noch keine Abgabe vermerkt.</p>
          {:else}
            <table class="data-list">
              <thead>
                <tr>
                  <th>Abgegeben am</th>
                  <th>Weg</th>
                  <th>Transferticket</th>
                  <th class="text-right">KZ 83</th>
                  <th class="w-28"></th>
                </tr>
              </thead>
              <tbody>
                {#each filings as filing (filing.id)}
                  <tr>
                    <td class="tabular-nums">
                      {formatDate(filing.filedAt)}
                      {#if filing.isCorrection}<span class="text-[13px] text-muted-foreground">(berichtigt)</span>{/if}
                    </td>
                    <td>
                      <div>{VAT_FILING_CHANNEL_LABELS[filing.channel]}</div>
                      {#if filing.note}<div class="text-[13px] text-muted-foreground">{filing.note}</div>{/if}
                    </td>
                    <td class="tabular-nums">{filing.transferTicket ?? "–"}</td>
                    <td class="text-right whitespace-nowrap tabular-nums">{centsToEur(filing.payableCent)}</td>
                    <td class="text-right">
                      {#if filing.protocolPath}
                        {@const protocolPath = filing.protocolPath}
                        <Button variant="ghost" size="sm" onclick={() => openFilingProtocol(protocolPath)}>Protokoll</Button>
                      {/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {/if}
        </section>
        {@const values = filedValues}
        <FilingDialog
          bind:open={filingDialogOpen}
          title={isCorrection ? "Berichtigte Abgabe vermerken" : "Abgabe vermerken"}
          description={`Voranmeldung ${vatPeriodLabel(report.period)}. Zettel hält die Kennzahlen fest, wie sie jetzt berechnet sind; ein Vermerk lässt sich danach nicht mehr ändern. Vermerke nur, was so abgegeben ist: Im Übermittlungsprotokoll muss Kennzahl 83 ${centsToEur(values.payableCent)} lauten.`}
          channelLabels={MANUAL_VAT_FILING_CHANNEL_LABELS}
          protocolForm="ustva"
          table="vat"
          year={report.period.year}
          record={(entry) => recordVatFiling({ ...values, ...entry, period: report.period })}
          onRecorded={() => ustva.reload()}
        />
        {#if eric && settings && canSend}
          {@const shownSettings = settings}
          <EricSendDialog
            bind:open={ericDialogOpen}
            status={eric}
            title={isCorrection ? "Berichtigte Voranmeldung senden" : "An ELSTER senden"}
            description={`Voranmeldung ${vatPeriodLabel(report.period)}, Kennzahl 83: ${centsToEur(values.payableCent)}.`}
            noun="Anmeldung"
            sentMessage="Voranmeldung gesendet"
            prepare={() => ustvaEricFiling({ report, summary, settings: shownSettings, isCorrection, createdOn: new Date() })}
            protocolStem={`${ustvaXmlFileName(report.period, isCorrection).replace(/\.xml$/, "")}_Protokoll`}
            onConsented={loadEricStatus}
            onSent={() => ustva.reload()}
          />
        {/if}
      {/if}

      {#if ustva.data.specialPrepayment}
        {@const { proposal, filings: announcements } = ustva.data.specialPrepayment}
        <section class="mt-8" aria-labelledby="ustva-special-prepayment">
          <div class="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
            <h3 id="ustva-special-prepayment">Sondervorauszahlung {proposal.year}</h3>
            <Button
              variant="outline"
              size="sm"
              class="ml-auto"
              onclick={() => {
                announcedPrepaymentEuros = proposal.amountCent / CENTS_PER_EURO;
                prepaymentDialogOpen = true;
              }}
              disabled={!exportable}
            >
              {announcements.length > 0 ? "Berichtigte Anmeldung vermerken" : "Anmeldung vermerken"}
            </Button>
          </div>
          <p class="mb-2.5 max-w-[78ch] text-[13px] text-muted-foreground">
            Ein Elftel der Vorauszahlungen {proposal.year - 1} von {centsToEur(proposal.baseCent)}:
            <strong class="text-foreground">{centsToEur(proposal.amountCent)}</strong> in Kennzahl 38, anzumelden und zu
            zahlen bis {formatDate(proposal.dueDate)}. Die Voranmeldung für Dezember zieht den vermerkten Betrag ab
            (Kennzahl 39). Warst du {proposal.year - 1} nur einen Teil des Jahres tätig oder fängst du {proposal.year} an,
            rechnest du selbst (§ 47 UStDV). Die Zahlung erfasst du unter Vorgänge als Steuerzahlung Umsatzsteuer für
            {proposal.year}.
          </p>
          {#if announcements.length > 0}
            <table class="data-list">
              <thead>
                <tr>
                  <th>Angemeldet am</th>
                  <th>Weg</th>
                  <th>Transferticket</th>
                  <th class="text-right">KZ 38</th>
                  <th class="w-28"></th>
                </tr>
              </thead>
              <tbody>
                {#each announcements as announcement (announcement.id)}
                  <tr>
                    <td class="tabular-nums">
                      {formatDate(announcement.filedAt)}
                      {#if announcement.isCorrection}<span class="text-[13px] text-muted-foreground">(berichtigt)</span>{/if}
                    </td>
                    <td>
                      <div>{ANNUAL_FILING_CHANNEL_LABELS[announcement.channel]}</div>
                      {#if announcement.note}<div class="text-[13px] text-muted-foreground">{announcement.note}</div>{/if}
                    </td>
                    <td class="tabular-nums">{announcement.transferTicket ?? "–"}</td>
                    <td class="text-right whitespace-nowrap tabular-nums">{centsToEur(announcement.resultCent)}</td>
                    <td class="text-right">
                      {#if announcement.protocolPath}
                        {@const protocolPath = announcement.protocolPath}
                        <Button variant="ghost" size="sm" onclick={() => openFilingProtocol(protocolPath)}>Protokoll</Button>
                      {/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {/if}
        </section>
        <FilingDialog
          bind:open={prepaymentDialogOpen}
          title={announcements.length > 0 ? "Berichtigte Anmeldung vermerken" : "Anmeldung vermerken"}
          description={`Sondervorauszahlung ${proposal.year}. Trag den Betrag ein, den du angemeldet hast; die Voranmeldung für Dezember zieht ihn ab. Ein Vermerk lässt sich danach nicht mehr ändern.`}
          channelLabels={MANUAL_ANNUAL_FILING_CHANNEL_LABELS}
          protocolForm="ustva"
          table="annual"
          year={proposal.year}
          complete={isWholeEuroAmount(announcedPrepaymentEuros)}
          record={(entry) => {
            const amountCent = (announcedPrepaymentEuros ?? 0) * CENTS_PER_EURO;
            return recordAnnualFiling({
              ...entry,
              kind: "vat_special_prepayment",
              year: proposal.year,
              resultCent: amountCent,
              kennzahlen: { "38": amountCent },
            });
          }}
          onRecorded={() => ustva.reload()}
        >
          {#snippet fields()}
            <Field
              label="Angemeldete Sondervorauszahlung (Kennzahl 38)"
              hint={`In ganzen Euro. Zettel schlägt ${centsToEur(proposal.amountCent)} vor.`}
            >
              <Input type="number" min="0" step="1" inputmode="numeric" bind:value={announcedPrepaymentEuros} />
            </Field>
          {/snippet}
        </FilingDialog>
      {/if}

      <div class="mt-5 max-w-[78ch] space-y-1.5 text-[13px] text-muted-foreground">
        <p>
          Zettel rechnet aus den erfassten Belegen und ersetzt keine Steuerberatung. Abgeben musst du selbst: Die
          XML-Datei lädst du in Mein ELSTER hoch (Umsatzsteuer-Voranmeldung, Datenübernahme, XML-Import), prüfst das
          Formular dort und sendest es ab; oder du trägst die Werte von Hand ein. Bemessungsgrundlagen sind wie in
          ELSTER auf volle Euro abgeschnitten, Steuerbeträge mit Cent.
        </p>
        <p>
          Sach- und Nutzungsentnahmen zählen nur, soweit sie als Pauschale (private Nutzung von Firmenwagen und
          Anlagegütern) oder als Abgang im Anlageverzeichnis erfasst sind. Sonderfälle und Korrekturen aus Vorzeiträumen sind nicht enthalten. Eine
          Sondervorauszahlung (Kennzahl 39) zieht Zettel ab, wenn unter Einstellungen › Steuern eine
          Dauerfristverlängerung steht und ihre Anmeldung vermerkt ist. Lass die Werte vor der Abgabe von deiner
          Steuerberatung prüfen.
        </p>
        <p>
          Was du für die Steuer beiseitelegen solltest, siehst du unter
          <a href="/reports/taxes" use:link class="underline underline-offset-2 hover:text-foreground">Steuer-Rücklage</a>.
        </p>
      </div>
    {/if}
  </QueryBoundary>
</ReportsShell>
