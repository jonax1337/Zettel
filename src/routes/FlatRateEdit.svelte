<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { tick } from "svelte";
  import { push } from "svelte-spa-router";
  import { listAssets, type AssetRecord } from "$lib/db/assets";
  import { createFlatRate, deleteFlatRate, getFlatRate, updateFlatRate } from "$lib/db/flat-rates";
  import { assetReference } from "$lib/assets/rules";
  import { allowsPrivateUse, hadInputVatDeduction } from "$lib/flat-rates/asset-private-use";
  import { isKleinunternehmerAt, listKleinunternehmerPeriods, type KleinunternehmerPeriod } from "$lib/db/kleinunternehmer";
  import type { FlatRate, FlatRateType } from "$lib/db/schema";
  import { privateUseVatCent } from "$lib/flat-rates/effects";
  import {
    computeFlatRateAmounts,
    FLAT_RATE_TYPE_LABELS,
    FLAT_RATE_TYPES,
    flatRateErrors,
    flatRateReference,
    QUANTITY_UNITS,
    ratesFor,
    usesAsset,
    usesDistance,
    usesListPrice,
    usesWorkDays,
    yearOf,
  } from "$lib/flat-rates/rules";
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
    Stat,
    StatRow,
    Textarea,
    focusFirstInvalid,
    toast,
  } from "$lib/ui";
  import { Trash2 } from "$lib/brand-icons";
  import { centsToEur } from "$lib/utils/money";
  import { nowUnix, toIsoDate } from "$lib/utils/date";
  import { createEntityForm } from "./parts/entity/entity-form.svelte";
  import {
    commuteRateText,
    describeAmount,
    emptyFlatRateForm,
    formFromFlatRate,
    inputFromForm,
    type FlatRateFormState,
  } from "./parts/flat-rate/flat-rate-form";

  type Props = {
    mode: "new" | "edit";
    params?: { id?: string };
  };
  let { mode, params }: Props = $props();

  const LIST_ROUTE = "/flat-rates";

  let form = $state<FlatRateFormState>(emptyFlatRateForm(toIsoDate(nowUnix())));
  let existing = $state<FlatRate | null>(null);
  let periods = $state<KleinunternehmerPeriod[]>([]);
  let assets = $state<AssetRecord[]>([]);

  const entity = createEntityForm({
    mode: () => mode,
    fetchById: getFlatRate,
    notFoundMessage: "Pauschale nicht gefunden.",
    onLoaded: (entry) => {
      existing = entry;
      form = formFromFlatRate(entry);
    },
    create: () => createFlatRate(inputFromForm(form)),
    update: (id) => updateFlatRate(id, inputFromForm(form)),
    createdMessage: "Pauschale erfasst",
    listRoute: LIST_ROUTE,
    unsavedState: () => form,
  });

  $effect(() => {
    if (mode === "edit") entity.loadTarget(params?.id);
  });

  $effect(() => {
    listKleinunternehmerPeriods()
      .then((loaded) => (periods = loaded))
      .catch((e) => toast.error("Steuerstatus konnte nicht geladen werden", errorMessage(e)));
  });

  $effect(() => {
    listAssets()
      .then((loaded) => (assets = loaded.filter(allowsPrivateUse)))
      .catch((e) => toast.error("Anlageverzeichnis konnte nicht geladen werden", errorMessage(e)));
  });

  const assetItems = $derived(assets.map((a) => ({ value: String(a.id), label: `${assetReference(a.id)} ${a.name}` })));
  const selectedAsset = $derived(assets.find((a) => String(a.id) === form.assetId) ?? null);

  /** A newly chosen asset brings its default: VAT on the use when its purchase had Vorsteuerabzug. */
  function chooseAsset(value: string) {
    form.assetId = value;
    const asset = assets.find((a) => String(a.id) === value);
    if (asset) form.vatOnPrivateUse = hadInputVatDeduction(asset);
  }

  const typeItems = FLAT_RATE_TYPES.map((type) => ({ value: type, label: FLAT_RATE_TYPE_LABELS[type] }));
  const shareItems = [
    { value: "100", label: "Voller Preis" },
    { value: "50", label: "Hälfte" },
    { value: "25", label: "Viertel" },
  ];

  const input = $derived(inputFromForm(form));
  const year = $derived(yearOf(input.entryDate > 0 ? input.entryDate : nowUnix()));
  const rates = $derived(ratesFor(year));
  const isKleinunternehmer = $derived(input.entryDate > 0 && isKleinunternehmerAt(periods, input.entryDate));

  let formEl = $state<HTMLFormElement | null>(null);
  let attempted = $state(false);
  const errors = $derived(attempted ? flatRateErrors(input, selectedAsset) : {});
  const complete = $derived(Object.keys(flatRateErrors(input, selectedAsset)).length === 0);
  const amounts = $derived(complete ? computeFlatRateAmounts(input, selectedAsset) : null);
  const formula = $derived(complete ? describeAmount(input, selectedAsset) : null);
  const vatOnUse = $derived(
    amounts ? privateUseVatCent({ ...input, amountCent: amounts.amountCent, vatBaseCent: amounts.vatBaseCent, isKleinunternehmer }) : 0,
  );

  const TYPE_HINTS: Record<FlatRateType, () => string> = {
    home_office_day: () =>
      `Für jeden Tag, an dem du überwiegend zu Hause gearbeitet und keine andere Betriebsstätte aufgesucht hast: ${centsToEur(rates.rates.homeOfficeDayCent)}, höchstens ${centsToEur(rates.rates.homeOfficeMaxCent)} im Jahr. Nicht für Tage, für die du ein Arbeitszimmer absetzt.`,
    study_annual: () =>
      `Statt der tatsächlichen Kosten, wenn das Arbeitszimmer der Mittelpunkt deiner Tätigkeit ist: ${centsToEur(rates.rates.studyMonthCent)} je Monat, höchstens ${centsToEur(rates.rates.homeOfficeMaxCent)} im Jahr.`,
    meals_partial: () =>
      `Reisen im Inland: ${centsToEur(rates.rates.mealsPartialCent)} je Tag mit mehr als 8 Stunden Abwesenheit ohne Übernachtung und für An- und Abreisetag. Auslandspauschalen kennt Zettel nicht.`,
    meals_full: () => `Reisen im Inland: ${centsToEur(rates.rates.mealsFullCent)} je Tag mit 24 Stunden Abwesenheit.`,
    private_car_trips: () =>
      `Geschäftliche Fahrten mit einem Auto, das nicht zum Betriebsvermögen gehört: ${centsToEur(rates.rates.privateCarKmCent)} je gefahrenem Kilometer. Wege zur ersten Betriebsstätte gehören in die Entfernungspauschale.`,
    commute: () =>
      `Wege zwischen Wohnung und erster Betriebsstätte auf eigene Kosten (Privatwagen, Rad, Bahn): je Arbeitstag die einfache Entfernung, ${commuteRateText(rates.rates)} Mit dem Firmenwagen den Eintrag „Wege zur Betriebsstätte“ nehmen.`,
    company_car_private_use: () =>
      "Für einen Firmenwagen, den du zu mehr als 50 % betrieblich nutzt: 1 % des Bruttolistenpreises je Monat. Sind die tatsächlichen Kosten samt AfA niedriger, gilt die Kostendeckelung: Zettel rechnet sie in der Anlage EÜR, wenn das Auto im Anlageverzeichnis steht oder geleast ist. Ein Fahrtenbuch rechnet Zettel nicht. Die Umsatzsteuer darauf zählt in der Voranmeldung des Datums: Erfasse bei Regelbesteuerung einen Eintrag je Voranmeldungszeitraum.",
    company_car_commute: () =>
      `0,03 % des Bruttolistenpreises je Monat und Entfernungskilometer kürzen die Kfz-Kosten. Die Entfernungspauschale für die Arbeitstage (${commuteRateText(rates.rates)}) rechnet Zettel gleich dagegen.`,
    asset_private_use: () =>
      "Nutzt du ein Anlagegut wie Notebook, Kamera oder Möbel auch privat, ist der private Anteil eine Nutzungsentnahme. Zettel bewertet sie mit dem privaten Anteil an der AfA des Jahres (Anlage EÜR Kz 108). Erfasse einen Eintrag je Jahr, datiert auf das Jahresende oder den Abgang. Laufende Kosten des Geräts buchst du nur mit dem betrieblichen Anteil.",
  };

  const AMOUNT_LABELS: Record<FlatRateType, string> = {
    home_office_day: "Betriebsausgabe",
    study_annual: "Betriebsausgabe",
    meals_partial: "Betriebsausgabe",
    meals_full: "Betriebsausgabe",
    private_car_trips: "Betriebsausgabe",
    commute: "Betriebsausgabe",
    company_car_private_use: "Betriebseinnahme",
    company_car_commute: "Kürzung",
    asset_private_use: "Entnahme",
  };

  const DESCRIPTION_PLACEHOLDER: Record<FlatRateType, string> = {
    home_office_day: "z. B. März",
    study_annual: "z. B. Arbeitszimmer 2026",
    meals_partial: "z. B. Kundentermin Hamburg",
    meals_full: "z. B. Messe Köln",
    private_car_trips: "z. B. Fahrten laut Fahrtenliste Q1",
    commute: "z. B. Büro Kreuzberg, Januar bis März",
    company_car_private_use: "z. B. B-XY 123, Januar bis Juni",
    company_car_commute: "z. B. B-XY 123, Januar bis Juni",
    asset_private_use: "z. B. privat genutzt laut Schätzung 2026",
  };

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
      await deleteFlatRate(existing.id);
      toast.success("Pauschale gelöscht");
      push(LIST_ROUTE);
    } catch (e) {
      toast.error("Löschen fehlgeschlagen", errorMessage(e));
    }
  }
