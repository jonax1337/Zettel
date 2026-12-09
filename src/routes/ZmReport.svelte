<script lang="ts">
  import { untrack } from "svelte";
  import { link, router } from "svelte-spa-router";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, QueryBoundary, Select, Stat, StatRow, toast } from "$lib/ui";
  import { loadSettings } from "$lib/db/queries";
  import {
    listZmFilings,
    MANUAL_ZM_FILING_CHANNEL_LABELS,
    recordZmFiling,
    ZM_FILING_CHANNEL_LABELS,
    type ZmFiling,
  } from "$lib/db/zm-filings";
  import type { Settings } from "$lib/db/schema";
  import { ericStatus, zmEricFiling, type EricStatus } from "$lib/elster/eric";
  import { zmLinesToSend, zmXmlProblems } from "$lib/elster/zm-xml";
  import { zmDueDate } from "$lib/tax/deadlines";
  import {
    buildZmReport,
    goodsByMonthOf,
    loadIntraEuInvoicesForYears,
    sameZmLines,
    zmCorrectionLines,
    zmPeriodLabel,
    zmPeriodSpan,
    zmPeriodsOfYear,
    zmToCsv,
    ZM_KIND_LABELS,
    type ZmLine,
    type ZmPeriod,
    type ZmReport,
  } from "$lib/reports/zm";
  import { formatDate, nowUnix } from "$lib/utils/date";
  import { Download } from "$lib/brand-icons";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import Notice from "./parts/reports/Notice.svelte";
  import ReportsShell from "./parts/reports/ReportsShell.svelte";
  import ReportToolbar from "./parts/reports/ReportToolbar.svelte";
  import { saveTextFileWithDialog } from "./parts/reports/save-text-file";
  import FilingDialog from "./parts/reports/FilingDialog.svelte";
  import EricSendDialog from "./parts/reports/EricSendDialog.svelte";
  import { openFilingProtocol } from "./parts/reports/filing-protocol";
  import { ZM_SETTINGS_LINKS } from "./parts/reports/report-notes";
  import { intQueryParam } from "./invoice/route-query";

  const SELECTABLE_YEARS = 3;
  const MONTHS_PER_YEAR = 12;
  const CENTS_PER_EURO = 100;

  const now = nowUnix();
  const currentYear = new Date(now * 1000).getFullYear();

  // A link from the to-do list or the year-end page opens its year and the period holding its month.
  const linkedYear = untrack(() => intQueryParam(router.querystring, "year"));
  const linkedMonth = untrack(() => intQueryParam(router.querystring, "month"));
  const isSelectableYear = (year: number | null): year is number =>
    year !== null && year <= currentYear && year > currentYear - SELECTABLE_YEARS;

  let yearStr = $state(String(isSelectableYear(linkedYear) ? linkedYear : currentYear));
  /** A month of the chosen period; null shows the last ended period of the year. */
  let pickedMonth = $state<number | null>(linkedMonth !== null && linkedMonth >= 1 && linkedMonth <= MONTHS_PER_YEAR ? linkedMonth : null);
  let saving = $state(false);
  let filingDialogOpen = $state(false);
  let ericDialogOpen = $state(false);
  let eric = $state<EricStatus | null>(null);

  const yearItems = Array.from({ length: SELECTABLE_YEARS }, (_, i) => {
    const year = String(currentYear - i);
    return { value: year, label: year };
  });

  const hasEnded = (period: ZmPeriod) => zmPeriodSpan(period).end <= now;

  function choosePeriod(periods: ZmPeriod[], month: number | null): ZmPeriod {
    const picked = month === null ? undefined : periods.find((p) => p.firstMonth <= month && month <= p.lastMonth);
    return picked ?? periods.filter(hasEnded).at(-1) ?? periods[0];
  }

  type PageData = {
    periods: ZmPeriod[];
    report: ZmReport;
    filings: ZmFiling[];
    settings: Settings;
  };
  const zm = createQueryState<PageData | null>(null, async () => {
    const year = Number.parseInt(yearStr, 10);
    const month = pickedMonth;
    // The year after too, so an invoice issued late still shows its hint in the period it belongs to.
    const [invoices, settings] = await Promise.all([loadIntraEuInvoicesForYears(year, year + 1), loadSettings()]);
    const periods = zmPeriodsOfYear(year, goodsByMonthOf(invoices));
    const period = choosePeriod(periods, month);
    return {
      periods,
      report: buildZmReport(period, invoices),
      filings: await listZmFilings(period),
      settings,
    };
  });
  $effect(() => {
    zm.reload();
  });

  function loadEricStatus() {
    ericStatus()
      .then((loaded) => (eric = loaded))
      .catch((e) => toast.error("ELSTER-Schnittstelle nicht geprüft", errorMessage(e)));
  }
  $effect(loadEricStatus);

  const periodItems = $derived(
    (zm.data?.periods ?? []).map((period) => ({
      value: String(period.lastMonth),
      label: zmPeriodLabel(period).replace(` ${period.year}`, ""),
    })),
  );
  const shownPeriod = $derived(zm.data?.report.period ?? null);
  // The shown report can be the previous year's while a new one loads, or after it failed; never export that.
  const exportable = $derived(
    !zm.loading && !zm.error && zm.data !== null && zm.data.report.period.year === Number.parseInt(yearStr, 10),
  );
  const lastFiling = $derived(zm.data?.filings.at(-1) ?? null);
  const correction = $derived(
    lastFiling && zm.data && !sameZmLines(lastFiling.lines, zm.data.report.lines)
      ? zmCorrectionLines(lastFiling.lines, zm.data.report.lines)
      : null,
  );

  const sendInput = $derived(
    zm.data ? { report: zm.data.report, filedLines: lastFiling?.lines ?? null, settings: zm.data.settings } : null,
  );
  const sendProblems = $derived(sendInput ? zmXmlProblems(sendInput) : []);
  const canSend = $derived(eric?.available === true);

  /** "03" for a single month, "1-3" for a span, as in the CSV name. */
  function spanOf(period: ZmPeriod): string {
    return period.firstMonth === period.lastMonth ? String(period.firstMonth).padStart(2, "0") : `${period.firstMonth}-${period.lastMonth}`;
  }

  function lineCountLabel(count: number): string {
    if (count === 0) return "keine Meldezeilen";
    return count === 1 ? "eine Meldezeile" : `${count} Meldezeilen`;
  }

  function sumOf(lines: ZmLine[], kind: ZmLine["kind"]): number {
    return lines.filter((line) => line.kind === kind).reduce((sum, line) => sum + line.amountCent, 0);
  }

  function euros(cents: number): string {
    return (cents / CENTS_PER_EURO).toLocaleString("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
  }

  async function onSaveCsv(current: ZmReport) {
    saving = true;
    try {
      const saved = await saveTextFileWithDialog({
        defaultPath: `Zettel_ZM_${current.period.year}_${spanOf(current.period)}.csv`,
        filterName: "CSV",
        extension: "csv",
        content: zmToCsv(current),
      });
      if (saved) toast.success("CSV gespeichert");
    } catch (e) {
      toast.error("Speichern fehlgeschlagen", errorMessage(e));
    } finally {
      saving = false;
    }
  }
</script>

{#snippet linesTable(lines: ZmLine[])}
  <table class="data-list">
    <thead>
      <tr>
        <th class="w-36">Länderkennzeichen</th>
        <th>USt-IdNr.</th>
        <th class="text-right">Summe (Euro)</th>
        <th>Art der Leistung</th>
      </tr>
    </thead>
    <tbody>
      {#each lines as line (line.countryCode + line.vatNumber + line.kind)}
        <tr>
          <td class="tabular-nums">{line.countryCode}</td>
          <td class="tabular-nums">{line.vatNumber}</td>
          <td class="text-right font-bold whitespace-nowrap tabular-nums">{euros(line.amountCent)}</td>
          <td>{ZM_KIND_LABELS[line.kind]}</td>
        </tr>
      {/each}
    </tbody>
  </table>
{/snippet}

<ReportsShell active="/reports/zm">
  <ReportToolbar>
    <Select
      class="h-8 w-24 text-[13px]"
      value={yearStr}
      onValueChange={(value) => ((yearStr = value), (pickedMonth = null))}
      items={yearItems}
      aria-label="Jahr"
    />
    <Select
      class="h-8 w-52 text-[13px]"
      value={shownPeriod ? String(shownPeriod.lastMonth) : ""}
      onValueChange={(value) => (pickedMonth = Number.parseInt(value, 10))}
      items={periodItems}
      aria-label="Meldezeitraum"
    />
    {#snippet actions()}
      <Button variant="outline" size="sm" onclick={() => zm.data && onSaveCsv(zm.data.report)} disabled={saving || !exportable}>
        <Download />
        {saving ? "Speichere…" : "Als CSV speichern"}
      </Button>
    {/snippet}
  </ReportToolbar>

  <QueryBoundary query={zm}>
    {#if zm.data}
      {@const { report, filings, periods, settings } = zm.data}
      {@const ownVatId = settings.vatId?.trim() || null}
      {@const period = report.period}
      {#if periods.some((p) => p.lastMonth - p.firstMonth !== 2)}
        <Notice>
          Innergemeinschaftliche Lieferungen über 50.000 € in einem Quartal: Ab dem Monat, in dem die Grenze
          überschritten ist, und in den vier Quartalen danach gibst du die ZM monatlich ab; die Monate davor meldest du
          zusammen mit diesem (§ 18a Abs. 1 UStG). Sonstige Leistungen stehen in der Meldung mit dem letzten Monat des
          Quartals.
        </Notice>
      {/if}
      {#each report.problems as problem (problem.invoiceId)}
        <Notice tone="warn">
          <a href={`/invoices/${problem.invoiceId}`} use:link class="underline underline-offset-2">{problem.invoiceNumber}</a>
          fehlt in der Meldung: {problem.message}
        </Notice>
      {/each}
      {#each report.periodHints as hint (hint.invoiceId)}
        <Notice tone="warn">
          <a href={`/invoices/${hint.invoiceId}`} use:link class="underline underline-offset-2">{hint.invoiceNumber}</a>
          {hint.message}
        </Notice>
      {/each}

      <StatRow>
        <Stat label="Innergemeinschaftliche Lieferungen" value={euros(sumOf(report.lines, "L"))} hint="vgl. UStVA Kennzahl 41" />
        <Stat label="Sonstige Leistungen" value={euros(sumOf(report.lines, "S"))} hint="vgl. UStVA Kennzahl 21" />
        <Stat
          label="Abzugeben bis"
          value={formatDate(zmDueDate(period, settings.taxOfficeState))}
          hint={lineCountLabel(report.lines.length)}
        />
      </StatRow>

      <div class="mb-2.5 flex flex-wrap items-baseline gap-x-2.5">
        <h2>Zusammenfassende Meldung {zmPeriodLabel(period)}</h2>
        <span class="text-[13px] text-muted-foreground">Eigene USt-IdNr. (01): {ownVatId ?? "fehlt in den Einstellungen"}</span>
      </div>
      {#if report.lines.length === 0}
        <p class="text-[13px] text-muted-foreground">
          Keine innergemeinschaftlichen Lieferungen oder sonstigen Leistungen an Unternehmer in anderen EU-Staaten: Für
          diesen Zeitraum gibst du keine ZM ab.
        </p>
      {:else}
        {@render linesTable(report.lines)}
      {/if}

      {#if hasEnded(period) && (report.lines.length > 0 || filings.length > 0)}
        {@const isCorrection = filings.length > 0}
        <section class="mt-8" aria-labelledby="zm-filing">
          <div class="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
            <h3 id="zm-filing">Abgabe</h3>
            {#if !isCorrection || correction}
              <Button variant="outline" size="sm" class="ml-auto" onclick={() => (filingDialogOpen = true)} disabled={!exportable}>
                {isCorrection ? "Berichtigte Abgabe vermerken" : "Abgabe vermerken"}
              </Button>
              {#if canSend}
                <Button size="sm" onclick={() => (ericDialogOpen = true)} disabled={!exportable || sendProblems.length > 0}>
                  {isCorrection ? "Berichtigung senden" : "An ELSTER senden"}
                </Button>
              {/if}
            {/if}
          </div>
          {#if canSend && (!isCorrection || correction) && sendProblems.length > 0}
            <Notice>
              Nicht übermittelbar: {sendProblems.join(" ")} Die USt-IdNr. steht unter
              <a href={ZM_SETTINGS_LINKS.vatId.href} use:link class="underline underline-offset-2 hover:text-foreground">{ZM_SETTINGS_LINKS.vatId.label}</a>,
              Name und Anschrift unter
              <a href={ZM_SETTINGS_LINKS.company.href} use:link class="underline underline-offset-2 hover:text-foreground">{ZM_SETTINGS_LINKS.company.label}</a>.
            </Notice>
          {/if}
          {#if correction && lastFiling}
            <Notice tone="warn">
              Die Meldezeilen haben sich seit der Abgabe am {formatDate(lastFiling.filedAt)} geändert. Berichtige die ZM
              innerhalb eines Monats (§ 18a Abs. 10 UStG). Die Berichtigung enthält nur diese Zeilen, jede mit ihrer
              vollständigen Summe; 0 € nimmt eine Zeile zurück. Aus Zettel gesendet geht sie als berichtigte Meldung, im Formular
              kreuzt du dazu „berichtigte Anmeldung“ (03) an.
            </Notice>
            <div class="mb-4">{@render linesTable(correction)}</div>
          {/if}
          {#if filings.length === 0}
            <p class="text-[13px] text-muted-foreground">Für {zmPeriodLabel(period)} ist noch keine Abgabe vermerkt.</p>
          {:else}
            <table class="data-list">
              <thead>
                <tr>
                  <th>Abgegeben am</th>
                  <th>Weg</th>
                  <th>Transferticket</th>
                  <th class="text-right">Meldezeilen</th>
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
                      <div>{ZM_FILING_CHANNEL_LABELS[filing.channel]}</div>
                      {#if filing.note}<div class="text-[13px] text-muted-foreground">{filing.note}</div>{/if}
                    </td>
                    <td class="tabular-nums">{filing.transferTicket ?? "–"}</td>
                    <td class="text-right tabular-nums">{filing.lines.length}</td>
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
        <FilingDialog
          bind:open={filingDialogOpen}
          title={isCorrection ? "Berichtigte Abgabe vermerken" : "Abgabe vermerken"}
          description={`Zusammenfassende Meldung ${zmPeriodLabel(period)}. Zettel hält die Meldezeilen fest, wie sie jetzt berechnet sind; ein Vermerk lässt sich danach nicht mehr ändern. Vermerke nur, was so beim BZSt angekommen ist.`}
          channelLabels={MANUAL_ZM_FILING_CHANNEL_LABELS}
          protocolForm="zm"
          table="zm"
          year={period.year}
          record={(entry) => recordZmFiling({ ...entry, period, lines: report.lines })}
          onRecorded={() => zm.reload()}
        />
        {#if eric && canSend && sendInput}
          {@const shown = sendInput}
          <EricSendDialog
            bind:open={ericDialogOpen}
            status={eric}
            title={isCorrection ? "Berichtigte ZM senden" : "An ELSTER senden"}
            description={`Zusammenfassende Meldung ${zmPeriodLabel(period)}, ${lineCountLabel(zmLinesToSend(shown).length)}; ELSTER leitet sie an das Bundeszentralamt für Steuern weiter.`}
            noun="Meldung"
            sentMessage="Zusammenfassende Meldung gesendet"
            prepare={() => zmEricFiling(shown)}
            protocolStem={`ZM_${period.year}_${spanOf(period)}${isCorrection ? "_berichtigt" : ""}_Protokoll`}
            onConsented={loadEricStatus}
            onSent={() => zm.reload()}
          />
        {/if}
      {/if}

      <div class="mt-5 max-w-[78ch] space-y-1.5 text-[13px] text-muted-foreground">
        <p>
          Zettel fasst die ausgestellten Rechnungen mit Reverse-Charge „Innergemeinschaftlich“ je USt-IdNr. des Kunden
          zusammen, Stornorechnungen mindern die Summe in ihrem eigenen Zeitraum. Jede Zeile ist auf volle Euro
          abgeschnitten; die Kennzahlen 41 und 21 der UStVA, mit denen das BZSt die ZM abgleicht, schneiden nur ihre Summe
          ab und liegen deshalb bis zu einem Euro je Zeile höher. Zettel sendet die Meldung über ELSTER an das BZSt;
          USt-IdNr. und Anschrift kommen dann aus den Einstellungen. Du kannst die Zeilen auch in Mein ELSTER (Formular
          „Zusammenfassende Meldung“) oder im BZSt-Online-Portal abtippen.
        </p>
        <p>
          Nicht enthalten: Dreiecksgeschäfte, das Verbringen eigener Waren, Konsignationslager (§ 6b UStG), die
          jährliche ZM (§ 18a Abs. 9 UStG) und die monatliche Meldung sonstiger Leistungen nach Anzeige (§ 18a Abs. 3
          UStG). Als Kleinunternehmer gibst du keine ZM ab (§ 18a Abs. 4 UStG).
        </p>
      </div>
    {/if}
  </QueryBoundary>
</ReportsShell>
