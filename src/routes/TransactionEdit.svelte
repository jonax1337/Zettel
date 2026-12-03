<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { tick, untrack } from "svelte";
  import { push, router } from "svelte-spa-router";
  import { getBankBooking, linkBookingToTransaction, transactionLinkRejection, type BankBookingRow } from "$lib/db/bank";
  import { listCategories } from "$lib/db/expense-categories";
  import { isKleinunternehmerAt, listKleinunternehmerPeriods, type KleinunternehmerPeriod } from "$lib/db/kleinunternehmer";
  import type { ExpenseCategory, TaxType, Transaction, TransactionKind } from "$lib/db/schema";
  import { createTransaction, deleteTransaction, getTransaction, updateTransaction } from "$lib/db/transactions";
  import { importTransactionDocument } from "$lib/sidecar/extract";
  import {
    carriesVat,
    isTaxKind,
    PAYMENT_METHOD_LABELS,
    qualifiesForPriorYear,
    TAX_TYPE_LABELS,
    TRANSACTION_KIND_LABELS,
    TRANSACTION_KINDS,
    transactionErrors,
    transactionReference,
  } from "$lib/transactions/rules";
  import {
    Button,
    CheckField,
    ConfirmDialog,
    DatePicker,
    DropdownItem,
    DropdownMenu,
    Field,
    FieldGrid,
    FormSection,
    Input,
    MoreActionsTrigger,
    PageHeader,
    SaveBar,
    Segmented,
    Select,
    Textarea,
    focusFirstInvalid,
    toast,
  } from "$lib/ui";
  import { Trash2 } from "$lib/brand-icons";
  import { formatDate, nowUnix, toIsoDate } from "$lib/utils/date";
  import { centsToEur } from "$lib/utils/money";
  import { intQueryParam, queryParam } from "./invoice/route-query";
  import { transactionFormFromBooking } from "./parts/bank/bank-view";
  import { VAT_RATE_ITEMS } from "$lib/utils/vat";
  import { createEntityForm } from "./parts/entity/entity-form.svelte";
  import TransactionReceipt from "./parts/transaction/TransactionReceipt.svelte";
  import { categoryChoices } from "./parts/expense/expense-form";
  import {
    emptyTransactionForm,
    formFromTransaction,
    formForPrepayment,
    inputFromForm,
    prepaymentPrefillFromQuery,
    WHOLE_YEAR,
    type TransactionFormState,
  } from "./parts/transaction/transaction-form";

  type Props = {
    mode: "new" | "edit";
    params?: { id?: string };
  };
  let { mode, params }: Props = $props();

  const LIST_ROUTE = "/transactions";
  const BANK_ROUTE = "/bank-import";
  /** Set when the Vorgang is created from a bank booking, which it is then linked to. */
  const bookingId = untrack(() => (mode === "new" ? intQueryParam(router.querystring, "booking") : null));
  let sourceBooking = $state<BankBookingRow | null>(null);

  // Copied into the document folder only on save, so abandoning the form leaves no stray file.
  let pendingReceiptSource = $state<string | null>(null);
  // The to-do list links here with a Vorauszahlung to record; set up front so the form starts out unchanged.
  const prepayment = untrack(() =>
    mode === "new"
      ? prepaymentPrefillFromQuery({
          tax: queryParam(router.querystring, "prepayment"),
          year: intQueryParam(router.querystring, "year"),
          quarter: intQueryParam(router.querystring, "quarter"),
          amountCent: intQueryParam(router.querystring, "amount"),
        })
      : null,
  );
  const blankForm = emptyTransactionForm(toIsoDate(nowUnix()));
  let form = $state<TransactionFormState>(prepayment ? formForPrepayment(blankForm, prepayment) : blankForm);
  let existing = $state<Transaction | null>(null);
  let categories = $state<ExpenseCategory[]>([]);
  let periods = $state<KleinunternehmerPeriod[]>([]);

  const entity = createEntityForm({
    mode: () => mode,
    fetchById: getTransaction,
    notFoundMessage: "Vorgang nicht gefunden.",
    onLoaded: (t) => {
      existing = t;
      form = formFromTransaction(t);
    },
    create: createAndLink,
    update: async (id) => {
      await storePendingReceipt();
      await updateTransaction(id, inputFromForm(form));
    },
    createdMessage: "Vorgang erfasst",
    listRoute: bookingId !== null ? BANK_ROUTE : LIST_ROUTE,
    unsavedState: () => [form, pendingReceiptSource],
  });

  $effect(() => {
    if (mode === "edit") entity.loadTarget(params?.id);
  });

  $effect(() => {
    if (bookingId === null) return;
    getBankBooking(bookingId)
      .then((booking) => {
        if (!booking) throw new Error("Der Kontoumsatz wurde nicht gefunden.");
        sourceBooking = booking;
        form = transactionFormFromBooking(booking, untrack(() => form));
      })
      .catch((e) => toast.error("Kontoumsatz konnte nicht geladen werden", errorMessage(e)));
  });

  /** The folder is that of the year of payment, which the form holds as an ISO date. */
  async function storePendingReceipt() {
    if (!pendingReceiptSource) return;
    form.pdfPath = await importTransactionDocument(pendingReceiptSource, Number(form.paidIso.slice(0, 4)));
    // A failed save below must not copy the file a second time on retry.
    pendingReceiptSource = null;
  }

  /** Drops a picked file first; only without one does it detach the stored Beleg. */
  function removeReceipt() {
    if (pendingReceiptSource) {
      pendingReceiptSource = null;
      return;
    }
    form.pdfPath = null;
  }

  async function createAndLink(): Promise<number> {
    await storePendingReceipt();
    const id = await createTransaction(inputFromForm(form));
    if (sourceBooking) await linkBookingToTransaction(sourceBooking.id, id);
    return id;
  }

  /** Checked before saving, so a Vorgang that cannot stand for the booking is not created at all. */
  const bookingError = $derived(
    sourceBooking
      ? transactionLinkRejection(sourceBooking, {
          kind: form.kind,
          amountCent: inputFromForm(form).amountCent,
          paymentMethod: form.paymentMethod,
        })
      : null,
  );

  $effect(() => {
    Promise.all([listCategories({ includeArchived: true }), listKleinunternehmerPeriods()])
      .then(([loadedCategories, loadedPeriods]) => {
        categories = loadedCategories;
        periods = loadedPeriods;
      })
      .catch((e) => toast.error("Kategorien konnten nicht geladen werden", errorMessage(e)));
  });

  const kindItems = TRANSACTION_KINDS.map((kind) => ({ value: kind, label: TRANSACTION_KIND_LABELS[kind] }));
  const paymentItems = Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => ({ value, label }));
  const taxTypeItems = Object.entries(TAX_TYPE_LABELS).map(([value, label]) => ({ value, label }));
  const quarterItems = [
    { value: WHOLE_YEAR, label: "ganzes Jahr" },
    ...[1, 2, 3, 4].map((q) => ({ value: String(q), label: `${q}. Quartal` })),
  ];
  const categoryItems = $derived([
    { value: "", label: "Übrige Betriebsausgaben (ohne Kategorie)" },
    ...categoryChoices(categories, form.categoryId ? Number(form.categoryId) : null),
  ]);

  const input = $derived(inputFromForm(form));
  const isKleinunternehmer = $derived(input.paidAt > 0 && isKleinunternehmerAt(periods, input.paidAt));
  const showsPriorYearChoice = $derived(qualifiesForPriorYear(input));

  const COUNTERPARTY_PLACEHOLDER: Record<TransactionKind, string> = {
    income: "z. B. Volkshochschule",
    expense: "z. B. Deutsche Post",
    private_withdrawal: "optional",
    private_deposit: "optional",
    tax_payment: "z. B. Finanzamt Berlin-Mitte",
    tax_refund: "z. B. Finanzamt Berlin-Mitte",
  };

  const vatHint = $derived.by(() => {
    if (form.kind === "income") {
      return isKleinunternehmer ? "Als Kleinunternehmer weist du keine Umsatzsteuer aus." : "Die im Betrag enthaltene Umsatzsteuer.";
    }
    if (isKleinunternehmer) return "Als Kleinunternehmer ziehst du keine Vorsteuer ab; der Betrag zählt brutto.";
    return "Vorsteuer nur mit Rechnung; bis 250 € reicht eine Kleinbetragsrechnung.";
  });

  let formEl = $state<HTMLFormElement | null>(null);
  let attempted = $state(false);
  const errors = $derived(attempted ? transactionErrors(input, isKleinunternehmer) : {});

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    attempted = true;
    if (bookingError) {
      toast.error("Passt nicht zum Kontoumsatz", bookingError);
      return;
    }
    if (Object.keys(transactionErrors(input, isKleinunternehmer)).length > 0) {
      await tick();
      if (formEl) focusFirstInvalid(formEl);
      return;
    }
    await entity.save();
  }

  let confirmDeleteOpen = $state(false);

  async function confirmDelete() {
    if (!existing) return;
    try {
      await deleteTransaction(existing.id);
      toast.success("Vorgang gelöscht");
      push(LIST_ROUTE);
    } catch (e) {
      toast.error("Löschen fehlgeschlagen", errorMessage(e));
    }
  }
