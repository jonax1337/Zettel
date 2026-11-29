<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { listCategories, setCategoryArchived } from "$lib/db/expense-categories";
  import type { ExpenseCategory } from "$lib/db/schema";
  import { formYearFor } from "$lib/reports/euer-form";
  import {
    Badge,
    Button,
    Checkbox,
    DropdownItem,
    DropdownMenu,
    Label,
    MoreActionsTrigger,
    QueryBoundary,
    toast,
  } from "$lib/ui";
  import { Archive, ArchiveRestore, Pencil, Plus } from "$lib/brand-icons";
  import { createQueryState } from "../parts/entity/query-state.svelte";
  import SettingsShell from "./SettingsShell.svelte";
  import ExpenseCategoryDialog from "./ExpenseCategoryDialog.svelte";
  import { euerLineSummary } from "./expense-category-view";

  const formYear = formYearFor(new Date().getFullYear()).year;

  const categories = createQueryState<ExpenseCategory[]>([], () => listCategories({ includeArchived: true }));
  $effect(() => {
    categories.reload();
  });

  let showArchived = $state(false);
  const archivedCount = $derived(categories.data.filter((c) => c.archived).length);
  const shown = $derived(showArchived ? categories.data : categories.data.filter((c) => !c.archived));

  let dialogOpen = $state(false);
  let editing = $state<ExpenseCategory | null>(null);

  function openDialog(category: ExpenseCategory | null) {
    editing = category;
    dialogOpen = true;
  }

  async function toggleArchived(category: ExpenseCategory) {
    try {
      await setCategoryArchived(category.id, !category.archived);
      toast.success(category.archived ? "Kategorie reaktiviert" : "Kategorie archiviert");
      await categories.reload();
    } catch (e) {
      toast.error("Aktion fehlgeschlagen", errorMessage(e));
    }
  }
</script>

<SettingsShell
  page="/settings/categories"
  description="Kategorien bestimmen, in welcher Zeile der Anlage EÜR und auf welchem DATEV-Konto eine Ausgabe landet. Ausgaben ohne Kategorie stehen in „Übrige unbeschränkt abziehbare Betriebsausgaben“. Archivierte Kategorien fehlen in der Auswahl neuer Positionen, Ausgaben mit ihnen zählen weiter."
>
  <div class="mb-4 flex items-center justify-between gap-4">
    {#if archivedCount > 0}
      <div class="flex items-center gap-2">
        <Checkbox id="categories-archived" bind:checked={showArchived} />
        <Label for="categories-archived" class="text-sm">Archivierte anzeigen ({archivedCount})</Label>
      </div>
    {/if}
    <Button class="ml-auto" onclick={() => openDialog(null)}>
      <Plus />
      Neue Kategorie
    </Button>
  </div>

  <QueryBoundary query={categories} isEmpty={shown.length === 0}>
    {#snippet empty()}
      <p class="text-sm text-muted-foreground">Alle Kategorien sind archiviert.</p>
    {/snippet}
    <table class="data-list">
      <thead>
        <tr>
          <th>Kategorie</th>
          <th>SKR03</th>
          <th>SKR04</th>
          <th class="w-full">Anlage EÜR</th>
          <th><span class="sr-only">Aktionen</span></th>
        </tr>
      </thead>
      <tbody>
        {#each shown as category (category.id)}
          {@const line = euerLineSummary(category.euerKz, formYear)}
          <tr class={category.archived ? "opacity-60" : ""}>
            <td class="whitespace-nowrap">
              <button
                type="button"
                class="text-left font-semibold hover:underline focus-visible:underline"
                onclick={() => openDialog(category)}
              >
                {category.name}
              </button>
              {#if category.archived}
                <Badge variant="draft" class="ml-2">archiviert</Badge>
              {/if}
            </td>
            <td class="tabular-nums">{category.datevAccountSkr03 ?? "–"}</td>
            <td class="tabular-nums">{category.datevAccountSkr04 ?? "–"}</td>
            <td class="w-full text-muted-foreground">
              <span class="line-clamp-1" title={line}>{line}</span>
            </td>
            <td class="w-12 text-right">
              <DropdownMenu>
                {#snippet trigger()}
                  <MoreActionsTrigger variant="ghost" label="Aktionen für {category.name}" />
                {/snippet}
                <DropdownItem onSelect={() => openDialog(category)}>
                  <Pencil />
                  Bearbeiten
                </DropdownItem>
                <DropdownItem onSelect={() => toggleArchived(category)}>
                  {#if category.archived}
                    <ArchiveRestore />
                    Reaktivieren
                  {:else}
                    <Archive />
                    Archivieren
                  {/if}
                </DropdownItem>
              </DropdownMenu>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </QueryBoundary>
</SettingsShell>

<ExpenseCategoryDialog
  bind:open={dialogOpen}
  category={editing}
  categories={categories.data}
  {formYear}
  onSaved={categories.reload}
/>
