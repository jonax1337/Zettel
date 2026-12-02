<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { guardUnsavedChanges } from "$lib/utils/unsaved-guard.svelte";
  import { tick, untrack } from "svelte";
  import { push, router } from "svelte-spa-router";
  import { listVendors, type VendorInput } from "$lib/db/queries";
  import { computeTotals, listCategories } from "$lib/db/expenses";
  import { listCategories as listCuratedCategories } from "$lib/db/expense-categories";
  import {
    createRecurringExpense,
    getRecurringExpense,
    recurringExpenseInputFromExpense,
    updateRecurringExpense,
    type RecurringExpenseFormInput,
  } from "$lib/db/recurring-expenses";
  import type { ExpenseCategory, Vendor } from "$lib/db/schema";
  import { importExpensePdf } from "$lib/sidecar/extract";
  import {
    Button,
    CheckField,
    DatePicker,
    Field,
    FieldGrid,
    FormSection,
    Input,
    PageHeader,
    SaveBar,
    Select,
    Textarea,
    focusFirstInvalid,
    toast,
  } from "$lib/ui";
  import { Plus } from "$lib/brand-icons";
  import { centsToEur } from "$lib/utils/money";
  import { vatRateForNewItem } from "$lib/utils/vat";
  import { intQueryParam } from "./invoice/route-query";
  import { fetchEditTarget, parseId } from "./parts/entity/edit-target";
  import { RECURRING_INTERVAL_ITEMS } from "./parts/entity/recurring";
  import {
    applyVatTreatment,
    commitPendingPrices,
    emptyItemRow,
    EXPENSE_VAT_TREATMENT_HINTS,
    EXPENSE_VAT_TREATMENT_ITEMS,
    isReverseCharge,
    vatTreatmentOf,
  } from "./parts/expense/expense-form";
  import ExpenseItemsTable from "./parts/expense/ExpenseItemsTable.svelte";
  import ReceiptDropZone from "./parts/expense/ReceiptDropZone.svelte";
  import VendorQuickCreateDialog from "./parts/expense/VendorQuickCreateDialog.svelte";
  import { vendorFileSlug } from "./parts/expense/vendor-match";
  import {
    emptyRecurringExpenseForm,
    formFromInput,
    inputFromForm,
    validateRecurringExpenseForm,
    type RecurringExpenseFormState,
  } from "./parts/recurring-expense/recurring-expense-form";

  type Props = {
    mode: "new" | "edit";
    params?: { id?: string };
  };
  let { mode, params }: Props = $props();

  const LIST_ROUTE = "/recurring-expenses";
  /** Set when the template is created from a saved expense. */
  const fromExpenseId = untrack(() => (mode === "new" ? intQueryParam(router.querystring, "fromExpense") : null));

  let vendors = $state<Vendor[]>([]);
  let categorySuggestions = $state<string[]>([]);
  let curatedCategories = $state<ExpenseCategory[]>([]);
  let vendorsLoaded = $state(false);
  let id = $state<number | null>(null);
  let loaded = $state(false);
  // The form waits for the prefill, so it neither overwrites typing nor counts as an unsaved change.
  let prefilled = $state(fromExpenseId === null);
  const loading = $derived((mode === "edit" && !loaded) || !prefilled);

  let saving = $state(false);
  let error = $state<string | null>(null);
  // Field messages appear only after a failed save, then follow the form live.
  let attempted = $state(false);
  let formEl = $state<HTMLFormElement | null>(null);

  const form = $state<RecurringExpenseFormState>(emptyRecurringExpenseForm());
  let pdfPath = $state<string | null>(null);
  // Copied into the document folder only on save, so abandoning the form leaves no stray file.
  let pendingPdfSource = $state<string | null>(null);
  let pdfNote = $state<string | null>(null);
  let vendorDialogOpen = $state(false);
  let vendorDraft = $state<VendorInput | null>(null);

  const fieldErrors = $derived(attempted ? validateRecurringExpenseForm(form) : {});
  const reverseCharge = $derived(isReverseCharge(form));
  const vatTreatment = $derived(vatTreatmentOf(form));
  const selectedVendor = $derived(vendors.find((v) => String(v.id) === form.vendorId) ?? null);
  const totals = $derived(computeTotals(form.items, { isReverseCharge: reverseCharge }));
  const vendorItems = $derived(
    vendors.map((v) => ({ value: String(v.id), label: `${v.vendorNumber} — ${v.name}` })),
  );
  const loadFailed = $derived(mode === "edit" && loaded && id === null);
  const pdfZoneHint = $derived(
    pdfPath
      ? `Aktuell: ${fileName(pdfPath)}. Eine neue Datei ersetzt sie beim Speichern.`
      : "Die Dauerrechnung oder der Vertrag dient als Beleg jeder erzeugten Ausgabe.",
  );

  function fileName(path: string): string {
    return path.split(/[\\/]/).pop() ?? path;
  }

  /** Generated expenses keep their copy; only the template forgets the file. */
  function removeBeleg() {
    pdfPath = null;
    pendingPdfSource = null;
    pdfNote = null;
  }

  async function selectCreatedVendor(vendorId: number) {
    try {
      vendors = await listVendors();
      form.vendorId = String(vendorId);
    } catch (e) {
      toast.error("Lieferanten konnten nicht geladen werden", errorMessage(e));
    }
  }

  $effect(() => {
    Promise.all([listVendors(), listCategories(), listCuratedCategories({ includeArchived: true })])
      .then(([loadedVendors, suggestions, curated]) => {
        vendors = loadedVendors;
        categorySuggestions = suggestions;
        curatedCategories = curated;
      })
      .catch((e) => (error = errorMessage(e)))
      .finally(() => (vendorsLoaded = true));
  });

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
    fetchEditTarget(params?.id, getRecurringExpense, "Wiederkehrende Ausgabe nicht gefunden.")
      .then((target) => {
        if ("error" in target) {
          error = target.error;
          return;
        }
        id = target.id;
        const { recurring, items } = target.value;
        pdfPath = recurring.pdfPath;
        Object.assign(form, formFromInput({ ...recurring, items }));
      })
      .catch((e) => (error = errorMessage(e)))
      .finally(() => (loaded = true));
  });

  $effect(() => {
    if (fromExpenseId === null) return;
    untrack(() => {
      recurringExpenseInputFromExpense(fromExpenseId)
        .then((input) => {
          if (!input) throw new Error("Die Ausgabe wurde nicht gefunden.");
          pdfPath = input.pdfPath;
          Object.assign(form, formFromInput(input));
        })
        .catch((e) => toast.error("Ausgabe konnte nicht übernommen werden", errorMessage(e)))
        .finally(() => (prefilled = true));
    });
  });

  function addItem() {
    form.items.push(
      emptyItemRow({
        category: selectedVendor?.defaultCategory ?? null,
        vatRate: vatRateForNewItem(reverseCharge),
      }),
    );
  }

  function attachPdf(srcPath: string) {
    pendingPdfSource = srcPath;
    pdfNote = "Die Datei wird beim Speichern abgelegt.";
  }

  async function storePendingPdf(vendorId: number) {
    if (!pendingPdfSource) return;
    const vendor = vendors.find((v) => v.id === vendorId) ?? null;
    pdfPath = await importExpensePdf(pendingPdfSource, vendorFileSlug(vendor));
    // A failed save below must not copy the file a second time on retry.
    pendingPdfSource = null;
  }

  async function persist(input: RecurringExpenseFormInput) {
    if (mode === "new") {
      await createRecurringExpense(input);
      toast.success("Wiederkehrende Ausgabe erstellt");
    } else if (id !== null) {
      await updateRecurringExpense(id, input);
      toast.success("Änderungen gespeichert");
    } else {
      throw new Error("Keine ID");
    }
  }

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    commitPendingPrices(form.items);
    attempted = true;
    const vendorId = parseId(form.vendorId);
    if (vendorId === null || Object.keys(validateRecurringExpenseForm(form)).length > 0) {
      // The sticky bar hides the fields; take the user to the first problem.
      await tick();
      if (formEl) focusFirstInvalid(formEl);
      return;
    }
    saving = true;
    error = null;
    try {
      await storePendingPdf(vendorId);
      await persist(inputFromForm(form, vendorId, pdfPath));
      unsaved.markClean();
      push(LIST_ROUTE);
    } catch (err) {
      error = errorMessage(err);
      toast.error("Speichern fehlgeschlagen", errorMessage(err));
    } finally {
      saving = false;
    }
  }

  const unsaved = guardUnsavedChanges(
    () => [form, pdfPath],
    () => !loading && vendorsLoaded,
  );
