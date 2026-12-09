<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { Download } from "$lib/brand-icons";
  import { Button, Input, Label, Select, Checkbox, DatePicker, toast } from "$lib/ui";
  import { loadInvoicesForExport } from "$lib/db/invoices";
  import { loadExpensesForExport } from "$lib/db/expenses";
  import { loadDiscountsBetween } from "$lib/db/expense-discounts";
  import { loadTransactionsPaidBetween } from "$lib/db/transactions";
  import { loadFlatRatesBetween } from "$lib/db/flat-rates";
  import { loadReportAssets } from "$lib/db/assets";
  import { capFlatRates } from "$lib/flat-rates/effects";
  import { listCategories as listCuratedCategories } from "$lib/db/expense-categories";
  import type { ExpenseCategory } from "$lib/db/schema";
  import {
    ACCOUNT_MAPS,
    buildDatevCsv,
    DATEV_ACCOUNT_LENGTH,
    datevRangeError,
    defaultDatevFilename,
    type Skr,
  } from "$lib/export/datev";
  import { fromIsoDate, nowUnix, toIsoDate, toUnix } from "$lib/utils/date";
  import {
    assetsBookedBetween,
    describeExportCounts,
    endOfDayUnix,
    fiscalYearStart,
    transactionCategoryAccount,
    resolveItemAccounts,
    resolveReverseChargeItemAccounts,
    withAssetAccount,
  } from "./parts/reports/datev-export";
  import {
    DATEV_LABEL_MAX_LENGTH,
    loadDatevExportSettings,
    saveDatevExportSettings,
  } from "./parts/reports/export-settings";
  import ReportsShell from "./parts/reports/ReportsShell.svelte";
  import { rememberDatevExport } from "./parts/reports/last-export";
  import { saveTextFileWithDialog } from "./parts/reports/save-text-file";

  const remembered = loadDatevExportSettings();

  let dateFromIso = $state(toIsoDate(toUnix(fiscalYearStart(nowUnix()))));
  let dateToIso = $state(toIsoDate(nowUnix()));
  let skr = $state<Skr>("SKR03");
  let beraternr = $state<number | null>(remembered.beraternr);
  let mandantennr = $state<number | null>(remembered.mandantennr);
  let bezeichnung = $state(remembered.bezeichnung);
  let includeInvoices = $state(true);
  let includeExpenses = $state(true);
  let includeCancelled = $state(true);
  let includeTransactions = $state(true);
  let includeFlatRates = $state(true);
  let includeAssets = $state(true);
  let busy = $state(false);
  let preview = $state<{
    invoices: number;
    expenses: number;
    expenseDiscounts: number;
    transactions: number;
    flatRates: number;
    assets: number;
  } | null>(null);

  const skrItems = [
    { value: "SKR03", label: "SKR03 (Standard)" },
    { value: "SKR04", label: "SKR04" },
  ];
  const accounts = $derived(ACCOUNT_MAPS[skr]);

  async function loadCategoriesById(): Promise<Map<number, ExpenseCategory>> {
    const categories = await listCuratedCategories({ includeArchived: true });
    return new Map(categories.map((c) => [c.id, c]));
  }

  /** The Höchstbeträge count per year, so the entries before the range use them up too. */
  async function loadFlatRates(from: number, to: number) {
    const entries = await loadFlatRatesBetween(toUnix(fiscalYearStart(from)), to + 1);
    return capFlatRates(entries).filter((entry) => entry.entryDate >= from);
  }

  async function loadDocuments(from: number, to: number) {
    const [invoices, rawExpenses, discounts, rawTransactions, flatRates, categoriesById, allAssets] = await Promise.all([
      includeInvoices ? loadInvoicesForExport(from, to) : [],
      includeExpenses ? loadExpensesForExport(from, to, { includeCancelled }) : [],
      includeExpenses ? loadDiscountsBetween(from, to) : [],
      includeTransactions ? loadTransactionsPaidBetween(from, to + 1) : [],
      includeFlatRates ? loadFlatRates(from, to) : [],
      loadCategoriesById(),
      loadReportAssets(),
    ]);
    const expenses = rawExpenses.map((expense) => ({
      ...expense,
      items: withAssetAccount(
        (expense.expense.isReverseCharge ? resolveReverseChargeItemAccounts : resolveItemAccounts)(
          expense.items,
          categoriesById,
          skr,
        ),
        allAssets.filter((asset) => asset.expenseId === expense.expense.id),
        accounts,
      ),
    }));
    const assets = includeAssets ? assetsBookedBetween(allAssets, from, to, accounts) : [];
    const transactions = rawTransactions.map((transaction) => ({
      transaction,
      categoryAccount: transactionCategoryAccount(transaction.categoryId, categoriesById, skr),
      categoryKz: transaction.euerKz,
      isKleinunternehmer: transaction.isKleinunternehmer,
    }));
    const expenseDiscounts = discounts.map((d) => ({
      discountedAt: d.discount.discountedAt,
      expenseInternalNumber: d.expenseInternalNumber,
      vendorName: d.vendorName,
      shares: d.shares,
    }));
    return { invoices, expenses, expenseDiscounts, transactions, flatRates, assets };
  }

  type Documents = Awaited<ReturnType<typeof loadDocuments>>;

  const documentCount = (d: Documents) =>
    d.invoices.length + d.expenses.length + d.expenseDiscounts.length + d.transactions.length + d.flatRates.length + d.assets.length;

  const countsOf = (d: Documents) =>
    describeExportCounts(
      d.invoices.length,
      d.expenses.length,
      d.transactions.length,
      d.flatRates.length,
      d.assets.length,
      d.expenseDiscounts.length,
    );

  $effect(() => {
    saveDatevExportSettings({ beraternr, mandantennr, bezeichnung });
  });

  // Every input the loader depends on is read here, because it reads some of them only after an await.
  $effect(() => {
    const [from, to] = [dateFromIso, dateToIso];
    void [includeInvoices, includeExpenses, includeCancelled, includeTransactions, includeFlatRates, includeAssets, skr];
    if (!from || !to) {
      preview = null;
      return;
    }
    let stale = false;
    loadDocuments(fromIsoDate(from), endOfDayUnix(fromIsoDate(to)))
      .then((documents) => {
        if (!stale) {
          preview = {
            invoices: documents.invoices.length,
            expenses: documents.expenses.length,
            expenseDiscounts: documents.expenseDiscounts.length,
            transactions: documents.transactions.length,
            flatRates: documents.flatRates.length,
            assets: documents.assets.length,
          };
        }
      })
      .catch(() => {
        if (!stale) preview = null;
      });
    return () => {
      stale = true;
    };
  });

  async function onExport() {
    if (!includeInvoices && !includeExpenses && !includeTransactions && !includeFlatRates && !includeAssets) {
      toast.error("Nichts ausgewählt", "Mindestens Rechnungen, Ausgaben, Vorgänge, Pauschalen oder Anlagen aktivieren.");
      return;
    }
    busy = true;
    try {
      const from = fromIsoDate(dateFromIso);
      const to = endOfDayUnix(fromIsoDate(dateToIso));
      const rangeError = datevRangeError({
        wjBeginn: fiscalYearStart(from),
        dateFrom: new Date(from * 1000),
        dateTo: new Date(to * 1000),
      });
      if (rangeError) {
        toast.error("Zeitraum zu groß", rangeError);
        return;
      }
      const documents = await loadDocuments(from, to);
      if (documentCount(documents) === 0) {
        toast.error(
          "Keine Belege im Zeitraum",
          "Rechnungen müssen 'Versendet', 'Teilbezahlt' oder 'Bezahlt' sein, Ausgaben 'Offen', 'Teilbezahlt' oder 'Bezahlt'. Vorgänge zählen mit ihrem Zahlungsdatum, Pauschalen mit ihrem Datum, die AfA zum 31.12.",
        );
        return;
      }
      const csv = buildDatevCsv(documents, {
        beraternr: beraternr ?? remembered.beraternr,
        mandantennr: mandantennr ?? remembered.mandantennr,
        wjBeginn: fiscalYearStart(from),
        dateFrom: new Date(from * 1000),
        dateTo: new Date(to * 1000),
        sachkontenlaenge: DATEV_ACCOUNT_LENGTH,
        bezeichnung,
        accounts,
      });
      const saved = await saveTextFileWithDialog({
        defaultPath: defaultDatevFilename(),
        filterName: "DATEV CSV",
        extension: "csv",
        content: csv,
      });
      if (saved) {
        await rememberDatevExport(nowUnix());
        toast.success(`Export gespeichert (${countsOf(documents)})`);
      }
    } catch (e) {
      toast.error("Export fehlgeschlagen", errorMessage(e));
    } finally {
      busy = false;
    }
  }