</script>

<PageHeader
  title={existing ? `Vorgang ${transactionReference(existing.id)}` : "Neuer Vorgang"}
  subtitle={sourceBooking
    ? `Aus dem Kontoumsatz vom ${formatDate(sourceBooking.bookedOn)} über ${centsToEur(Math.abs(sourceBooking.openCent))}. Beim Speichern wird der Vorgang mit ihm verbunden.`
    : undefined}
  back={bookingId !== null ? { href: BANK_ROUTE, label: "Bank-Abgleich" } : { href: LIST_ROUTE, label: "Vorgänge" }}
>
  {#snippet actions()}
    {#if existing}
      <DropdownMenu>
        {#snippet trigger()}
          <MoreActionsTrigger />
        {/snippet}
        <DropdownItem destructive onSelect={() => (confirmDeleteOpen = true)}>
          <Trash2 />
          Löschen
        </DropdownItem>
      </DropdownMenu>
    {/if}
  {/snippet}
</PageHeader>

{#if entity.loading}
  <p class="text-sm text-muted-foreground">Lade…</p>
{:else}
  <form bind:this={formEl} onsubmit={handleSubmit} novalidate>
    <div class="max-w-2xl">
      <FormSection title="Vorgang">
        <FieldGrid>
          <Field label="Art" required error={errors.kind}>
            <Select bind:value={() => form.kind, (v) => (form.kind = v as TransactionKind)} items={kindItems} />
          </Field>
          <Field label="Zahlungsart">
            <Segmented
              bind:value={() => form.paymentMethod, (v) => (form.paymentMethod = v as TransactionFormState["paymentMethod"])}
              items={paymentItems}
              ariaLabel="Zahlungsart"
            />
          </Field>
          <Field label="Datum" required error={errors.paidAt} hint="Der Tag, an dem das Geld geflossen ist.">
            <DatePicker bind:value={form.paidIso} />
          </Field>
          <Field label="Betrag (brutto, €)" required error={errors.amountCent}>
            <Input bind:value={form.amountText} inputmode="decimal" placeholder="0,00" />
          </Field>
          <Field label="Beschreibung" required wide error={errors.description}>
            <Input bind:value={form.description} placeholder="z. B. Porto Briefmarken" />
          </Field>
          <Field label="Gegenüber" wide hint="Wer gezahlt hat oder bezahlt wurde, falls es keinen Kunden oder Lieferanten dafür gibt.">
            <Input bind:value={form.counterparty} placeholder={COUNTERPARTY_PLACEHOLDER[form.kind]} />
          </Field>
        </FieldGrid>
      </FormSection>

      {#if carriesVat(form.kind)}
        <FormSection title={form.kind === "expense" ? "Umsatzsteuer und Kategorie" : "Umsatzsteuer"}>
          <FieldGrid>
            <Field label="USt-Satz" error={errors.vatRate} hint={vatHint}>
              <Select bind:value={form.vatRate} items={VAT_RATE_ITEMS} />
            </Field>
            {#if form.kind === "expense"}
              <Field label="Kategorie" hint="Bestimmt die Zeile der Anlage EÜR und das DATEV-Konto.">
                <Select bind:value={form.categoryId} items={categoryItems} class="*:first:truncate" />
              </Field>
            {/if}
          </FieldGrid>
        </FormSection>
      {/if}

      {#if isTaxKind(form.kind)}
        <FormSection title="Steuer">
          <FieldGrid>
            <Field label="Steuerart" required wide error={errors.taxType}>
              <Select bind:value={() => form.taxType, (v) => (form.taxType = v as TaxType)} items={taxTypeItems} />
            </Field>
            <Field label="Für das Jahr" required error={errors.periodYear}>
              <Input bind:value={form.periodYear} inputmode="numeric" placeholder="z. B. 2026" />
            </Field>
            <Field label="Zeitraum" error={errors.periodQuarter} hint="Vorauszahlungen gehören zu einem Quartal, Nachzahlungen zum ganzen Jahr.">
              <Select bind:value={form.periodQuarter} items={quarterItems} />
            </Field>
            {#if showsPriorYearChoice}
              <CheckField
                bind:checked={form.booksInPriorYear}
                wide
                label="In der Anlage EÜR des Vorjahres zählen (10-Tage-Regel)"
                hint="Nur wenn sie bis 10. Januar fällig und gezahlt war (amtliche Anleitung zur Anlage EÜR). Mit Dauerfristverlängerung ist eine Vorauszahlung einen Monat später fällig (§ 46 UStDV) und zählt im Jahr der Zahlung."
              />
            {/if}
          </FieldGrid>
        </FormSection>
      {/if}

      <FormSection title="Beleg">
        <TransactionReceipt
          storedPath={form.pdfPath}
          pendingSource={pendingReceiptSource}
          onAttach={(path) => (pendingReceiptSource = path)}
          onRemove={removeReceipt}
        />
      </FormSection>

      <FormSection title="Notiz">
        <FieldGrid>
          <Field label="Interne Notiz" wide hint="Nur für dich, etwa wo der Beleg liegt.">
            <Textarea rows={2} bind:value={form.notes} />
          </Field>
        </FieldGrid>
      </FormSection>
    </div>

    <SaveBar>
      <Button type="submit" disabled={entity.saving}>{entity.saving ? "Speichere…" : "Speichern"}</Button>
      <Button type="button" variant="outline" onclick={() => push(LIST_ROUTE)}>Abbrechen</Button>
      {#if entity.error}
        <span class="min-w-0 text-sm text-destructive" role="alert">{entity.error}</span>
      {/if}
    </SaveBar>
  </form>
{/if}

<ConfirmDialog
  bind:open={confirmDeleteOpen}
  title="Vorgang löschen?"
  description="Der Vorgang verschwindet aus Liste, Auswertungen und DATEV-Export. Das Änderungsprotokoll behält ihn."
  confirmLabel="Löschen"
  destructive
  onConfirm={confirmDelete}
/>