</script>

<div class="max-w-4xl">
  <PageHeader
    title={mode === "new" ? "Neue wiederkehrende Ausgabe" : "Wiederkehrende Ausgabe bearbeiten"}
    subtitle={fromExpenseId !== null
      ? "Aus einer Ausgabe vorbefüllt. Die Vorlage beginnt einen Zeitraum nach ihr."
      : "Aus der Vorlage erzeugst du pro Fälligkeit eine Ausgabe."}
    back={{ href: LIST_ROUTE, label: "Wiederkehrende Ausgaben" }}
  />
</div>

{#if loading}
  <p class="text-sm text-muted-foreground">Lade…</p>
{:else if loadFailed}
  <p class="text-sm text-destructive" role="alert">{error ?? "Wiederkehrende Ausgabe nicht gefunden."}</p>
{:else}
  <form bind:this={formEl} onsubmit={onSubmit} novalidate class="max-w-4xl">
    <FormSection title="Vorlage">
      <FieldGrid>
        <Field label="Bezeichnung" required error={fieldErrors.name} class="col-span-2">
          <Input bind:value={form.name} placeholder="z. B. Büromiete" />
        </Field>
        <Field
          label="Lieferant"
          required
          error={fieldErrors.vendor}
          hint={vendorsLoaded && vendors.length === 0 ? "Du hast noch keinen Lieferanten angelegt." : undefined}
          class="col-span-2"
        >
          <div class="flex items-center gap-2">
            <Select bind:value={form.vendorId} items={vendorItems} placeholder="Lieferant wählen…" class="flex-1" />
            <Button type="button" variant="outline" onclick={() => (vendorDialogOpen = true)}>
              <Plus />
              Lieferant anlegen
            </Button>
          </div>
        </Field>
        <Field label="Rhythmus">
          <Select bind:value={form.interval} items={RECURRING_INTERVAL_ITEMS} />
        </Field>
        <Field label="Erste Fälligkeit" required error={fieldErrors.startDate}>
          <DatePicker bind:value={form.startDateIso} />
        </Field>
        <Field
          label="Zahlungsfrist (Tage)"
          error={fieldErrors.paymentTermsDays}
          hint="Fälligkeit der erzeugten Ausgabe ab ihrem Datum. Leer lassen, wenn sie keine hat."
        >
          <Input bind:value={form.paymentTermsDays} inputmode="numeric" placeholder="z. B. 14" />
        </Field>
        <CheckField
          bind:checked={form.active}
          label="Aktiv"
          hint="Eine aktive Vorlage erscheint in der Aufgabenliste, sobald sie fällig ist."
          wide
        />
      </FieldGrid>
    </FormSection>

    <FormSection title="Beleg">
      <ReceiptDropZone
        importing={false}
        multiple={false}
        onFiles={([path]) => attachPdf(path)}
        title="Dauerrechnung oder Vertrag hierher ziehen."
        hint={pdfZoneHint}
      />
      {#if pdfNote}
        <p class="mt-2 text-[13px] text-muted-foreground">{pdfNote}</p>
      {/if}
      {#if pdfPath || pendingPdfSource}
        <Button type="button" variant="ghost" size="sm" class="mt-2" onclick={removeBeleg}>Beleg entfernen</Button>
      {/if}
    </FormSection>

    <FormSection title="Positionen">
      {#snippet actions()}
        <Button type="button" variant="outline" onclick={addItem}>
          <Plus />
          Position
        </Button>
      {/snippet}
      <Field label="Umsatzsteuer" hint={EXPENSE_VAT_TREATMENT_HINTS[vatTreatment]} class="mb-4 max-w-2xl">
        <Select
          items={EXPENSE_VAT_TREATMENT_ITEMS}
          bind:value={() => vatTreatment, (treatment) => applyVatTreatment(form, treatment)}
        />
      </Field>
      <ExpenseItemsTable
        bind:items={form.items}
        editable
        {reverseCharge}
        {totals}
        {curatedCategories}
        {categorySuggestions}
        error={fieldErrors.items}
        descriptionRows={fieldErrors.descriptionRows}
        quantityRows={fieldErrors.quantityRows}
      />
    </FormSection>

    <FormSection title="Notizen">
      <Field label="Interne Notiz" hint="Nur für dich. Sie wird in jede erzeugte Ausgabe übernommen." class="max-w-2xl">
        <Textarea rows={3} bind:value={form.notes} />
      </Field>
    </FormSection>

    <SaveBar>
      <Button type="submit" disabled={saving}>{saving ? "Speichere…" : "Speichern"}</Button>
      <Button type="button" variant="outline" onclick={() => push(LIST_ROUTE)}>Abbrechen</Button>
      {#if error}
        <span class="min-w-0 truncate text-sm text-destructive" role="alert" title={error}>{error}</span>
      {/if}
      <span class="ml-auto whitespace-nowrap tabular-nums text-muted-foreground">
        Betrag je Ausgabe
        <b class="ml-2 font-display text-lg font-extrabold text-foreground">{centsToEur(totals.total)}</b>
      </span>
    </SaveBar>
  </form>
{/if}

<VendorQuickCreateDialog bind:open={vendorDialogOpen} prefill={vendorDraft} onCreated={selectCreatedVendor} />
