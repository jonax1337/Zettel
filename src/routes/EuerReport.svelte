<script lang="ts">
  import { untrack } from "svelte";
  import { link, router } from "svelte-spa-router";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, QueryBoundary, Select, Stat, StatRow, toast } from "$lib/ui";
  import {
    ANNUAL_FILING_CHANNEL_LABELS,
    MANUAL_ANNUAL_FILING_CHANNEL_LABELS,
    listAnnualFilings,
    recordAnnualFiling,
    type AnnualFiling,
  } from "$lib/db/annual-filings";
  import { euerToCsv, type EuerReport } from "$lib/reports/euer";
  import { EUER_KZ, type EuerFormRow } from "$lib/reports/euer-form";
  import { euerFiledValues, sameAnnualFiledValues } from "$lib/reports/euer-filing";
  import { buildEuerReport } from "$lib/reports/euer-load";
  import { formatDate } from "$lib/utils/date";
  import { centsToEur } from "$lib/utils/money";
  import { ChevronRight, Download } from "$lib/brand-icons";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import EmptyLinesToggle from "./parts/reports/EmptyLinesToggle.svelte";
  import { partitionEmptyLines } from "./parts/reports/empty-lines";
  import { ADDITIONAL_DETAILS_TITLE, isEmptyEuerLine, splitEuerSections } from "./parts/reports/euer-sections";
  import Notice from "./parts/reports/Notice.svelte";
  import ReportsShell from "./parts/reports/ReportsShell.svelte";
  import ReportToolbar from "./parts/reports/ReportToolbar.svelte";
  import { saveTextFileWithDialog } from "./parts/reports/save-text-file";
  import { selectableTaxYears } from "./parts/reports/tax-years";
  import FilingDialog from "./parts/reports/FilingDialog.svelte";
  import EricSendDialog from "./parts/reports/EricSendDialog.svelte";
  import { annualEricFiling, ericStatus, euerSubmission, type EricStatus } from "$lib/elster/eric";
  import { euerXmlProblems, privateLinesSentAsZero } from "$lib/elster/euer-xml";
  import { loadSettings } from "$lib/db/queries";
  import type { Settings } from "$lib/db/schema";
  import { openFilingProtocol } from "./parts/reports/filing-protocol";
  import { intQueryParam } from "./invoice/route-query";

  const FIRST_LINKABLE_YEAR = 2000;
  // In the form, the profit comes between the expenses and the additional details.
  const PROFIT_TITLE = "Ermittlung des Gewinns";

  const currentYear = new Date().getFullYear();
  // A link from the to-do list or the year-end page opens its year.
  const linkedYear = untrack(() => intQueryParam(router.querystring, "year"));
  const isLinkableYear = (year: number | null): year is number =>
    year !== null && year >= FIRST_LINKABLE_YEAR && year <= currentYear;

  let yearStr = $state(String(isLinkableYear(linkedYear) ? linkedYear : currentYear));
  let filingDialogOpen = $state(false);
  let ericDialogOpen = $state(false);
  let eric = $state<EricStatus | null>(null);
  let settings = $state<Settings | null>(null);
  let saving = $state(false);
  let showEmptyLines = $state(false);

  const yearItems = $derived(
    selectableTaxYears(currentYear, Number.parseInt(yearStr, 10)).map((y) => ({
      value: String(y),
      label: String(y),
    })),
  );

  type PageData = { euer: EuerReport; filings: AnnualFiling[] };
  const report = createQueryState<PageData | null>(null, async () => {
    const year = Number.parseInt(yearStr, 10);
    const [euer, filings] = await Promise.all([buildEuerReport(year), listAnnualFilings("euer", year)]);
    return { euer, filings };
  });
  $effect(() => {
    report.reload();
  });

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

  const lines = $derived(partitionEmptyLines(report.data?.euer.lines ?? [], isEmptyEuerLine, showEmptyLines));
  const sections = $derived(splitEuerSections(lines.lines));

  // The shown report can be the previous year's while a new one loads, or after it failed; never export that.
  const exportable = $derived(
    !report.loading && !report.error && report.data?.euer.year === Number.parseInt(yearStr, 10),
  );

  const filedValues = $derived(report.data && euerFiledValues(report.data.euer));
  const lastFiling = $derived(report.data?.filings.at(-1) ?? null);
  const changedSinceFiling = $derived(
    lastFiling !== null && filedValues !== null && !sameAnnualFiledValues(lastFiling, filedValues),
  );
  const sendProblems = $derived(report.data && settings ? euerXmlProblems({ report: report.data.euer, settings }) : []);
  const canSend = $derived(eric?.available === true && settings !== null);
  const PRIVATE_LINE_NAMES: Record<string, string> = { "122": "Entnahmen (Kennzahl 122)", "123": "Einlagen (Kennzahl 123)" };
  const zeroPrivateLines = $derived(report.data ? privateLinesSentAsZero(report.data.euer).map((kz) => PRIVATE_LINE_NAMES[kz]) : []);

  function lineAmount(kz: string): number {
    return report.data?.euer.lines.find((line) => line.kz === kz)?.amountCent ?? 0;
  }

  function formatAmount(line: Pick<EuerFormRow, "amountCent" | "subtracts" | "text">): string {
    if (line.text) return line.text;
    if (line.amountCent === null) return "—";
    return line.subtracts ? `− ${centsToEur(line.amountCent)}` : centsToEur(line.amountCent);
  }

  async function onSaveCsv(current: EuerReport) {
    saving = true;
    try {
      const saved = await saveTextFileWithDialog({
        defaultPath: `Zettel_Anlage-EUER_${current.year}.csv`,
        filterName: "CSV",
        extension: "csv",
        content: euerToCsv(current),
      });
      if (saved) toast.success("CSV gespeichert");
    } catch (e) {
      toast.error("Speichern fehlgeschlagen", errorMessage(e));
    } finally {
      saving = false;
    }
  }
