<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { tick } from "svelte";
  import { push, router } from "svelte-spa-router";
  import { createAsset, deleteAsset, getAsset, updateAsset, type AssetRecord } from "$lib/db/assets";
  import { getExpense } from "$lib/db/expenses";
  import { listCategories as listCuratedCategories } from "$lib/db/expense-categories";
  import { isKleinunternehmerAt, listKleinunternehmerPeriods } from "$lib/db/kleinunternehmer";
  import { FIXED_ASSET_KZ } from "$lib/reports/euer-form";
  import {
    ASSET_GROUP_LABELS,
    ASSET_GROUPS,
    ASSET_METHOD_LABELS,
    assetErrors,
    assetReference,
    degressiveRateBp,
    DISPOSAL_KIND_LABELS,
    localDateOf,
    methodsFor,
    specialDepreciationMaxPercent,
    usesUsefulLife,
    VEHICLE_DRIVE_LABELS,
    type AssetGroup,
    type AssetMethod,
    type DisposalKind,
    type VehicleDrive,
  } from "$lib/assets/rules";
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
  import { centsToEur } from "$lib/utils/money";
  import { nowUnix, toIsoDate } from "$lib/utils/date";
  import { intQueryParam } from "./invoice/route-query";
  import { createEntityForm } from "./parts/entity/entity-form.svelte";
  import {
    defaultDisposalVatRate,
    emptyAssetForm,
    formFromAsset,
    formFromPurchase,
    inputFromForm,
    scheduleRows,
    showsSpecialDepreciation,
    type AssetFormState,
    type AssetPurchase,
  } from "./parts/asset/asset-form";

  type Props = {
    mode: "new" | "edit";
    params?: { id?: string };
  };
  let { mode, params }: Props = $props();

  const LIST_ROUTE = "/assets";
  const todayIso = toIsoDate(nowUnix());

  let form = $state<AssetFormState>(emptyAssetForm(todayIso));
  let existing = $state<AssetRecord | null>(null);

  const entity = createEntityForm({
    mode: () => mode,
    fetchById: getAsset,
    notFoundMessage: "Anlagegut nicht gefunden.",
    onLoaded: (asset) => {
      existing = asset;
      form = formFromAsset(asset, todayIso);
    },
    create: () => createAsset(inputFromForm(form)),
    update: (id) => updateAsset(id, inputFromForm(form)),
    createdMessage: "Anlagegut erfasst",
    listRoute: LIST_ROUTE,
    unsavedState: () => form,
  });

  $effect(() => {
    if (mode === "edit") entity.loadTarget(params?.id);
  });

  // Coming from a supplier invoice: its positions in the asset category can fill the form.
  type Purchases = { expenseId: number; number: string; items: AssetPurchase[]; issueDate: number; isReverseCharge: boolean; isKleinunternehmer: boolean };
  let purchases = $state<Purchases | null>(null);
  let purchaseIndex = $state("0");

  async function loadPurchases(expenseId: number) {
    const [found, categories, periods] = await Promise.all([
      getExpense(expenseId),
      listCuratedCategories({ includeArchived: true }),
      listKleinunternehmerPeriods(),
    ]);
    if (!found) throw new Error("Die Ausgabe gibt es nicht mehr.");
    const assetCategories = new Set(categories.filter((c) => c.euerKz === FIXED_ASSET_KZ).map((c) => c.id));
    const items = found.items.filter((item) => item.categoryId !== null && assetCategories.has(item.categoryId));
    purchases = {
      expenseId,
      number: found.expense.internalNumber,
      items: (items.length ? items : found.items).map((item) => ({ description: item.description, lineTotal: item.lineTotal, vatRate: item.vatRate })),
      issueDate: found.expense.issueDate,
      isReverseCharge: found.expense.isReverseCharge,
      isKleinunternehmer: isKleinunternehmerAt(periods, found.expense.issueDate),
    };
    applyPurchase(0);
  }

  function applyPurchase(index: number) {
    if (!purchases) return;
    purchaseIndex = String(index);
    form = formFromPurchase(form, purchases.items[index], { id: purchases.expenseId, ...purchases });
  }

  $effect(() => {
    if (mode !== "new") return;
    const expenseId = intQueryParam(router.querystring, "expense");
    if (expenseId === null) return;
    loadPurchases(expenseId).catch((e) => toast.error("Ausgabe konnte nicht geladen werden", errorMessage(e)));
  });

  $effect(() => {
    const allowed = methodsFor(form.group);
    if (!allowed.includes(form.method)) form.method = allowed[0];
  });

  const groupItems = ASSET_GROUPS.map((group) => ({ value: group, label: ASSET_GROUP_LABELS[group] }));
  const methodItems = $derived(methodsFor(form.group).map((method) => ({ value: method, label: ASSET_METHOD_LABELS[method] })));
  const driveItems = (Object.keys(VEHICLE_DRIVE_LABELS) as VehicleDrive[]).map((drive) => ({ value: drive, label: VEHICLE_DRIVE_LABELS[drive] }));
  const disposalKindItems = (Object.keys(DISPOSAL_KIND_LABELS) as DisposalKind[]).map((kind) => ({ value: kind, label: DISPOSAL_KIND_LABELS[kind] }));
  const vatItems = [
    { value: "19", label: "19 %" },
    { value: "0", label: "ohne" },
  ];

  const input = $derived(inputFromForm(form));
  let formEl = $state<HTMLFormElement | null>(null);
  let attempted = $state(false);
  const allErrors = $derived(assetErrors(input));
  const errors = $derived(attempted ? allErrors : {});
  const complete = $derived(Object.keys(allErrors).length === 0);
  const schedule = $derived(complete ? scheduleRows(input, new Date().getFullYear()) : []);
  const firstYear = $derived(input.acquiredOn > 0 ? localDateOf(input.acquiredOn).year : new Date().getFullYear());

  function degressiveHint(): string {
    const years = input.usefulLifeYears;
    const rate = input.acquiredOn > 0 && years ? degressiveRateBp(input.acquiredOn, years) : null;
    if (rate === null) return "Nur bei Anschaffung 2020 bis 2022, vom 1.4. bis 31.12.2024 oder vom 1.7.2025 bis 31.12.2027.";
    return `Höchstsatz für dieses Datum und diese Nutzungsdauer: ${String(rate / 100).replace(".", ",")} % vom Restbuchwert. Zettel wechselt zur linearen AfA, sobald sie höher ist (§ 7 Abs. 3 EStG).`;
  }

  const METHOD_HINTS: Record<AssetMethod, () => string> = {
    none: () => "Grund und Boden nutzt sich nicht ab. Die Kosten wirken erst beim Verkauf oder der Entnahme (Restbuchwert, Kz 135).",
    building: () =>
      "Fester Satz nach § 7 Abs. 4 EStG: 3 % für Betriebsgebäude (Bauantrag nach dem 31.3.1985) und Neubauten ab 2023, sonst 2 % (fertiggestellt 1925 bis 2022) oder 2,5 % (vor 1925). Ist die tatsächliche Nutzungsdauer kürzer, darf der Satz höher sein.",
    linear: () =>
      "Gleichmäßig über die Nutzungsdauer, im ersten Jahr ab dem Anschaffungsmonat. Nutzungsdauer laut amtlicher AfA-Tabelle, z. B. Pkw 6, Büromöbel 13, Smartphone 5 Jahre.",
    degressive: degressiveHint,
    electric: () => "75 % im Anschaffungsjahr ohne Monatskürzung, danach 10, 5, 5, 3 und 2 %. Nicht zusammen mit Sonderabschreibungen.",
    immediate: () =>
      "Computerhardware samt Peripherie und Software: Nutzungsdauer ein Jahr, im Anschaffungsjahr voll abziehbar (BMF-Schreiben vom 22.02.2022). Steht trotzdem in der Anlage AVEÜR.",
    gwg: () =>
      "Bis 800 € ohne Umsatzsteuer: im Anschaffungsjahr voll als Betriebsausgabe (Kz 132), nicht in der Anlage AVEÜR. Steht der Kauf schon als Ausgabe der Kategorie „Hardware (Sofortabschreibung GWG)“, zählt er dort; dann hier nicht noch einmal erfassen.",
    pool: () =>
      "Über 250 € bis 1.000 € ohne Umsatzsteuer: je ein Fünftel im Anschaffungsjahr und den vier Jahren danach. Die Wahl gilt für alle solchen Anschaffungen eines Jahres; ein Abgang ändert den Sammelposten nicht.",
  };

  const GROUP_HINTS: Partial<Record<AssetGroup, string>> = {
    office_land: "Der Anteil des Arbeitszimmers am Grundstück, wenn das Arbeitszimmer zum Betriebsvermögen gehört.",
    office_building: "Die AfA des Gebäudeteils zählt zu den Kosten des Arbeitszimmers (Zeile 65 bzw. 66), nicht zusammen mit einer Pauschale.",
    vehicle: "Mit Antrieb für die Anlage AVEÜR. Steht hier genau ein Auto, rechnet Zettel die Kostendeckelung der 1-%-Regel.",
  };

  /** Without an invoice behind it, a purchase may also sit in an expense category and count twice. */
  const PURCHASE_HINT =
    "Hast du den Kauf als Ausgabe erfasst, gib ihr die Kategorie „Anlagegut“ und lege das Anlagegut von dort an; sonst zählt er doppelt, als Ausgabe und über die AfA.";

  const sectionHint = $derived(
    purchases
      ? `Aus der Ausgabe ${purchases.number}. Jedes Wirtschaftsgut bekommt einen eigenen Eintrag.`
      : [GROUP_HINTS[form.group], form.expenseId === null && !form.contributed ? PURCHASE_HINT : null].filter(Boolean).join(" "),
  );

  function setDisposalDefaults() {
    form.disposalVatRate = defaultDisposalVatRate(form);
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    attempted = true;
    if (!complete) {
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
      await deleteAsset(existing.id);
      toast.success("Anlagegut gelöscht");
      push(LIST_ROUTE);
    } catch (e) {
      toast.error("Löschen fehlgeschlagen", errorMessage(e));
    }
  }
