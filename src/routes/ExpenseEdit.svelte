<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { guardUnsavedChanges } from "$lib/utils/unsaved-guard.svelte";
  import { push, router } from "svelte-spa-router";
  import { assignBookingToExpense, getBankBooking, type BankBookingRow } from "$lib/db/bank";
  import { onDestroy, tick, untrack } from "svelte";
  import { listVendors, type VendorInput } from "$lib/db/queries";
  import {
    cancelExpense,
    computeTotals,
    createExpense,
    deleteExpense,
    getExpense,
    listCategories,
    hasPayments,
    listExpenses,
    recordExpenseValidation,
    updateExpense,
    type ExpenseFormInput,
  } from "$lib/db/expenses";
  import type { CatalogItem, Expense, ExpenseCategory, ExpenseDiscount, ExpensePayment, Vendor } from "$lib/db/schema";
  import { listExpensePayments } from "$lib/db/expense-payments";
  import { getExpenseDiscount } from "$lib/db/expense-discounts";
  import { listCategories as listCuratedCategories } from "$lib/db/expense-categories";
  import { importExpensePdf } from "$lib/sidecar/extract";
  import { formatDate, fromIsoDate, toIsoDate } from "$lib/utils/date";
  import ValidationBadge from "$lib/components/ValidationBadge.svelte";
  import {
    Button,
    CatalogPicker,
    ConfirmDialog,
    DatePicker,
    DropdownItem,
    DropdownMenu,
    Field,
    FormSection,
    Input,
    MoreActionsTrigger,
    PageHeader,
    SaveBar,
    Select,
    Textarea,
    focusFirstInvalid,
    toast,
  } from "$lib/ui";
  import { Package, Plus, Repeat, Trash2, X } from "$lib/brand-icons";
  import { fetchEditTarget, parseId } from "./parts/entity/edit-target";
  import { centsToPriceText } from "./parts/entity/format";
  import { vatRateForNewItem } from "$lib/utils/vat";
  import ExpenseItemsTable from "./parts/expense/ExpenseItemsTable.svelte";
  import ExpenseAssets from "./parts/expense/ExpenseAssets.svelte";
  import ExpensePayments from "./parts/expense/ExpensePayments.svelte";
  import { FIXED_ASSET_KZ } from "$lib/reports/euer-form";
  import ReceiptDropZone from "./parts/expense/ReceiptDropZone.svelte";
  import { hasErrors, validateExpenseForm } from "./parts/expense/form-validation";
  import { importWhenReady, takePendingImport } from "./parts/expense/pending-import";
  import { addToInbox, inboxContains, removeInboxFile } from "$lib/inbox";
  import { pluralize } from "./parts/entity/format";
  import VendorQuickCreateDialog from "./parts/expense/VendorQuickCreateDialog.svelte";
  import { findDuplicateExpense, type ComparableExpense } from "./parts/expense/duplicate-check";
  import { vendorDraftFromBooking, vendorDraftFromOutcome } from "./parts/expense/vendor-draft";
  import { expenseFormFromBooking } from "./parts/bank/bank-view";
  import { intQueryParam, queryParam } from "./invoice/route-query";
  import {
    applyInvoiceExtract,
    applyTextExtract,
    untakenAmountsReason,
    commitPendingPrices,
    emptyExpenseForm,
    emptyItemRow,
    applyVatTreatment,
    EXPENSE_VAT_TREATMENT_HINTS,
    EXPENSE_VAT_TREATMENT_ITEMS,
    isReverseCharge,
    itemInputFromRow,
    itemRowFromStored,
    vatTreatmentOf,
    type ExpenseFormState,
  } from "./parts/expense/expense-form";
  import {
    readExpenseDocument,
    validateImportedDocument,
    type DocumentReadOutcome,
    type ImportValidation,
  } from "./parts/expense/document-import";
  import { vendorFileSlug } from "./parts/expense/vendor-match";
  import { centsToEur } from "$lib/utils/money";

  type Props = {
    mode: "new" | "edit";
    params?: { id?: string };
  };
  let { mode, params }: Props = $props();

  const BANK_ROUTE = "/bank-import";
  /** Set when the expense is created from a bank booking, which it is then paid by. */
  const bookingId = untrack(() => (mode === "new" ? intQueryParam(router.querystring, "booking") : null));
  let sourceBooking = $state<BankBookingRow | null>(null);
  /** Coming from the bank reconciliation, which offers to book a small rest as a Skonto. */
  const offerDiscount = untrack(() => mode === "edit" && queryParam(router.querystring, "discount") === "1");

  let vendors = $state<Vendor[]>([]);
  let categorySuggestions = $state<string[]>([]);
  let curatedCategories = $state<ExpenseCategory[]>([]);
  let id = $state<number | null>(null);
  let existing = $state<Expense | null>(null);
  let payments = $state<ExpensePayment[]>([]);
  let discount = $state<ExpenseDiscount | null>(null);
  let loaded = $state(false);
  const loading = $derived(mode === "edit" && !loaded);

  let saving = $state(false);
  let error = $state<string | null>(null);
  // Field messages appear only after a failed save, then follow the form live.
  let attempted = $state(false);
  let formEl = $state<HTMLFormElement | null>(null);
  let vendorsLoaded = $state(false);
  let destroyed = false;
  onDestroy(() => (destroyed = true));
  // Taken when the editor is created, so a failed or abandoned load cannot leak it into a later editor.
  const pendingImport = untrack(() => (mode === "new" ? takePendingImport() : null));
  let queuedPdf = $state<string | null>(pendingImport?.path ?? null);
  // The Eingang file this expense is captured from; it leaves the folder once the expense holds a copy of it.
  let inboxSource = $state<string | null>(pendingImport?.fromInbox ? pendingImport.path : null);
  let storedReceiptSource: string | null = null;

  type AfterSave = "leave" | "again";

  const form = $state<ExpenseFormState>(emptyExpenseForm());
  let pdfPath = $state<string | null>(null);
  // Copied into the document folder only on save, so abandoning the form leaves no stray file.
  let pendingPdfSource = $state<string | null>(null);

  let confirmDeleteOpen = $state(false);
  let confirmCancelOpen = $state(false);
  let catalogPickerOpen = $state(false);
  let vendorDialogOpen = $state(false);
  let vendorDraft = $state<VendorInput | null>(null);
  let confirmDuplicateOpen = $state(false);
  let duplicateOf = $state<ComparableExpense | null>(null);
  let afterDuplicateConfirm = $state<AfterSave>("leave");
  // Both save buttons submit the form; this tells the handler which one was pressed.
  let submitMode: AfterSave = "leave";

  let importing = $state(false);
  // Saving while a receipt is still read would store the expense without it.
  const readingReceipt = $derived(importing || queuedPdf !== null);
  let importedNote = $state<string | null>(null);
  let zugferdExtracted = $state(false);
  let validation = $state<ImportValidation | null>(null);

  const fieldErrors = $derived(attempted ? validateExpenseForm(form) : {});
  const reverseCharge = $derived(isReverseCharge(form));
  const vatTreatment = $derived(vatTreatmentOf(form));
  const selectedVendor = $derived(vendors.find((v) => String(v.id) === form.vendorId) ?? null);
  const totals = $derived(computeTotals(form.items, { isReverseCharge: reverseCharge }));
  const editable = $derived(
    mode === "new" ||
      (existing !== null && !hasPayments(existing.status) && existing.status !== "cancelled"),
  );
  const vendorItems = $derived(
    vendors.map((v) => ({ value: String(v.id), label: `${v.vendorNumber} — ${v.name}` })),
  );
  const loadFailed = $derived(mode === "edit" && loaded && existing === null);
  const canAttachPdf = $derived(mode === "new" || (editable && existing !== null));
  const pdfZoneHint = $derived(
    mode === "new"
      ? undefined
      : pdfPath
        ? `Aktuell: ${pdfPath}. Ein neuer Beleg ersetzt ihn beim Speichern.`
        : "Noch kein Beleg hinterlegt.",
  );
  const canCancel = $derived(existing?.status === "open");
  const canDelete = $derived(existing !== null && !hasPayments(existing.status));
  const duplicateDescription = $derived(
    duplicateOf
      ? `Für diesen Lieferanten gibt es bereits ${duplicateOf.internalNumber}${duplicateOf.number ? ` (Beleg-Nr. ${duplicateOf.number})` : ""} über ${centsToEur(duplicateOf.total)}. Trotzdem speichern?`
      : "",
  );

  async function selectCreatedVendor(vendorId: number) {
    try {
      vendors = await listVendors();
      form.vendorId = String(vendorId);
    } catch (e) {
      toast.error("Lieferanten konnten nicht geladen werden", errorMessage(e));
    }
  }

  $effect(() => {
    const lookups = Promise.all([listVendors(), listCategories(), listCuratedCategories({ includeArchived: true })])
      .then(([loadedVendors, suggestions, curated]) => {
        vendors = loadedVendors;
        categorySuggestions = suggestions;
        curatedCategories = curated;
      })
      .catch((e) => (error = errorMessage(e)))
      .finally(() => (vendorsLoaded = true));
    // A PDF dropped on the expense list is read once the vendors are known for matching.
    const dropped = untrack(() => queuedPdf);
    if (dropped) {
      void importWhenReady(dropped, lookups, () => !destroyed, (path) => {
        queuedPdf = null;
        return handleImport(path);
      });
    }
  });

  $effect(() => {
    if (bookingId === null || !vendorsLoaded) return;
    untrack(() => {
      getBankBooking(bookingId)
        .then((booking) => {
          if (!booking) throw new Error("Der Kontoumsatz wurde nicht gefunden.");
          sourceBooking = booking;
          Object.assign(form, expenseFormFromBooking(booking, vendors, vatRateForNewItem(false), form));
          if (!form.vendorId) vendorDraft = vendorDraftFromBooking(booking);
        })
        .catch((e) => toast.error("Kontoumsatz konnte nicht geladen werden", errorMessage(e)));
    });
  });

  async function onReceiptFiles([first, ...more]: string[]) {
    if (readingReceipt) {
      toast.warning("Der abgelegte Beleg wird noch gelesen", "Lege weitere Dateien danach ab.");
      return;
    }
    if (more.length > 0) void parkInInbox(more);
    // A file of unknown origin stays in the Eingang folder; nothing is deleted on a guess.
    inboxSource = (await inboxContains(first).catch(() => false)) ? first : null;
    return handleImport(first);
  }

  /** One expense takes one receipt; the others wait under „Zu erfassen“. */
  async function parkInInbox(paths: string[]) {
    try {
      const parked = await addToInbox(paths);
      toast.success(
        `${parked.length} weitere ${pluralize(parked.length, "Beleg wartet", "Belege warten")} unter „Zu erfassen“`,
        "Du findest sie in der Liste der Ausgaben.",
      );
    } catch (e) {
      toast.error("Weitere Belege nicht übernommen", errorMessage(e));
    }
  }

  function onReplacementFiles([first, ...more]: string[]) {
    if (more.length > 0) toast.warning("Nur ein Beleg pro Ausgabe", "Die erste Datei wird verwendet.");
    attachPdf(first);
  }

  // Only when the vendor changes: a user who clears a category must not get it refilled.
  $effect(() => {
    const defaultCategory = selectedVendor?.defaultCategory;
    if (mode !== "new" || !defaultCategory) return;
    untrack(() => {
      for (const item of form.items) item.category ||= defaultCategory;
    });
  });

  $effect(() => {
    if (!reverseCharge) return;
    for (const item of form.items) item.vatRate = 0;
  });

  $effect(() => {
    if (mode !== "edit") return;
    fetchEditTarget(params?.id, getExpense, "Ausgabe nicht gefunden.")
      .then((target) => {
        if ("error" in target) {
          error = target.error;
          return;
        }
        id = target.id;
        applyStoredExpense(target.value);
        return loadPayments(target.id);
      })
      .catch((e) => (error = errorMessage(e)))
      .finally(() => (loaded = true));
  });

  function applyStoredExpense({ expense, items }: NonNullable<Awaited<ReturnType<typeof getExpense>>>) {
    existing = expense;
    pdfPath = expense.pdfPath;
    form.vendorId = String(expense.vendorId);
    form.vendorNumber = expense.number ?? "";
    form.issueDateIso = toIsoDate(expense.issueDate);
    form.dueDateIso = expense.dueDate ? toIsoDate(expense.dueDate) : "";
    form.notes = expense.notes ?? "";
    form.reverseChargeType = expense.reverseChargeType;
    form.supplyKind = expense.supplyKind;
    form.items = items.map(itemRowFromStored);
  }

  function addItem() {
    form.items.push(
      emptyItemRow({
        category: selectedVendor?.defaultCategory ?? null,
        vatRate: vatRateForNewItem(reverseCharge),
      }),
    );
  }

  function addFromCatalog(catalogItem: CatalogItem) {
    form.items.push(
      emptyItemRow({
        description: catalogItem.name + (catalogItem.descriptionDe ? ` — ${catalogItem.descriptionDe}` : ""),
        category: selectedVendor?.defaultCategory ?? null,
        datevAccount: catalogItem.defaultDatevAccount ?? null,
        unit: catalogItem.unit,
        unitPrice: catalogItem.defaultUnitPrice,
        vatRate: reverseCharge ? 0 : catalogItem.defaultVatRate,
        priceText: centsToPriceText(catalogItem.defaultUnitPrice),
      }),
    );
  }

  function applyReadOutcome(outcome: DocumentReadOutcome) {
    zugferdExtracted = outcome.kind === "einvoice";
    if (outcome.kind === "einvoice") {
      applyInvoiceExtract(form, outcome.data, outcome.vendor);
    } else if (outcome.kind === "text") {
      applyTextExtract(form, outcome.data, outcome.vendor);
    }
  }

  function announceImport(outcome: DocumentReadOutcome) {
    const storedNote = "Der Beleg wird beim Speichern abgelegt";
    switch (outcome.kind) {
      case "einvoice": {
        announceEinvoiceImport(outcome.vendor, storedNote);
        const notTaken = untakenAmountsReason(outcome.data);
        if (notTaken) toast.warning("Beträge nicht übernommen", notTaken);
        break;
      }
      case "text":
        toast.warning(
          outcome.recognized ? "Text des Belegs erkannt" : "Keine E-Rechnung, Werte aus dem Text gelesen",
          outcome.vendor
            ? `Lieferant „${outcome.vendor.name}" über den Text zugeordnet. Bitte alle Felder prüfen.`
            : "Felder bestmöglich vorbefüllt, bitte alle Werte prüfen.",
        );
        importedNote = `${storedNote}. Aus dem Text vorbefüllt, Werte prüfen.`;
        break;
      case "extract-failed":
        toast.error("Beleg konnte nicht gelesen werden", outcome.message);
        importedNote = storedNote;
        break;
      case "empty":
        toast.warning(
          "Nichts zum Übernehmen gefunden",
          outcome.noRecognition
            ? "Dieses System hat keine Texterkennung. Bitte die Angaben von Hand eintragen."
            : "Weder E-Rechnung noch lesbarer Text gefunden. Bitte die Angaben von Hand eintragen.",
        );
        importedNote = storedNote;
        break;
    }
  }

  function announceEinvoiceImport(vendor: Vendor | null, storedNote: string) {
    if (vendor) {
      toast.success("E-Rechnung übernommen", `Lieferant „${vendor.name}" automatisch zugeordnet.`);
      importedNote = storedNote;
      return;
    }
    toast.action(
      "E-Rechnung übernommen",
      {
        label: "Lieferant anlegen",
        onClick: () => {
          vendorDialogOpen = true;
        },
      },
      { description: "Kein passender Lieferant — bitte anlegen oder oben auswählen." },
    );
    importedNote = `${storedNote}. Lieferant fehlt.`;
  }

  async function handleImport(srcPath: string) {
    if (importing) return;
    importing = true;
    importedNote = null;
    // Attached before reading: a receipt that cannot be read is still the Beleg of the expense.
    pendingPdfSource = srcPath;
    try {
      const outcome = await readExpenseDocument(srcPath, vendors);
      applyReadOutcome(outcome);
      const matchedVendor = outcome.kind === "einvoice" || outcome.kind === "text" ? outcome.vendor : null;
      vendorDraft = matchedVendor ? null : vendorDraftFromOutcome(outcome);
      validation = outcome.kind === "einvoice" ? await validateImportedDocument(srcPath) : null;
      announceImport(outcome);
    } catch (e) {
      toast.error("Beleg konnte nicht gelesen werden", `${errorMessage(e)} Er wird trotzdem beim Speichern abgelegt.`);
    } finally {
      importing = false;
    }
  }

  function attachPdf(srcPath: string) {
    pendingPdfSource = srcPath;
    importedNote = "Der neue Beleg wird beim Speichern abgelegt.";
  }

  async function storePendingPdf(vendorId: number) {
    if (!pendingPdfSource) return;
    const vendor = vendors.find((v) => v.id === vendorId) ?? null;
    pdfPath = await importExpensePdf(pendingPdfSource, vendorFileSlug(vendor));
    storedReceiptSource = pendingPdfSource;
    // A failed save below must not copy the PDF a second time on retry.
    pendingPdfSource = null;
  }

  function buildInput(vendorId: number): ExpenseFormInput {
    return {
      number: form.vendorNumber.trim() || null,
      vendorId,
      issueDate: fromIsoDate(form.issueDateIso),
      dueDate: form.dueDateIso ? fromIsoDate(form.dueDateIso) : null,
      notes: form.notes.trim() || null,
      reverseChargeType: form.reverseChargeType,
      supplyKind: form.supplyKind,
      pdfPath,
      items: form.items.map(itemInputFromRow),
    };
  }

  async function persist(input: ExpenseFormInput): Promise<number | null> {
    if (mode === "new") {
      const createdId = await createExpense(input, { zugferdExtracted });
      toast.success("Ausgabe erfasst");
      return createdId;
    }
    if (id === null) return null;
    await updateExpense(id, input);
    toast.success("Änderungen gespeichert");
    return id;
  }

  /** Validation is metadata, not core data, so a failure here must not undo the save. */
  async function recordValidation(expenseId: number, result: ImportValidation) {
    try {
      await recordExpenseValidation(expenseId, result.status, result.findingsCount);
    } catch (e) {
      toast.warning("Validierungsstatus nicht gespeichert", errorMessage(e));
    }
  }

  /** Returns the vendor id when the form is complete; otherwise the messages show next to their fields. */
  function validForm(): number | null {
    commitPendingPrices(form.items);
    attempted = true;
    const vendorId = parseId(form.vendorId);
    if (vendorId !== null && !hasErrors(validateExpenseForm(form))) return vendorId;
    // The sticky bar hides the fields; take the user to the first problem.
    void tick().then(() => formEl && focusFirstInvalid(formEl));
    return null;
  }

  async function saveExpense(): Promise<number | null> {
    const vendorId = validForm();
    if (vendorId === null) return null;
    saving = true;
    error = null;
    try {
      await storePendingPdf(vendorId);
      const savedId = await persist(buildInput(vendorId));
      if (savedId !== null && validation) await recordValidation(savedId, validation);
      if (savedId !== null) await clearInboxSource();
      return savedId;
    } catch (err) {
      error = errorMessage(err);
      toast.error("Speichern fehlgeschlagen", errorMessage(err));
      return null;
    } finally {
      saving = false;
    }
  }

  /** The expense keeps its own copy now; a receipt left behind only shows up again as „zu erfassen“. */
  async function clearInboxSource() {
    if (!inboxSource || storedReceiptSource !== inboxSource) return;
    try {
      await removeInboxFile(inboxSource);
      inboxSource = null;
    } catch (e) {
      toast.warning("Beleg blieb im Eingangsordner", errorMessage(e));
    }
  }

  function resetForNextExpense() {
    Object.assign(form, emptyExpenseForm());
    pdfPath = null;
    pendingPdfSource = null;
    zugferdExtracted = false;
    validation = null;
    importedNote = null;
    vendorDraft = null;
    error = null;
    attempted = false;
  }

  async function saveAndContinue(next: AfterSave) {
    const savedId = await saveExpense();
    if (savedId === null) return;
    if (sourceBooking) {
      await payFromBooking(sourceBooking, savedId);
      return;
    }
    if (next === "again") resetForNextExpense();
    unsaved.markClean();
    if (next === "leave") push("/expenses");
  }

  /** The new expense is paid by the booking it was created from; a failure leaves it open, not lost. */
  async function payFromBooking(booking: BankBookingRow, expenseId: number) {
    unsaved.markClean();
    try {
      await assignBookingToExpense(booking.id, expenseId);
      push(BANK_ROUTE);
    } catch (e) {
      toast.error("Ausgabe gespeichert, aber nicht dem Umsatz zugeordnet", errorMessage(e));
      push(`/expenses/${expenseId}`);
    }
  }

  /** A lookup failure must not block saving, so it counts as "no duplicate". */
  async function findDuplicate(vendorId: number): Promise<ComparableExpense | null> {
    const number = form.vendorNumber.trim() || null;
    const unchanged = existing?.vendorId === vendorId && existing.number === number;
    if (unchanged) return null;
    try {
      return findDuplicateExpense(await listExpenses({ vendorId }, { categories: false }), {
        id,
        vendorId,
        number,
        issueDate: fromIsoDate(form.issueDateIso),
        total: totals.total,
      });
    } catch {
      return null;
    }
  }

  async function requestSave(next: AfterSave) {
    if (!editable || saving) return;
    const vendorId = validForm();
    if (vendorId === null) return;
    const duplicate = await findDuplicate(vendorId);
    if (duplicate) {
      duplicateOf = duplicate;
      afterDuplicateConfirm = next;
      confirmDuplicateOpen = true;
      return;
    }
    await saveAndContinue(next);
  }

  function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (readingReceipt) return;
    return requestSave(submitMode);
  }

  async function updateStatusAndLeave(
    action: (expenseId: number) => Promise<void>,
    successMessage: string,
    failureTitle: string,
  ) {
    if (id === null) return;
    try {
      await action(id);
      toast.success(successMessage);
      unsaved.markClean();
      push("/expenses");
    } catch (e) {
      toast.error(failureTitle, errorMessage(e));
    }
  }

  async function loadPayments(expenseId: number) {
    [payments, discount] = await Promise.all([listExpensePayments(expenseId), getExpenseDiscount(expenseId)]);
  }

  /** A payment closes the expense for editing, so pending edits are saved before it. */
  async function savePendingEdits(): Promise<boolean> {
    if (!editable) return true;
    if ((await saveExpense()) === null) return false;
    // Saving recomputes the total from the items, so the open amount is read again.
    await reloadExpense();
    return true;
  }

  async function reloadExpense() {
    if (id === null) return;
    try {
      const stored = await getExpense(id);
      if (stored) applyStoredExpense(stored);
      await loadPayments(id);
      unsaved.markClean();
    } catch (e) {
      toast.error("Ausgabe konnte nicht neu geladen werden", errorMessage(e));
    }
  }
  const onCancel = () => updateStatusAndLeave(cancelExpense, "Storniert", "Fehler");
  const onDelete = () => updateStatusAndLeave(deleteExpense, "Gelöscht", "Löschen fehlgeschlagen");

  const unsaved = guardUnsavedChanges(
    () => [form, pdfPath],
    () => !loading,
  );
