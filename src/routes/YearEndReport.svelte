<script lang="ts">
  import { untrack } from "svelte";
  import { link, router } from "svelte-spa-router";
  import { invoke } from "@tauri-apps/api/core";
  import { save } from "@tauri-apps/plugin-dialog";
  import { Button, QueryBoundary, Select, Stat, StatRow, StatusBadge, toast } from "$lib/ui";
  import { EUER_KZ } from "$lib/reports/euer-form";
  import { PROCEDURE_DOC_ARCHIVE_NOTE } from "$lib/reports/procedure-doc";
  import { loadAuditExport } from "$lib/reports/audit-export";
  import { loadYearArchive } from "$lib/reports/year-archive";
  import { loadYearEndFacts } from "$lib/reports/year-end";
  import { nowUnix } from "$lib/utils/date";
  import { errorMessage } from "$lib/utils/error-message";
  import { centsToEur } from "$lib/utils/money";
  import { Archive, ChevronRight, Download } from "$lib/brand-icons";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import { pluralize } from "./parts/entity/format";
  import Notice from "./parts/reports/Notice.svelte";
  import ReportsShell from "./parts/reports/ReportsShell.svelte";
  import ReportToolbar from "./parts/reports/ReportToolbar.svelte";
  import { CHECK_STATE, yearEndChecks } from "./parts/reports/year-end-checks";
  import { intQueryParam } from "./invoice/route-query";

  const SELECTABLE_YEARS = 5;

  const currentYear = new Date().getFullYear();
  const linkedYear = untrack(() => intQueryParam(router.querystring, "year"));
  const isSelectableYear = (year: number | null): year is number =>
    year !== null && year <= currentYear && year > currentYear - SELECTABLE_YEARS;

  // Closing a year happens after it ended, so the previous year comes first.
  let yearStr = $state(String(isSelectableYear(linkedYear) ? linkedYear : currentYear - 1));
  let archiving = $state(false);
  let exporting = $state(false);
  const busy = $derived(archiving || exporting);

  const yearItems = Array.from({ length: SELECTABLE_YEARS }, (_, i) => {
    const year = String(currentYear - i);
    return { value: year, label: year };
  });

  const facts = createQueryState(null, () => loadYearEndFacts(Number.parseInt(yearStr, 10), nowUnix()));
  $effect(() => {
    facts.reload();
  });

  const checks = $derived(facts.data ? yearEndChecks(facts.data, currentYear) : []);
  const openCount = $derived(checks.filter((check) => check.state === "open").length);

  function lineAmount(kz: string): number {
    return facts.data?.euer.lines.find((line) => line.kz === kz)?.amountCent ?? 0;
  }

  type ZipSummary = { written: number; missing: string[] };

  const askZipTarget = (defaultPath: string) => save({ defaultPath, filters: [{ name: "ZIP", extensions: ["zip"] }] });

  async function saveArchive(year: number) {
    const target = await askZipTarget(`Zettel_Jahresarchiv_${year}.zip`);
    if (!target) return;
    archiving = true;
    try {
      const { texts, files } = await loadYearArchive(year, new Date());
      const summary = await invoke<ZipSummary>("write_year_archive", { target, texts, files });
      if (summary.missing.length > 0) {
        toast.error(
          "Archiv gespeichert, aber unvollständig",
          `${summary.missing.length} ${pluralize(summary.missing.length, "Datei fehlt", "Dateien fehlen")}; die Liste steht im Archiv unter Fehlende-Dateien.txt.`,
        );
      } else {
        toast.success("Jahresarchiv gespeichert", `${summary.written} Dateien mit Prüfsummen.`);
      }
    } catch (e) {
      toast.error("Archiv nicht gespeichert", errorMessage(e));
    } finally {
      archiving = false;
    }
  }

  async function saveAuditExport(year: number) {
    const target = await askZipTarget(`Zettel_Betriebspruefung_${year}.zip`);
    if (!target) return;
    exporting = true;
    try {
      const { texts, files } = await loadAuditExport(year, new Date());
      const summary = await invoke<ZipSummary>("write_year_archive", { target, texts, files });
      toast.success("Export für die Betriebsprüfung gespeichert", `${summary.written} Dateien mit Prüfsummen, darunter index.xml.`);
    } catch (e) {
      toast.error("Export nicht gespeichert", errorMessage(e));
    } finally {
      exporting = false;
    }
  }
</script>