</script>

<PageHeader
  title={existing ? `Anlagegut ${assetReference(existing.id)}` : "Neues Anlagegut"}
  back={{ href: LIST_ROUTE, label: "Anlagen" }}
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
      <FormSection
        title="Anlagegut"
        description={sectionHint || undefined}
      >
        <FieldGrid>
          {#if purchases && purchases.items.length > 1}
            <Field label="Position der Ausgabe" wide>
              <Select
                bind:value={() => purchaseIndex, (v) => applyPurchase(Number(v))}
                items={purchases.items.map((item, i) => ({ value: String(i), label: `${item.description} · ${centsToEur(item.lineTotal)}` }))}
              />
            </Field>
          {/if}
          <Field label="Bezeichnung" required wide error={errors.name}>
            <Input bind:value={form.name} placeholder="z. B. Notebook, Firmenwagen B-XY 123" />
          </Field>
          <Field label="Art" required wide error={errors.group}>
            <Select bind:value={() => form.group, (v) => (form.group = v as AssetGroup)} items={groupItems} />
          </Field>
          <Field
            label={form.contributed ? "Eingelegt am" : "Angeschafft am"}
            required
            error={errors.acquiredOn}
            hint="Tag der Lieferung oder Fertigstellung; der Monat zählt für die AfA."
          >
            <DatePicker bind:value={form.acquiredIso} />
          </Field>
          <Field
            label={form.contributed ? "Einlagewert (€)" : "Anschaffungskosten (€)"}
            required
            error={errors.costCent}
            hint="Ohne abziehbare Vorsteuer, mit Nebenkosten. Als Kleinunternehmer brutto."
          >
            <Input bind:value={form.costText} inputmode="decimal" placeholder="0,00" />
          </Field>
          <Field
            label="Darin nicht abziehbare Umsatzsteuer (€)"
            error={errors.includedVatCent}
            hint="Nur als Kleinunternehmer; die Grenzen für GWG und Sammelposten gelten ohne sie."
          >
            <Input bind:value={form.includedVatText} inputmode="decimal" placeholder="0,00" />
          </Field>
          {#if form.group === "vehicle"}
            <Field label="Antrieb">
              <Select bind:value={() => form.drive, (v) => (form.drive = v as VehicleDrive)} items={driveItems} />
            </Field>
          {/if}
          <CheckField
            bind:checked={form.contributed}
            wide
            label="Aus dem Privatvermögen eingelegt"
            hint="Statt gekauft: zählt mit dem Einlagewert als Einlage (Kz 123). Degressive AfA und Sonderabschreibungen gibt es dann nicht."
          />
        </FieldGrid>
      </FormSection>

      <FormSection title="Abschreibung" description={METHOD_HINTS[input.method]()}>
        <FieldGrid>
          <Field label="Methode" required wide error={errors.method}>
            <Select bind:value={() => form.method, (v) => (form.method = v as AssetMethod)} items={methodItems} />
          </Field>
          {#if usesUsefulLife(input.method)}
            <Field label="Nutzungsdauer (Jahre)" required error={errors.usefulLifeYears}>
              <Input bind:value={form.usefulLifeYears} inputmode="numeric" placeholder="0" />
            </Field>
          {/if}
          {#if input.method === "building"}
            <Field label="AfA-Satz (%)" required error={errors.buildingRateBp}>
              <Input bind:value={form.buildingRateText} inputmode="decimal" placeholder="3" />
            </Field>
          {/if}
        </FieldGrid>
        {#if showsSpecialDepreciation(form)}
          <div class="mt-5">
            <p class="mb-2 text-sm font-semibold">Sonderabschreibung nach § 7g EStG</p>
            <p class="mb-3 text-[12.5px] text-muted-foreground">
              Bis zu {specialDepreciationMaxPercent(input.acquiredOn || nowUnix())} % der Kosten, frei verteilt auf das
              Anschaffungsjahr und die vier Jahre danach. Nur wenn der Gewinn im Vorjahr höchstens 200.000 € betrug und das
              Gut in diesem und dem nächsten Jahr zu mindestens 90 % betrieblich genutzt wird.
            </p>
            <FieldGrid>
              {#each form.specialTexts as _, i (i)}
                <Field label={String(firstYear + i)} error={i === 0 ? errors.specialDepreciation : undefined}>
                  <Input bind:value={form.specialTexts[i]} inputmode="decimal" placeholder="0,00" />
                </Field>
              {/each}
            </FieldGrid>
          </div>
        {/if}
      </FormSection>

      <FormSection title="Abgang">
        <FieldGrid>
          <CheckField
            bind:checked={form.disposed}
            onCheckedChange={(checked) => checked && setDisposalDefaults()}
            wide
            label="Ausgeschieden"
            hint="Verkauft, ins Privatvermögen entnommen oder verschrottet. Die AfA läuft bis zum Monat des Abgangs, der Restbuchwert ist Betriebsausgabe."
          />
          {#if form.disposed}
            <Field label="Am" required error={errors.disposedOn}>
              <DatePicker bind:value={form.disposedIso} />
            </Field>
            <Field label="Art" required error={errors.disposalKind}>
              <Select
                bind:value={() => form.disposalKind,
                (v) => {
                  form.disposalKind = v as DisposalKind;
                  setDisposalDefaults();
                }}
                items={disposalKindItems}
              />
            </Field>
            {#if form.disposalKind !== "scrapped"}
              <Field
                label={form.disposalKind === "sale" ? "Verkaufspreis ohne USt (€)" : "Teilwert (€)"}
                required
                error={errors.disposalProceedsCent}
                hint={form.disposalKind === "sale" ? "Betriebseinnahme in Kz 102." : "Der Wert am Tag der Entnahme; Betriebseinnahme in Kz 102 und Entnahme in Kz 122."}
              >
                <Input bind:value={form.proceedsText} inputmode="decimal" placeholder="0,00" />
              </Field>
              <Field
                label="Umsatzsteuer"
                error={errors.disposalVatRate}
                hint={form.disposalKind === "sale"
                  ? "Ein Verkauf beweglicher Güter kostet 19 %, auch wenn du beim Kauf keine Vorsteuer abgezogen hast; Grundstücke und Gebäude ohne (§ 4 Nr. 9a UStG). Als Kleinunternehmer rechnet Zettel ohne."
                  : "19 % nur, wenn du beim Kauf Vorsteuer abgezogen hast (§ 3 Abs. 1b UStG), sonst ohne. Als Kleinunternehmer rechnet Zettel ohne."}
              >
                <Segmented bind:value={form.disposalVatRate} items={vatItems} ariaLabel="Umsatzsteuer auf den Abgang" />
              </Field>
            {/if}
          {/if}
        </FieldGrid>
      </FormSection>

      <FormSection title="AfA-Verlauf">
        {#if schedule.length}
          <table class="data-list">
            <thead>
              <tr>
                <th class="whitespace-nowrap">Jahr</th>
                <th class="text-right whitespace-nowrap">AfA</th>
                <th class="text-right whitespace-nowrap">Sonderabschreibung</th>
                <th class="text-right whitespace-nowrap">Restbuchwert beim Abgang</th>
                <th class="text-right whitespace-nowrap">Buchwert am Jahresende</th>
              </tr>
            </thead>
            <tbody>
              {#each schedule as row (row.year)}
                <tr>
                  <td class="tabular-nums">{row.year}</td>
                  <td class="text-right tabular-nums">{centsToEur(row.afaCent)}</td>
                  <td class="text-right tabular-nums text-muted-foreground">{row.specialCent ? centsToEur(row.specialCent) : "–"}</td>
                  <td class="text-right tabular-nums text-muted-foreground">{row.disposalCent ? centsToEur(row.disposalCent) : "–"}</td>
                  <td class="text-right font-semibold tabular-nums">{centsToEur(row.endBookCent)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else}
          <p class="text-[13px] text-muted-foreground">Zettel rechnet den Verlauf aus, sobald alle Angaben da sind.</p>
        {/if}
      </FormSection>

      <FormSection title="Notiz">
        <FieldGrid>
          <Field label="Interne Notiz" wide hint="Nur für dich, etwa Seriennummer, Kennzeichen oder wo der Kaufvertrag liegt.">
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
  title="Anlagegut löschen?"
  description="Das Anlagegut verschwindet aus Verzeichnis, Auswertungen und DATEV-Export. Wurde es verkauft oder entnommen, erfasse besser den Abgang. Das Änderungsprotokoll behält es."
  confirmLabel="Löschen"
  destructive
  onConfirm={confirmDelete}
/>
