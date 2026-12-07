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
  import { sameAnnualFiledValues } from "$lib/reports/euer-filing";
  import {
    loadVatAnnualReturn,
    vatAnnualFiledValues,
    vatAnnualToCsv,
    type VatAnnualReturn,
    type VatReturnLine,
  } from "$lib/reports/vat-annual";
  import { formatDate } from "$lib/utils/date";
  import { centsToEur } from "$lib/utils/money";
  import { Download } from "$lib/brand-icons";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import EmptyLinesToggle from "./parts/reports/EmptyLinesToggle.svelte";
  import Notice from "./parts/reports/Notice.svelte";
  import ReportsShell from "./parts/reports/ReportsShell.svelte";
  import ReportToolbar from "./parts/reports/ReportToolbar.svelte";
  import { saveTextFileWithDialog } from "./parts/reports/save-text-file";
  import { selectableTaxYears } from "./parts/reports/tax-years";
  import FilingDialog from "./parts/reports/FilingDialog.svelte";
  import EricSendDialog from "./parts/reports/EricSendDialog.svelte";
  import { annualEricFiling, ericStatus, ustSubmission, type EricStatus } from "$lib/elster/eric";
  import { ustXmlProblems } from "$lib/elster/ust-xml";
  import { loadSettings } from "$lib/db/queries";
  import type { Settings } from "$lib/db/schema";
  import { openFilingProtocol } from "./parts/reports/filing-protocol";
  import { intQueryParam } from "./invoice/route-query";

  const FIRST_LINKABLE_YEAR = 2000;

  const currentYear = new Date().getFullYear();
  // A link from the to-do list or the year-end page opens its year; otherwise the last finished one.
  const linkedYear = untrack(() => intQueryParam(router.querystring, "year"));
  const isLinkableYear = (year: number | null): year is number =>
    year !== null && year >= FIRST_LINKABLE_YEAR && year <= currentYear;

  let yearStr = $state(String(isLinkableYear(linkedYear) ? linkedYear : currentYear - 1));
  let filingDialogOpen = $state(false);
  let ericDialogOpen = $state(false);
  let eric = $state<EricStatus | null>(null);
  let settings = $state<Settings | null>(null);
  let saving = $state(false);
  let showEmptyLines = $state(false);

  const yearItems = $derived(
    selectableTaxYears(currentYear, Number.parseInt(yearStr, 10)).map((y) => ({ value: String(y), label: String(y) })),
  );

  type PageData = { ret: VatAnnualReturn; filings: AnnualFiling[] };
  const report = createQueryState<PageData | null>(null, async () => {
    const year = Number.parseInt(yearStr, 10);
    const [ret, filings] = await Promise.all([loadVatAnnualReturn(year), listAnnualFilings("vat_return", year)]);
    return { ret, filings };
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

  // The shown return can be the previous year's while a new one loads, or after it failed; never export that.
  const exportable = $derived(!report.loading && !report.error && report.data?.ret.year === Number.parseInt(yearStr, 10));
  const filedValues = $derived(report.data?.ret.kind === "return" ? vatAnnualFiledValues(report.data.ret) : null);
  const lastFiling = $derived(report.data?.filings.at(-1) ?? null);
  const changedSinceFiling = $derived(
    lastFiling !== null && (filedValues === null || !sameAnnualFiledValues(lastFiling, filedValues)),
  );
  const sendProblems = $derived(
    report.data?.ret.kind === "return" && settings ? ustXmlProblems({ vatReturn: report.data.ret, settings }) : [],
  );
  const canSend = $derived(eric?.available === true && settings !== null);

  /** An entry without a value is an empty line of the form; sums and texts always show. */
  const isEmptyLine = (line: VatReturnLine) =>
    line.kind === "entry" && line.text === undefined && !line.baseCent && !line.amountCent;

  /** Without the empty lines, a section whose entries are all empty goes too, its sum of 0 with it. */
  function shownLines(lines: VatReturnLine[]): VatReturnLine[] {
    if (showEmptyLines) return lines;
    const entries = lines.filter((line) => line.kind === "entry");
    if (entries.length > 0 && entries.every(isEmptyLine)) return [];
    return lines.filter((line) => !isEmptyLine(line));
  }

  function emptyCount(ret: VatAnnualReturn): number {
    return ret.kind === "return" ? ret.sections.flatMap((s) => s.lines).filter(isEmptyLine).length : 0;
  }

  function formatValue(cents: number | null): string {
    return cents === null ? "" : centsToEur(cents);
  }

  async function onSaveCsv(current: Extract<VatAnnualReturn, { kind: "return" }>) {
    saving = true;
    try {
      const saved = await saveTextFileWithDialog({
        defaultPath: `Zettel_Umsatzsteuererklaerung_${current.year}.csv`,
        filterName: "CSV",
        extension: "csv",
        content: vatAnnualToCsv(current),
      });
      if (saved) toast.success("CSV gespeichert");
    } catch (e) {
      toast.error("Speichern fehlgeschlagen", errorMessage(e));
    } finally {
      saving = false;
    }
  }
</script>

<ReportsShell active="/reports/vat-return">
  <ReportToolbar>
    <Select class="h-8 w-24 text-[13px]" bind:value={yearStr} items={yearItems} aria-label="Jahr" />
    {#snippet actions()}
      <Button
        variant="outline"
        size="sm"
        onclick={() => report.data?.ret.kind === "return" && onSaveCsv(report.data.ret)}
        disabled={saving || !exportable || report.data?.ret.kind !== "return"}
      >
        <Download />
        {saving ? "Speichere…" : "Als CSV speichern"}
      </Button>
    {/snippet}
  </ReportToolbar>

  <QueryBoundary query={report}>
    {#if report.data}
      {@const { ret, filings } = report.data}
      {#if ret.kind === "none"}
        <Notice>
          Im ganzen Jahr {ret.year} Kleinunternehmer (§ 19 UStG), ohne Bezüge nach § 13b UStG, ohne
          innergemeinschaftlichen Erwerb und ohne Skonto auf Ausgaben aus der Zeit der Regelbesteuerung: Du gibst keine
          Umsatzsteuererklärung ab (§ 19 Abs. 1 Satz 2 UStG), außer das Finanzamt fordert dich dazu auf.
        </Notice>
      {:else}
        {#if ret.kleinunternehmerOnly}
          <Notice>
            Im ganzen Jahr Kleinunternehmer, aber mit Steuer auf Bezüge nach § 13b UStG oder innergemeinschaftliche
            Erwerbe (§ 18 Abs. 4a UStG) oder mit Vorsteuer, die ein Skonto auf eine Ausgabe aus der Zeit der
            Regelbesteuerung zurücknimmt (§ 17 UStG, negative Kennzahl 320): Dafür gibst du eine Umsatzsteuererklärung
            ab. Vorsteuer ziehst du nicht ab.
          </Notice>
        {/if}
        {#each ret.hints as hint (hint)}
          <Notice tone="warn">{hint}</Notice>
        {/each}

        <StatRow>
          <Stat label="Verbleibende Umsatzsteuer" value={centsToEur(ret.remainingCent)} hint="Kennzahl 816" />
          <Stat label="Vorauszahlungen" value={centsToEur(ret.prepaymentsCent)} hint="Summe der Voranmeldungen" />
          <Stat
            label={ret.balanceCent < 0 ? "Erstattung" : "Abschlusszahlung"}
            value={centsToEur(Math.abs(ret.balanceCent))}
            hint="Kennzahl 820"
          />
        </StatRow>

        <div class="mb-2.5 flex flex-wrap items-baseline gap-x-2.5">
          <h2>Umsatzsteuererklärung {ret.year}</h2>
          {#if ret.formYear}
            <span class="text-[13px] text-muted-foreground">Zeilen nach dem Vordruck USt 2 A {ret.formYear}</span>
          {/if}
        </div>

        <table class="data-list">
          <thead>
            <tr>
              <th class="w-20">Zeile</th>
              <th class="w-28">Kennzahl</th>
              <th>Bezeichnung</th>
              <th class="text-right">Bemessungs­grundlage</th>
              <th class="text-right">Steuer / Betrag</th>
            </tr>
          </thead>
          {#each ret.sections as section (section.title)}
            {@const lines = shownLines(section.lines)}
            {#if lines.length > 0}
              <tbody>
                <tr>
                  <td colspan="5" class="pt-3 font-display font-extrabold">{section.title}</td>
                </tr>
                {#each lines as line (line.line + line.label)}
                  <tr class={line.kind === "sum" ? "font-bold" : ""}>
                    <td class="py-3 align-top tabular-nums">{line.line || "–"}</td>
                    <td class="py-3 align-top text-muted-foreground tabular-nums">
                      {line.kz ?? ""}{#if line.taxKz}<span>, {line.taxKz}</span>{/if}
                    </td>
                    <td class="py-3">
                      <div>{line.label}</div>
                      {#if line.hint}<div class="text-[13px] font-normal text-muted-foreground">{line.hint}</div>{/if}
                    </td>
                    <td class="py-3 text-right align-top whitespace-nowrap tabular-nums">{formatValue(line.baseCent)}</td>
                    <td class="py-3 text-right align-top font-bold whitespace-nowrap tabular-nums">
                      {line.text ?? formatValue(line.amountCent)}
                    </td>
                  </tr>
                {/each}
              </tbody>
            {/if}
          {/each}
        </table>
        <EmptyLinesToggle count={emptyCount(ret)} noun={{ singular: "Zeile", plural: "Zeilen" }} bind:open={showEmptyLines} />
      {/if}

      {#if ret.year < currentYear && (filedValues || filings.length > 0)}
        {@const isCorrection = filings.length > 0}
        <section class="mt-8" aria-labelledby="vat-return-filing">
          <div class="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
            <h3 id="vat-return-filing">Abgabe</h3>
            {#if filedValues}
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
          {#if canSend && filedValues && sendProblems.length > 0}
            <Notice>
              Nicht übermittelbar: {sendProblems.join(" ")} Steuernummer und Bundesland stehen unter
              <a href="/settings/tax" use:link class="underline underline-offset-2 hover:text-foreground">Einstellungen › Steuern</a>,
              die Anschrift unter
              <a href="/settings/company" use:link class="underline underline-offset-2 hover:text-foreground">Unternehmen</a>.
            </Notice>
          {/if}
          {#if changedSinceFiling && lastFiling}
            <Notice tone="warn">
              Die Werte haben sich seit der Abgabe am {formatDate(lastFiling.filedAt)} geändert. Gib eine berichtigte
              Umsatzsteuererklärung ab (§ 153 AO) oder sprich mit deiner Steuerberatung.
            </Notice>
          {/if}
          {#if filings.length === 0}
            <p class="text-[13px] text-muted-foreground">Für {ret.year} ist noch keine Abgabe vermerkt.</p>
          {:else}
            <table class="data-list">
              <thead>
                <tr>
                  <th>Abgegeben am</th>
                  <th>Weg</th>
                  <th>Transferticket</th>
                  <th class="text-right">Kz 816</th>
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
        {#if filedValues}
          {@const values = filedValues}
          <FilingDialog
            bind:open={filingDialogOpen}
            title={isCorrection ? "Berichtigte Abgabe vermerken" : "Abgabe vermerken"}
            description={`Umsatzsteuererklärung ${ret.year}. Zettel hält die Kennzahlen fest, wie sie jetzt berechnet sind; ein Vermerk lässt sich danach nicht mehr ändern. Vermerke nur, was so abgegeben ist: Kennzahl 816 muss ${centsToEur(values.resultCent)} lauten.`}
            channelLabels={MANUAL_ANNUAL_FILING_CHANNEL_LABELS}
            protocolForm="ust"
            table="annual"
            year={ret.year}
            record={(entry) => recordAnnualFiling({ ...values, ...entry, kind: "vat_return", year: ret.year })}
            onRecorded={() => report.reload()}
          />
          {#if eric && settings && canSend && ret.kind === "return"}
            {@const shown = { vatReturn: ret, settings, isCorrection }}
            <EricSendDialog
              bind:open={ericDialogOpen}
              status={eric}
              title={isCorrection ? "Berichtigte Umsatzsteuererklärung senden" : "An ELSTER senden"}
              description={`Umsatzsteuererklärung ${ret.year}, Kennzahl 816: ${centsToEur(values.resultCent)}.`}
              noun="Erklärung"
              sentMessage="Umsatzsteuererklärung gesendet"
              prepare={() => annualEricFiling({ kind: "vat_return", year: ret.year, values, isCorrection }, () => ustSubmission(shown))}
              protocolStem={`Umsatzsteuererklaerung_${ret.year}${isCorrection ? "_berichtigt" : ""}_Protokoll`}
              onConsented={loadEricStatus}
              onSent={() => report.reload()}
            />
          {/if}
        {/if}
      {/if}

      {#if ret.kind === "return"}
      <div class="mt-5 max-w-[78ch] space-y-1.5 text-[13px] text-muted-foreground">
        <p>
          Zettel rechnet aus den erfassten Belegen des ganzen Jahres und ersetzt keine Steuerberatung. Zettel sendet die
          Erklärung für 2025 und 2026 an ELSTER, mit Anschrift, Wirtschafts-Identifikationsnummer und Art des Betriebs
          aus den Einstellungen; andere Jahre tippst du in Mein ELSTER ab (Formular Umsatzsteuererklärung). Bemessungsgrundlagen sind für das Jahr auf volle Euro
          abgeschnitten und können deshalb um wenige Euro von der Summe der Voranmeldungen abweichen.
        </p>
        <p>
          Nicht enthalten: steuerfreie Umsätze nach § 4 Nr. 8 ff. UStG, Erwerbe zu anderen Sätzen als 19 % und 7 %, § 13b-Umsätze nach dem Grunderwerbsteuergesetz,
          Einfuhrumsatzsteuer, innergemeinschaftliche Dreiecksgeschäfte,
          die Berichtigung nach § 15a UStG und die Anlage UN. Lass die Werte vor der Abgabe von deiner Steuerberatung
          prüfen.
        </p>
      </div>
      {/if}
    {/if}
  </QueryBoundary>
</ReportsShell>