<ReportsShell active="/reports/year-end">
  <ReportToolbar>
    <Select class="h-8 w-24 text-[13px]" bind:value={yearStr} items={yearItems} aria-label="Jahr" />
    {#snippet actions()}
      <Button
        size="sm"
        onclick={() => facts.data && saveArchive(facts.data.year)}
        disabled={busy || !facts.data || facts.loading}
      >
        <Archive />
        {archiving ? "Speichere…" : "Jahresarchiv speichern"}
      </Button>
      <Button
        variant="outline"
        size="sm"
        onclick={() => facts.data && saveAuditExport(facts.data.year)}
        disabled={busy || !facts.data || facts.loading}
      >
        <Download />
        {exporting ? "Exportiere…" : "Export für die Betriebsprüfung"}
      </Button>
    {/snippet}
  </ReportToolbar>

  <QueryBoundary query={facts}>
    {#if facts.data}
      {@const data = facts.data}
      {#if data.year >= currentYear}
        <Notice>{data.year} läuft noch. Die Prüfliste zeigt den Stand von heute.</Notice>
      {/if}

      <StatRow>
        <Stat label="Betriebseinnahmen" value={centsToEur(lineAmount(EUER_KZ.incomeSum))} />
        <Stat label="Betriebsausgaben" value={centsToEur(lineAmount(EUER_KZ.expenseSum))} />
        <Stat
          label={data.euer.surplusCent < 0 ? "Verlust (Kz 219)" : "Gewinn (Kz 219)"}
          value={centsToEur(Math.abs(data.euer.surplusCent))}
        />
      </StatRow>

      <div class="mb-2.5 flex flex-wrap items-baseline gap-x-2.5">
        <h2>Jahresabschluss {data.year}</h2>
        <span class="text-[13px] text-muted-foreground">
          {openCount === 0 ? "nichts offen" : `${openCount} ${pluralize(openCount, "Punkt", "Punkte")} offen`}
        </span>
      </div>

      <table class="data-list">
        <tbody>
          {#each checks as check (check.id)}
            <tr>
              <td class="w-32 py-3 align-top"><StatusBadge status={check.state} table={CHECK_STATE} /></td>
              <td class="py-3">
                <div>{check.title}</div>
                {#if check.detail}
                  <div class="text-[13px] text-muted-foreground">{check.detail}</div>
                {/if}
              </td>
              <td class="py-3 text-right align-top">
                {#if check.link}
                  <Button variant="ghost" size="sm" href={check.link.href} class="group">
                    {check.link.label}
                    <ChevronRight class="transition-transform group-hover:translate-x-0.5" />
                  </Button>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>

      <div class="mt-5 max-w-[78ch] space-y-1.5 text-[13px] text-muted-foreground">
        <p>
          Die Prüfliste sagt, was vor der Anlage EÜR erledigt sein sollte. Abgeben musst du selbst; danach vermerkst du
          die Abgabe in der
          <a href={`/reports/euer?year=${data.year}`} use:link class="underline underline-offset-2 hover:text-foreground">Anlage EÜR</a>.
        </p>
        <p>
          Das Jahresarchiv ist eine ZIP-Datei mit der Anlage EÜR, den Voranmeldungen, der Umsatzsteuererklärung und den
          Zusammenfassenden Meldungen des Jahres als CSV, den PDFs der
          Rechnungen und Ausgaben, die {data.year} ausgestellt oder bezahlt wurden, den Belegen der Vorgänge, die in der Anlage EÜR
          {data.year} zählen, den Übermittlungsprotokollen der
          Abgaben. {PROCEDURE_DOC_ARCHIVE_NOTE} Pruefsummen.sha256 nennt die SHA-256-Prüfsumme jeder Datei. Bewahre das Archiv getrennt vom Rechner auf;
          es ersetzt keine Datensicherung der Datenbank.
        </p>
        <p>
          Der Export für die Betriebsprüfung ist die Datenüberlassung (Z3-Zugriff) für {data.year}: eine ZIP-Datei mit
          index.xml und einer CSV-Tabelle je Bereich (Rechnungen, Ausgaben, Zahlungen, Vorgänge, Anlagen, Kunden,
          Lieferanten, Bankumsätze, Änderungsprotokoll) im Beschreibungsstandard, den die Prüfsoftware IDEA einliest. index.xml
          verweist auf die Datei gdpdu-01-09-2004.dtd; sie gehört zum Beschreibungsstandard und liegt nicht bei. Lege sie
          neben index.xml, wenn die Prüfsoftware sie verlangt. Die Belege liefert das Jahresarchiv.
        </p>
      </div>
    {/if}
  </QueryBoundary>
</ReportsShell>
