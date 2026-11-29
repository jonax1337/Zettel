<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { tick, untrack } from "svelte";
  import {
    categoryInputErrors,
    createCategory,
    updateCategory,
    type ExpenseCategoryErrors,
    type ExpenseCategoryInput,
  } from "$lib/db/expense-categories";
  import type { ExpenseCategory } from "$lib/db/schema";
  import { EUER_KZ } from "$lib/reports/euer-form";
  import { Button, Dialog, Field, FieldGrid, Input, Select, focusFirstInvalid, toast } from "$lib/ui";
  import { euerLineItems } from "./expense-category-view";

  type Props = {
    open: boolean;
    /** The category to edit; null creates a new one. */
    category: ExpenseCategory | null;
    /** All categories, archived ones included, to keep names unique. */
    categories: ExpenseCategory[];
    formYear: number;
    onSaved: () => Promise<void>;
  };
  let { open = $bindable(), category, categories, formYear, onSaved }: Props = $props();

  const kzItems = $derived(euerLineItems(formYear));

  let form = $state<ExpenseCategoryInput>({ name: "", datevAccountSkr03: null, datevAccountSkr04: null, euerKz: null });
  let errors = $state<ExpenseCategoryErrors>({});
  let saving = $state(false);
  let formEl = $state<HTMLFormElement | null>(null);

  $effect(() => {
    if (!open) return;
    untrack(() => {
      form = {
        name: category?.name ?? "",
        datevAccountSkr03: category?.datevAccountSkr03 ?? "",
        datevAccountSkr04: category?.datevAccountSkr04 ?? "",
        euerKz: category?.euerKz ?? EUER_KZ.expenseOther,
      };
      errors = {};
    });
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    errors = categoryInputErrors(form, categories, category?.id ?? null);
    if (Object.keys(errors).length > 0) {
      await tick();
      if (formEl) focusFirstInvalid(formEl);
      return;
    }
    saving = true;
    try {
      if (category) await updateCategory(category.id, form);
      else await createCategory(form);
      toast.success(category ? "Kategorie gespeichert" : "Kategorie angelegt");
      open = false;
      await onSaved();
    } catch (e) {
      toast.error("Speichern fehlgeschlagen", errorMessage(e));
    } finally {
      saving = false;
    }
  }
</script>

<Dialog bind:open title={category ? "Kategorie bearbeiten" : "Neue Kategorie"} dismissible={!saving}>
  <form bind:this={formEl} id="expense-category-form" onsubmit={save} novalidate>
    <FieldGrid>
      <Field label="Name" required wide error={errors.name}>
        <Input bind:value={form.name} placeholder="z. B. Hosting" />
      </Field>
      <Field label="Konto SKR03" error={errors.datevAccountSkr03} hint="Vier Ziffern, leer für das Standardkonto">
        <Input bind:value={form.datevAccountSkr03} inputmode="numeric" placeholder="z. B. 4806" />
      </Field>
      <Field label="Konto SKR04" error={errors.datevAccountSkr04} hint="Vier Ziffern, leer für das Standardkonto">
        <Input bind:value={form.datevAccountSkr04} inputmode="numeric" placeholder="z. B. 6815" />
      </Field>
      <Field
        label="Zeile der Anlage EÜR"
        wide
        error={errors.euerKz}
        hint="Gilt auch für Ausgaben, die schon erfasst sind; ebenso Name und Konten."
      >
        <Select
          items={kzItems}
          bind:value={() => form.euerKz ?? EUER_KZ.expenseOther, (kz) => (form.euerKz = kz)}
          class="*:first:truncate"
        />
      </Field>
    </FieldGrid>
  </form>
  {#snippet footer()}
    <Button variant="outline" onclick={() => (open = false)} disabled={saving}>Abbrechen</Button>
    <Button type="submit" form="expense-category-form" disabled={saving}>Speichern</Button>
  {/snippet}
</Dialog>