</script>

<div class="max-w-4xl">
  <PageHeader
    title={mode === "new" ? "Ausgabe erfassen" : existing ? `Ausgabe ${existing.internalNumber}` : "Ausgabe"}
    subtitle={mode === "new"
      ? sourceBooking
        ? `Aus dem Kontoumsatz vom ${formatDate(sourceBooking.bookedOn)} über ${centsToEur(Math.abs(sourceBooking.openCent))}. Beim Speichern wird die Ausgabe mit ihm bezahlt.`
        : "Lade den Beleg hoch oder trage die Angaben von Hand ein."
      : selectedVendor?.name}
    back={bookingId !== null ? { href: BANK_ROUTE, label: "Bank-Abgleich" } : { href: "/expenses", label: "Ausgaben" }}
  >
    {#snippet actions()}
      {#if id !== null}
        <DropdownMenu>
          {#snippet trigger()}
            <MoreActionsTrigger />
          {/snippet}
          <DropdownItem onSelect={() => push(`/recurring-expenses/new?fromExpense=${id}`)}>
            <Repeat />
            Als wiederkehrende Ausgabe anlegen
          </DropdownItem>
          {#if canCancel}
            <DropdownItem destructive onSelect={() => (confirmCancelOpen = true)}>
              <X />
              Stornieren
            </DropdownItem>
          {/if}
          {#if canDelete}
            <DropdownItem destructive onSelect={() => (confirmDeleteOpen = true)}>
              <Trash2 />
              Löschen
            </DropdownItem>
          {/if}
        </DropdownMenu>
      {/if}
    {/snippet}
  </PageHeader>
</div>

{#if loading}
  <p class="text-sm text-muted-foreground">Lade…</p>
{:else if loadFailed}
  <p class="text-sm text-destructive" role="alert">{error ?? "Ausgabe nicht gefunden."}</p>
{:else}
  <form bind:this={formEl} onsubmit={onSubmit} novalidate class="max-w-4xl">
    <FormSection title="Beleg">
      {#if canAttachPdf}
        {#if mode === "new"}
          <ReceiptDropZone importing={importing || queuedPdf !== null} onFiles={onReceiptFiles} />
        {:else}
          <ReceiptDropZone
            {importing}
            onFiles={onReplacementFiles}
            multiple={false}
            title="Beleg hierher ziehen."
            hint={pdfZoneHint}
            busyLabel="Beleg wird vorbereitet…"
          />
        {/if}
        {#if importedNote}
          <p class="mt-2 text-[13px] text-muted-foreground">{importedNote}</p>
        {/if}
        {#if validation && mode === "new"}
          <div class="mt-2 flex items-center gap-2">
            <ValidationBadge status={validation.status} findingsCount={validation.findingsCount} />
            {#if validation.status === "invalid"}
              <span class="text-[13px] text-destructive">Die E-Rechnung des Lieferanten entspricht nicht der Norm EN 16931.</span>
            {/if}
          </div>
        {/if}
      {:else if pdfPath}
        <p class="text-sm text-muted-foreground">Beleg: {pdfPath}</p>
      {:else}
        <p class="text-sm text-muted-foreground">Für diese Ausgabe ist kein Beleg hinterlegt.</p>
      {/if}
    </FormSection>

    <FormSection title="Lieferant und Beleg">
      <div class="grid max-w-2xl grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-3">
        <Field
          label="Lieferant"
          required
          error={fieldErrors.vendor}
          hint={editable && vendorsLoaded && vendors.length === 0 ? "Du hast noch keinen Lieferanten angelegt." : undefined}
          class="sm:col-span-3"
        >
          <div class="flex items-center gap-2">
            <Select
              bind:value={form.vendorId}
              items={vendorItems}
              placeholder="Lieferant wählen…"
              disabled={!editable}
              class="flex-1"
            />
            {#if editable}
              <Button type="button" variant="outline" onclick={() => (vendorDialogOpen = true)}>
                <Plus />
                Lieferant anlegen
              </Button>
            {/if}
          </div>
        </Field>
        <Field label="Beleg-Nr. des Lieferanten">
          <Input bind:value={form.vendorNumber} placeholder="z. B. 2026-04-123" disabled={!editable} />
        </Field>
        <Field label="Rechnungsdatum" required error={fieldErrors.issueDate}>
          <DatePicker bind:value={form.issueDateIso} disabled={!editable} />
        </Field>
        <Field label="Fällig am">
          <DatePicker bind:value={form.dueDateIso} disabled={!editable} />
        </Field>
      </div>
    </FormSection>

    <FormSection title="Positionen">
      {#snippet actions()}
        <Button type="button" variant="outline" onclick={() => (catalogPickerOpen = true)} disabled={!editable}>
          <Package />
          Aus Katalog
        </Button>
        <Button type="button" variant="outline" onclick={addItem} disabled={!editable}>
          <Plus />
          Position
        </Button>
      {/snippet}
      <Field label="Umsatzsteuer" hint={EXPENSE_VAT_TREATMENT_HINTS[vatTreatment]} class="mb-4 max-w-2xl">
        <Select
          items={EXPENSE_VAT_TREATMENT_ITEMS}
          bind:value={() => vatTreatment, (treatment) => applyVatTreatment(form, treatment)}
          disabled={!editable}
        />
      </Field>
      <ExpenseItemsTable
        bind:items={form.items}
        {editable}
        {reverseCharge}
        {totals}
        {curatedCategories}
        {categorySuggestions}
        error={fieldErrors.items}
        descriptionRows={fieldErrors.descriptionRows}
        quantityRows={fieldErrors.quantityRows}
      />
    </FormSection>

    {#if existing && id !== null}
      <ExpenseAssets
        expenseId={id}
        hasAssetItems={form.items.some(
          (item) => curatedCategories.find((c) => c.id === item.categoryId)?.euerKz === FIXED_ASSET_KZ,
        )}
      />
    {/if}

    {#if existing}
      <FormSection title="Zahlung">
        <ExpensePayments expense={existing} {payments} {discount} {offerDiscount} beforeAdd={savePendingEdits} onChanged={reloadExpense} />
        {#if existing.zugferdExtracted}
          <p class="mt-2 text-[13px] text-muted-foreground">Aus einer E-Rechnung gelesen.</p>
        {/if}
      </FormSection>
    {/if}

    <FormSection title="Notizen">
      <Field label="Interne Notiz" hint="Nur für dich, taucht auf keinem Beleg auf." class="max-w-2xl">
        <Textarea rows={3} bind:value={form.notes} disabled={!editable} />
      </Field>
    </FormSection>

    <SaveBar>
      {#if editable}
        <Button type="submit" disabled={saving || readingReceipt} onclick={() => (submitMode = "leave")}>
          {saving ? "Speichere…" : "Speichern"}
        </Button>
        {#if mode === "new" && !sourceBooking}
          <Button
            type="submit"
            variant="outline"
            disabled={saving || readingReceipt}
            onclick={() => (submitMode = "again")}
          >
            Speichern und weitere erfassen
          </Button>
        {/if}
      {/if}
      <Button type="button" variant="outline" onclick={() => push(bookingId !== null ? BANK_ROUTE : "/expenses")}>
        {editable ? "Abbrechen" : "Zurück"}
      </Button>
      {#if error}
        <span class="min-w-0 truncate text-sm text-destructive" role="alert" title={error}>{error}</span>
      {/if}
      <span class="ml-auto whitespace-nowrap tabular-nums text-muted-foreground">
        Gesamtbetrag
        <b class="ml-2 font-display text-lg font-extrabold text-foreground">{centsToEur(totals.total)}</b>
      </span>
    </SaveBar>
  </form>
{/if}

<ConfirmDialog
  bind:open={confirmDeleteOpen}
  title="Ausgabe löschen?"
  description="Der Datensatz wird unwiderruflich entfernt."
  confirmLabel="Löschen"
  destructive
  onConfirm={onDelete}
/>

<ConfirmDialog
  bind:open={confirmCancelOpen}
  title="Ausgabe stornieren?"
  description="Storno bleibt im System für die DATEV-Auswertung erhalten."
  confirmLabel="Stornieren"
  destructive
  onConfirm={onCancel}
/>

<CatalogPicker bind:open={catalogPickerOpen} onPick={addFromCatalog} />

<VendorQuickCreateDialog bind:open={vendorDialogOpen} prefill={vendorDraft} onCreated={selectCreatedVendor} />

<ConfirmDialog
  bind:open={confirmDuplicateOpen}
  title="Mögliche Dublette"
  description={duplicateDescription}
  confirmLabel="Trotzdem speichern"
  onConfirm={() => saveAndContinue(afterDuplicateConfirm)}
/>