</script>

<ReportsShell active="/export">
  <div class="max-w-[720px]">
    <p class="mb-5 text-muted-foreground">
      DATEV-konformer Buchungsstapel für deine Steuerberatung, im Format 700 mit einer Buchungszeile pro Umsatzsteuersatz.
      Exportiert werden Rechnungen (Erlöse) und Ausgaben (Aufwände), jeweils mit Stornos, Vorgänge gegen Bank oder Kasse,
      Pauschalen und das Anlagevermögen.
    </p>

    <div class="grid grid-cols-2 items-start gap-x-4 gap-y-3.5">
      <div class="flex flex-col gap-1.5">
        <Label class="text-[13px] font-bold">Zeitraum von</Label>
        <DatePicker bind:value={dateFromIso} />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label class="text-[13px] font-bold">Zeitraum bis</Label>
        <DatePicker bind:value={dateToIso} />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label class="text-[13px] font-bold">Kontenrahmen</Label>
        <Select bind:value={() => skr, (v) => (skr = v as Skr)} items={skrItems} />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label class="text-[13px] font-bold">Bezeichnung (max. {DATEV_LABEL_MAX_LENGTH} Zeichen)</Label>
        <Input bind:value={bezeichnung} maxlength={DATEV_LABEL_MAX_LENGTH} />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label class="text-[13px] font-bold">Beraternummer</Label>
        <Input type="number" bind:value={beraternr} />
        <small class="text-[12.5px] text-muted-foreground">Nur ein Platzhalter im Kopf der Datei.</small>
      </div>
      <div class="flex flex-col gap-1.5">
        <Label class="text-[13px] font-bold">Mandantennummer</Label>
        <Input type="number" bind:value={mandantennr} />
        <small class="text-[12.5px] text-muted-foreground">Ebenfalls ein Platzhalter.</small>
      </div>

      <div class="col-span-2 grid gap-2.5">
        <label class="flex cursor-pointer items-center gap-2.5 font-semibold select-none">
          <Checkbox bind:checked={includeInvoices} />
          <span>
            Rechnungen als Erlöse
            <span class="font-normal text-muted-foreground">(Status „Versendet“, „Teilbezahlt“ oder „Bezahlt“)</span>
          </span>
        </label>
        <label class="flex cursor-pointer items-center gap-2.5 font-semibold select-none">
          <Checkbox bind:checked={includeExpenses} />
          <span>
            Ausgaben als Aufwand
            <span class="font-normal text-muted-foreground">(Status „Offen“, „Teilbezahlt“ oder „Bezahlt“)</span>
          </span>
        </label>
        <label
          class="flex cursor-pointer items-center gap-2.5 pl-6.5 font-semibold select-none {includeExpenses
            ? ''
            : 'text-muted-foreground'}"
        >
          <Checkbox bind:checked={includeCancelled} disabled={!includeExpenses} />
          Stornierte Ausgaben mit aufnehmen
        </label>
        <label class="flex cursor-pointer items-center gap-2.5 font-semibold select-none">
          <Checkbox bind:checked={includeTransactions} />
          <span>
            Vorgänge gegen Bank oder Kasse
            <span class="font-normal text-muted-foreground">(sonstige Einnahmen und Ausgaben, Privat, Steuern; nach Zahlungsdatum)</span>
          </span>
        </label>
        <label class="flex cursor-pointer items-center gap-2.5 font-semibold select-none">
          <Checkbox bind:checked={includeFlatRates} />
          <span>
            Pauschalen und Firmenwagen
            <span class="font-normal text-muted-foreground">(gegen Privateinlagen bzw. Privatentnahmen, höchstens bis zum Jahreshöchstbetrag)</span>
          </span>
        </label>
        <label class="flex cursor-pointer items-center gap-2.5 font-semibold select-none">
          <Checkbox bind:checked={includeAssets} />
          <span>
            Anlagevermögen
            <span class="font-normal text-muted-foreground">(AfA zum 31.12., Einlagen und Abgänge)</span>
          </span>
        </label>
      </div>
    </div>

    <div class="mt-6 flex flex-wrap items-center gap-4 border-t pt-4">
      <Button onclick={onExport} disabled={busy}>
        <Download />
        {busy ? "Exportiere…" : "Exportieren"}
      </Button>
      {#if preview}
        <p class="text-[13px] text-muted-foreground" aria-live="polite">
          {#if preview.invoices + preview.expenses + preview.expenseDiscounts + preview.transactions + preview.flatRates + preview.assets === 0}
            Keine exportierbaren Belege im gewählten Zeitraum.
          {:else}
            Im Zeitraum:
            <strong class="text-foreground"
              >{describeExportCounts(
                preview.invoices,
                preview.expenses,
                preview.transactions,
                preview.flatRates,
                preview.assets,
                preview.expenseDiscounts,
              )}</strong
            >
          {/if}
        </p>
      {/if}
    </div>

    <div class="mt-5 max-w-[78ch] space-y-1.5 text-[13px] text-muted-foreground">
      <p>
        Soll ist der Sammel-Debitor, Haben das Erlöskonto nach Kontenrahmen. Kleinunternehmer- und
        Reverse-Charge-Rechnungen werden auf die jeweiligen Sonderkonten gebucht. Stornorechnungen gehen mit gedrehtem
        Soll und Haben als Storno-Buchung in die Datei.
      </p>
      <p>
        Kontenmapping {skr}: Debitor {accounts.debitor}, Kreditor {accounts.kreditor}, Erlöse 19 % {accounts.revenue19}
        und 7 % {accounts.revenue7}, Aufwand 19 % {accounts.expense19} und 7 % {accounts.expense7}, § 13b-Aufwand zu 19 %
        {accounts.expenseReverseChargeEu[19]} (EU) und {accounts.expenseReverseChargeThirdCountry[19]} (Drittland), zu 7 %
        {accounts.expenseReverseChargeEu[7]} und {accounts.expenseReverseChargeThirdCountry[7]},
        innergemeinschaftlicher Erwerb {accounts.expenseEuAcquisition[19]} (19 %) und
        {accounts.expenseEuAcquisition[7]} (7 %); als Kleinunternehmer ohne Vorsteuer
        {accounts.expenseReverseChargeEuNoInputVat[19]}, {accounts.expenseReverseChargeThirdCountryNoInputVat[19]} und
        {accounts.expenseEuAcquisitionNoInputVat[19]} (19 %), {accounts.expenseReverseChargeEuNoInputVat[7]},
        {accounts.expenseReverseChargeThirdCountryNoInputVat[7]} und {accounts.expenseEuAcquisitionNoInputVat[7]}
        (7 %). Vorgänge: Bank {accounts.bank}, Kasse {accounts.cash}, Privatentnahmen
        {accounts.privateWithdrawal}, Privateinlagen {accounts.privateDeposit}, Privatsteuern {accounts.privateTaxes},
        Umsatzsteuer-Vorauszahlungen {accounts.vatPrepayment}, Gewerbesteuer {accounts.tradeTax}. Nicht abziehbare
        Bewirtung {accounts.entertainmentNondeductible}. Skonto auf Ausgaben: Kreditor an Erhaltene Skonti
        {accounts.discountReceived19} (19 %), {accounts.discountReceived7} (7 %) und
        {accounts.discountReceivedNoInputVat} (ohne Vorsteuer), zum Tag des Skontos. Pauschalen: Homeoffice {accounts.homeOfficeDay}, Arbeitszimmer
        {accounts.study}, Verpflegung {accounts.meals}, Privatwagen {accounts.privateCarTrips}, Entfernungspauschale
        {accounts.commuteAllowance}; Firmenwagen: private Nutzung {accounts.privateCarUse19} und
        {accounts.privateCarUseNoVat}, Wege {accounts.commuteNondeductible} an {accounts.commuteCredit}; private Nutzung
        anderer Anlagegüter {accounts.assetPrivateUse19} und {accounts.assetPrivateUseNoVat}.
      </p>
      <p>
        Anlagevermögen: AfA zum 31.12. oder zum Abgang auf die AfA-Konten (z. B. {accounts.assets.afa.other} sonstige,
        {accounts.assets.afa.vehicle} Kfz, {accounts.assets.afaGwg} GWG, {accounts.assets.afaPool} Sammelposten) an das
        Anlagenkonto, Einlagen an Privateinlagen. Ein Kauf läuft über die Ausgabe der Kategorie Anlagegut; hat sie genau
        ein Anlagegut, bucht sie auf dessen Anlagenkonto. Abgänge: Restbuchwert {accounts.assets.disposalLoss} bzw.
        {accounts.assets.disposalGain}, Erlöse {accounts.assets.saleLoss19} bzw. {accounts.assets.saleGain19}.
      </p>
      <p>Berater- und Mandantennummer trägt deine Steuerberatung beim Import um.</p>
    </div>
  </div>
</ReportsShell>