</script>

{#snippet formRows(title: string, rows: EuerFormRow[])}
  <tbody>
    <tr>
      <td colspan="4" class="pt-3 font-display font-extrabold">{title}</td>
    </tr>
    {#each rows as row (row.line)}
      <tr>
        <td class="py-3 align-top tabular-nums">{row.line}</td>
        <td class="py-3 align-top text-muted-foreground tabular-nums">{row.kz}</td>
        <td class="py-3">
          <div>{row.label}</div>
          {#if row.hint}
            <div class="text-[13px] font-normal text-muted-foreground">{row.hint}</div>
          {/if}
        </td>
        <td class="py-3 text-right align-top font-bold whitespace-nowrap tabular-nums">{formatAmount(row)}</td>
      </tr>
    {/each}
  </tbody>
{/snippet}

<ReportsShell active="/reports/euer">
  <ReportToolbar>
    <Select class="h-8 w-24 text-[13px]" bind:value={yearStr} items={yearItems} aria-label="Jahr" />
    {#snippet actions()}
      <Button variant="ghost" size="sm" href="/settings/categories" class="group">
        Ausgabenkategorien zuordnen
        <ChevronRight class="transition-transform group-hover:translate-x-0.5" />
      </Button>
      <Button
        variant="outline"
        size="sm"
        onclick={() => report.data && onSaveCsv(report.data.euer)}
        disabled={saving || !exportable}
      >
        <Download />
        {saving ? "Speichere…" : "Als CSV speichern"}
      </Button>
    {/snippet}
  </ReportToolbar>

  <QueryBoundary query={report}>
    {#if report.data}
      {@const current = report.data.euer}
      {@const filings = report.data.filings}
      {#if !current.formYearExact}
        <Notice>Zeilennummern für {current.year} nicht hinterlegt, angezeigt nach Formular {current.formYear}.</Notice>
      {/if}
      {#each current.warnings as warning (warning)}
        <Notice tone="warn">{warning}</Notice>
      {/each}

      <StatRow>
        <Stat label="Betriebseinnahmen" value={centsToEur(lineAmount(EUER_KZ.incomeSum))} />
        <Stat label="Betriebsausgaben" value={centsToEur(lineAmount(EUER_KZ.expenseSum))} />
        <Stat label={current.surplusCent < 0 ? "Fehlbetrag" : "Überschuss"} value={centsToEur(Math.abs(current.surplusCent))} />
      </StatRow>

      <div class="mb-2.5 flex flex-wrap items-baseline gap-x-2.5">
        <h2>Anlage EÜR {current.year}</h2>
        <span class="text-[13px] text-muted-foreground">Zeilen nach dem Formular {current.formYear}</span>
      </div>

      <table class="data-list">
        <thead>
          <tr>
            <th class="w-20">Zeile</th>
            <th class="w-28">Kennzahl</th>
            <th>Bezeichnung</th>
            <th class="text-right">Betrag</th>
          </tr>
        </thead>
        {@render formRows("Allgemeine Angaben zum Betrieb", current.general)}
        {#each sections as section (section.title)}
          {#if section.title === ADDITIONAL_DETAILS_TITLE}
            {@render formRows(PROFIT_TITLE, current.profit)}
          {/if}
          <tbody>
            <tr>
              <td colspan="4" class="pt-3 font-display font-extrabold">{section.title}</td>
            </tr>
            {#each section.lines as line (line.kz)}
              <tr class={line.kind === "sum" ? "font-bold" : ""}>
                <td class="py-3 align-top tabular-nums">{line.line}</td>
                <td class="py-3 align-top text-muted-foreground tabular-nums">{line.kz}</td>
                <td class="py-3">
                  <div>{line.label}</div>
                  {#if line.hint}
                    <div class="text-[13px] font-normal text-muted-foreground">{line.hint}</div>
                  {/if}
                </td>
                <!-- The column "nicht abziehbar" does not count towards the sum, so its amounts stay quiet. -->
                <td
                  class="py-3 text-right align-top whitespace-nowrap tabular-nums {line.kind === 'nondeductible'
                    ? 'text-muted-foreground'
                    : 'font-bold'}"
                >
                  {formatAmount(line)}
                </td>
              </tr>
            {/each}
          </tbody>
        {/each}
        {#if !sections.some((section) => section.title === ADDITIONAL_DETAILS_TITLE)}
          {@render formRows(PROFIT_TITLE, current.profit)}
        {/if}
      </table>
      <EmptyLinesToggle count={lines.emptyCount} noun={{ singular: "Zeile", plural: "Zeilen" }} bind:open={showEmptyLines} />

      {#if current.aveur.length > 0}
        <div class="mt-8 mb-2.5 flex flex-wrap items-baseline gap-x-2.5">
          <h2>Anlage AVEÜR {current.year}</h2>
          <span class="text-[13px] text-muted-foreground">Anlageverzeichnis, aus den Anlagen</span>
        </div>
        <table class="data-list">
          <thead>
            <tr>
              <th class="w-20">Zeile</th>
              <th class="w-28">Kennzahl</th>
              <th>Bezeichnung</th>
              <th class="text-right">Betrag</th>
            </tr>
          </thead>
          {#each current.aveur as section (section.title)}
            <tbody>
              <tr>
                <td colspan="4" class="pt-3 font-display font-extrabold">{section.title}</td>
              </tr>
              {#each section.rows as row (row.kz)}
                <tr>
                  <td class="py-3 align-top tabular-nums">{row.line}</td>
                  <td class="py-3 align-top text-muted-foreground tabular-nums">{row.kz}</td>
                  <td class="py-3">{row.label}</td>
                  <td class="py-3 text-right align-top font-bold whitespace-nowrap tabular-nums">
                    {row.text ?? (row.amountCent === null ? "—" : centsToEur(row.amountCent))}
                  </td>
                </tr>
              {/each}
            </tbody>
          {/each}
        </table>
      {/if}

      {#if current.year < currentYear && filedValues}
        {@const values = filedValues}
        {@const isCorrection = filings.length > 0}
        <section class="mt-8" aria-labelledby="euer-filing">
          <div class="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
            <h3 id="euer-filing">Abgabe</h3>
            <Button variant="outline" size="sm" class="ml-auto" onclick={() => (filingDialogOpen = true)} disabled={!exportable}>
              {isCorrection ? "Berichtigte Abgabe vermerken" : "Abgabe vermerken"}
            </Button>
            {#if canSend}
              <Button size="sm" onclick={() => (ericDialogOpen = true)} disabled={!exportable || sendProblems.length > 0}>
                {isCorrection ? "Berichtigung senden" : "An ELSTER senden"}
              </Button>
            {/if}
          </div>
          {#if canSend && sendProblems.length > 0}
            <Notice>
              Nicht übermittelbar: {sendProblems.join(" ")} Steuernummer, Bundesland und Art des Betriebs stehen unter
              <a href="/settings/tax" use:link class="underline underline-offset-2 hover:text-foreground">Einstellungen › Steuern</a>,
              die Anschrift unter
              <a href="/settings/company" use:link class="underline underline-offset-2 hover:text-foreground">Unternehmen</a>.
            </Notice>
          {/if}
          {#if canSend && sendProblems.length === 0 && zeroPrivateLines.length > 0}
            <Notice tone="warn">
              {zeroPrivateLines.join(" und ")}
              {zeroPrivateLines.length > 1 ? "gehen" : "geht"} mit 0 € an ELSTER, weil Zettel dafür nichts erfasst hat; ELSTER verlangt
              beide Angaben. Privatentnahmen und -einlagen erfasst du unter
              <a href="/transactions" use:link class="underline underline-offset-2 hover:text-foreground">Vorgänge</a>.
            </Notice>
          {/if}
          {#if changedSinceFiling && lastFiling}
            <Notice tone="warn">
              Die Werte haben sich seit der Abgabe am {formatDate(lastFiling.filedAt)} geändert. Reiche die Anlage EÜR
              berichtigt ein, solange der Steuerbescheid noch änderbar ist, oder sprich mit deiner Steuerberatung.
            </Notice>
          {/if}
          {#if filings.length === 0}
            <p class="text-[13px] text-muted-foreground">Für {current.year} ist noch keine Abgabe vermerkt.</p>
          {:else}
            <table class="data-list">
              <thead>
                <tr>
                  <th>Abgegeben am</th>
                  <th>Weg</th>
                  <th>Transferticket</th>
                  <th class="text-right">Gewinn (Kz 219)</th>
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
                      <div>{ANNUAL_FILING_CHANNEL_LABELS[filing.channel]}</div>
                      {#if filing.note}<div class="text-[13px] text-muted-foreground">{filing.note}</div>{/if}
                    </td>
                    <td class="tabular-nums">{filing.transferTicket ?? "–"}</td>
                    <td class="text-right whitespace-nowrap tabular-nums">{centsToEur(filing.resultCent)}</td>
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
          description={`Anlage EÜR ${current.year}. Zettel hält die Kennzahlen fest, wie sie jetzt berechnet sind; ein Vermerk lässt sich danach nicht mehr ändern. Vermerke nur, was so abgegeben ist: Der steuerpflichtige Gewinn (Kennzahl 219) muss ${centsToEur(values.resultCent)} lauten.`}
          channelLabels={MANUAL_ANNUAL_FILING_CHANNEL_LABELS}
          protocolForm="euer"
          table="annual"
          year={current.year}
          record={(entry) => recordAnnualFiling({ ...values, ...entry, kind: "euer", year: current.year })}
          onRecorded={() => report.reload()}
        />
        {#if eric && settings && canSend}
          {@const shown = { report: current, settings }}
          <EricSendDialog
            bind:open={ericDialogOpen}
            status={eric}
            title={isCorrection ? "Berichtigte Anlage EÜR senden" : "An ELSTER senden"}
            description={`Anlage EÜR ${current.year} mit Anlage AVEÜR, steuerpflichtiger Gewinn (Kennzahl 219): ${centsToEur(values.resultCent)}.`}
            noun="Anlage EÜR"
            sentMessage="Anlage EÜR gesendet"
            prepare={() => annualEricFiling({ kind: "euer", year: current.year, values, isCorrection }, () => euerSubmission(shown))}
            protocolStem={`Anlage-EUER_${current.year}${isCorrection ? "_berichtigt" : ""}_Protokoll`}
            onConsented={loadEricStatus}
            onSent={() => report.reload()}
          />
        {/if}
      {/if}

      <div class="mt-5 max-w-[78ch] space-y-1.5 text-[13px] text-muted-foreground">
        <p>
          Zettel rechnet aus den erfassten Belegen und ersetzt keine Steuerberatung. Die Anlage EÜR 2025 sendet
          Zettel samt Anlage AVEÜR an ELSTER; Anschrift, Wirtschafts-Identifikationsnummer, Art und Rechtsform des
          Betriebs kommen dann aus den Einstellungen. Andere Jahre und ein Betriebsende (Kennzahl 111) trägst du in Mein
          ELSTER selbst ein. Betriebseinnahmen und -ausgaben zählen nach Zahlungsdatum (Zufluss und Abfluss). Leere Zeilen
          bleiben im Formular leer.
        </p>
        <p>
          Vorgänge zählen mit: sonstige Einnahmen und Ausgaben, Zahlungen und Erstattungen der Umsatzsteuer (Kennzahl
          186 und 141) und Privatentnahmen und -einlagen. Einkommen- und Gewerbesteuer mindern den Gewinn nicht; die
          Gewerbesteuer steht in der Spalte „nicht abziehbar“ (Kennzahl 168). Pauschalen und der Firmenwagen zählen
          zu ihrem Datum, Bewirtung zu 70 %. Beträge der Spalte „nicht abziehbar“ zählen nicht zur Summe. Die AfA
          kommt aus den Anlagen, unabhängig von der Zahlung; Positionen der Kategorie Anlagegut zählen nicht als
          Ausgabe. Finanzanlagen, Investitionsabzugsbeträge und Schuldzinsen erfasst Zettel nicht. Stimme die Werte
          mit deiner Steuerberatung ab.
        </p>
        <p>
          Ob Ausgaben brutto (Kleinunternehmer) oder netto mit Vorsteuer gebucht werden, richtet sich nach der
          Besteuerung am Rechnungsdatum der Ausgabe (Einstellungen → Steuern). Stornorechnungen mindern die
          Einnahmen erst, wenn die Erstattung als Zahlung auf der Stornorechnung erfasst ist.
        </p>
        <p>Der Export ist nur als CSV verfügbar, ein PDF gibt es nicht.</p>
      </div>
    {/if}
  </QueryBoundary>
</ReportsShell>