</script>

<PageHeader
  title={existing ? `Pauschale ${flatRateReference(existing.id)}` : "Neue Pauschale"}
  back={{ href: LIST_ROUTE, label: "Pauschalen" }}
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
      <FormSection title="Pauschale" description={TYPE_HINTS[form.type]()}>
        <FieldGrid>
          <Field label="Art" required wide error={errors.type}>
            <Select bind:value={() => form.type, (v) => (form.type = v as FlatRateType)} items={typeItems} />
          </Field>
          <Field
            label="Datum"
            required
            error={errors.entryDate}
            hint="Der Tag oder das Ende des Zeitraums. Das Jahr bestimmt die Sätze und die Anlage EÜR."
          >
            <DatePicker bind:value={form.entryIso} />
          </Field>
          {#if usesAsset(form.type)}
            <Field
              label="Anlagegut"
              required
              wide
              error={errors.assetId}
              hint="Büroausstattung und sonstige bewegliche Anlagegüter aus dem Anlageverzeichnis."
            >
              <Select bind:value={() => form.assetId, chooseAsset} items={assetItems} placeholder="Anlagegut wählen" />
            </Field>
          {/if}
          <Field label={QUANTITY_UNITS[form.type].label} required error={errors.quantity}>
            <Input bind:value={form.quantity} inputmode="numeric" placeholder="0" />
          </Field>
          {#if usesDistance(form.type)}
            <Field
              label="Entfernung (km)"
              required
              error={errors.distanceKm}
              hint="Einfache Strecke zwischen Wohnung und erster Betriebsstätte, volle Kilometer."
            >
              <Input bind:value={form.distanceKm} inputmode="numeric" placeholder="0" />
            </Field>
          {/if}
          {#if usesWorkDays(form.type)}
            <Field label="Arbeitstage an der Betriebsstätte" required error={errors.workDays}>
              <Input bind:value={form.workDays} inputmode="numeric" placeholder="0" />
            </Field>
          {/if}
          {#if usesListPrice(form.type)}
            <Field
              label="Bruttolistenpreis (€)"
              required
              error={errors.listPriceCent}
              hint="Inländischer Listenpreis bei Erstzulassung samt Sonderausstattung und Umsatzsteuer; Zettel rundet auf volle 100 € ab."
            >
              <Input bind:value={form.listPriceText} inputmode="decimal" placeholder="0,00" />
            </Field>
            <Field
              label="Anteil am Listenpreis"
              error={errors.listPricePercent}
              hint="Hälfte oder Viertel für bestimmte Hybrid- und Elektroautos (§ 6 Abs. 1 Nr. 4 Satz 2 EStG); ob dein Auto darunter fällt, hängt von Anschaffung, Antrieb und Preis ab."
            >
              <Segmented bind:value={form.listPricePercent} items={shareItems} ariaLabel="Anteil am Listenpreis" />
            </Field>
          {/if}
          {#if usesAsset(form.type) && !isKleinunternehmer}
            <CheckField
              bind:checked={form.vatOnPrivateUse}
              wide
              label="Umsatzsteuer auf die private Nutzung"
              hint="Nur wenn du beim Kauf die Vorsteuer abgezogen hast (§ 3 Abs. 9a Nr. 1 UStG); nicht für eine Einlage oder einen Kauf ohne Umsatzsteuer."
            />
          {/if}
          <Field label="Beschreibung" wide>
            <Input bind:value={form.description} placeholder={DESCRIPTION_PLACEHOLDER[form.type]} />
          </Field>
        </FieldGrid>
      </FormSection>

      <FormSection title="Betrag">
        {#if amounts}
          <StatRow>
            <Stat label={AMOUNT_LABELS[form.type]} value={centsToEur(amounts.amountCent)} />
            {#if form.type === "company_car_private_use" || form.type === "asset_private_use"}
              <Stat label="Umsatzsteuer darauf" value={vatOnUse === 0 ? "keine" : centsToEur(vatOnUse)} />
            {/if}
            {#if amounts.allowanceCent !== null}
              <Stat label="Entfernungspauschale" value={centsToEur(amounts.allowanceCent)} />
            {/if}
          </StatRow>
          <p class="text-[13px] text-muted-foreground">
            {formula}.
            {#if form.type === "company_car_private_use" && !isKleinunternehmer}
              Umsatzsteuer: 19 % auf 80 % des Werts (Vereinfachung für Kosten ohne Vorsteuer).
            {/if}
            {#if form.type === "asset_private_use" && vatOnUse > 0}
              Umsatzsteuer: 19 % auf {centsToEur(amounts.vatBaseCent ?? 0)}, den privaten Anteil an den Anschaffungskosten, ab 500 € netto
              verteilt auf fünf Jahre (§ 10 Abs. 4 Satz 1 Nr. 2 UStG). Sie zählt in der Voranmeldung des Datums.
            {/if}
            {#if !rates.exact}
              Für {year} kennt Zettel die Sätze noch nicht und rechnet mit denen von {rates.year}.
            {/if}
          </p>
        {:else}
          <p class="text-[13px] text-muted-foreground">Zettel rechnet den Betrag aus, sobald alle Angaben da sind.</p>
        {/if}
      </FormSection>

      <FormSection title="Notiz">
        <FieldGrid>
          <Field label="Interne Notiz" wide hint="Nur für dich, etwa wo die Aufzeichnung liegt (Fahrtenliste, Kalender).">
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
  title="Pauschale löschen?"
  description="Die Pauschale verschwindet aus Liste, Auswertungen und DATEV-Export. Das Änderungsprotokoll behält sie."
  confirmLabel="Löschen"
  destructive
  onConfirm={confirmDelete}
/>
