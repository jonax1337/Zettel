<script lang="ts">
  import SettingsFormPage from "./SettingsFormPage.svelte";
  import PauschalReserveField from "./PauschalReserveField.svelte";
  import KleinunternehmerStatusField from "./KleinunternehmerStatusField.svelte";
  import type { Settings } from "$lib/db/schema";
  import { CheckField, Input, Select, Textarea, FormSection, FieldGrid, Field } from "$lib/ui";
  import { centsToEur, eurStringToCents } from "$lib/utils/money";
  import { FEDERAL_STATES, toElsterTaxNumber } from "$lib/elster/tax-number";
  import { economicIdProblem, ELSTER_LEGAL_FORMS, elsterLegalFormOf, normalizeEconomicId } from "$lib/elster/company";

  type Choice<T> = { value: T; label: string }[];

  const legalFormItems: Choice<Settings["legalForm"]> = [
    { value: "freelancer", label: "Freiberufler (keine Gewerbesteuer)" },
    { value: "trade", label: "Gewerbetreibender" },
  ];
  const filingStatusItems: Choice<Settings["taxFilingStatus"]> = [
    { value: "single", label: "ledig" },
    { value: "married", label: "verheiratet (Splittingtarif)" },
  ];
  const vatAccountingItems: Choice<Settings["vatAccounting"]> = [
    { value: "accrual", label: "Soll-Versteuerung (nach Rechnungsdatum, Standard)" },
    { value: "cash", label: "Ist-Versteuerung (nach Zahlungseingang, § 20 UStG)" },
  ];
  const vatFilingPeriodItems: Choice<Settings["vatFilingPeriod"]> = [
    { value: "quarter", label: "Quartal" },
    { value: "month", label: "Monat" },
    { value: "none", label: "keine Voranmeldung (vom Finanzamt befreit)" },
  ];
  const federalStateItems: Choice<string> = FEDERAL_STATES.map((state) => ({ value: state.code, label: state.name }));
  const churchRateItems: Choice<string> = [
    { value: "0", label: "keine Kirchensteuer" },
    { value: "0.08", label: "8 % (BY, BW)" },
    { value: "0.09", label: "9 % (übrige Länder)" },
  ];

  // The status is saved on its own, from a date on; the form only follows it.
  let isKleinunternehmer = $state<boolean | null>(null);

  /** The tax number as ELSTER expects it, or why it cannot be derived yet. */
  function elsterTaxNumberHint(s: Settings): string {
    if (!s.taxNumber.trim()) return "Für die Voranmeldung als XML-Datei.";
    const converted = toElsterTaxNumber(s.taxNumber, s.taxOfficeState);
    return converted.ok ? `Steuernummer im ELSTER-Format: ${converted.value}` : converted.reason;
  }
</script>

<SettingsFormPage
  page="/settings/tax"
  description="Grundlage für Rechnungen, die UStVA und die Schätzung der Steuer-Rücklage."
  validate={(s) => economicIdProblem(s.economicId)}
>
  {#snippet children(s)}
    {@const kleinunternehmer = isKleinunternehmer ?? s.isKleinunternehmer}
    <FormSection level={3}>
      <FieldGrid>
        <Field label="Steuernummer" required={!s.vatId}>
          <Input bind:value={s.taxNumber} required={!s.vatId} />
        </Field>
        <Field label="USt-IdNr." required={!s.taxNumber}>
          <Input bind:value={s.vatId} required={!s.taxNumber} />
        </Field>
        <p class="col-span-2 text-[12.5px] text-muted-foreground">
          Für E-Rechnungen nach EN 16931 (BR-CO-26) brauchst du mindestens eine der beiden Angaben.
          Kleinunternehmer:innen geben die Steuernummer an. Die USt-IdNr. brauchst du für Reverse-Charge-Rechnungen.
        </p>
        <Field
          label="Bundesland des Finanzamts"
          hint={`${elsterTaxNumberHint(s).replace(/\.?$/, ".")} Das Land bestimmt auch die Feiertage, die Fristen verschieben.`}
        >
          <Select items={federalStateItems} bind:value={s.taxOfficeState} placeholder="Wählen…" />
        </Field>
        <KleinunternehmerStatusField onchange={(value) => (isKleinunternehmer = value)} />
        {#if kleinunternehmer}
          <Field label="Hinweistext nach § 19 UStG" wide>
            <Textarea rows={2} bind:value={s.kleinunternehmerNote} />
          </Field>
        {:else}
          <Field
            label="Besteuerung der Umsätze"
            wide
            hint="Ist-Versteuerung nur mit Genehmigung des Finanzamts (§ 20 UStG)."
          >
            <Select items={vatAccountingItems} bind:value={s.vatAccounting} />
          </Field>
          <Field
            label="Voranmeldungszeitraum"
            wide
            hint="Wie im Schreiben des Finanzamts: monatlich bei mehr als 9.000 € Umsatzsteuer im Vorjahr, sonst vierteljährlich."
          >
            <Select items={vatFilingPeriodItems} bind:value={s.vatFilingPeriod} />
          </Field>
          {#if s.vatFilingPeriod !== "none"}
            <CheckField
              wide
              bind:checked={s.vatDeadlineExtension}
              label="Dauerfristverlängerung"
              hint={s.vatFilingPeriod === "month"
                ? "Jede Voranmeldung ist einen Monat später fällig (§ 46 UStDV). Bei monatlicher Abgabe gehört eine Sondervorauszahlung bis 10. Februar dazu: Zettel schlägt sie in der UStVA vor und zieht sie im Dezember ab."
                : "Jede Voranmeldung ist einen Monat später fällig (§ 46 UStDV). Bei vierteljährlicher Abgabe ohne Sondervorauszahlung."}
            />
          {/if}
        {/if}
      </FieldGrid>
    </FormSection>

    <FormSection
      level={3}
      title="Für ELSTER"
      description="Angaben, die Anlage EÜR, Umsatzsteuererklärung und Voranmeldung beim Senden aus Zettel mitnehmen."
    >
      <FieldGrid>
        <Field
          label="Wirtschafts-Identifikationsnummer"
          error={economicIdProblem(s.economicId)}
          hint="Steht im Schreiben des Bundeszentralamts für Steuern. Für die Anlage EÜR mit Unterscheidungsmerkmal, z. B. DE123456788-00001."
        >
          <Input bind:value={s.economicId} onblur={() => (s.economicId = normalizeEconomicId(s.economicId))} placeholder="DE123456788-00001" />
        </Field>
        <Field label="Art des Betriebs" hint="Schwerpunkt der Tätigkeit, z. B. Softwareentwicklung. Pflicht in der Anlage EÜR.">
          <Input bind:value={s.businessActivity} />
        </Field>
        <Field label="Rechtsform für ELSTER" wide hint="Schlüssel der Anlage EÜR; folgt der Rechtsform unten.">
          <Select
            items={ELSTER_LEGAL_FORMS[s.legalForm]}
            value={elsterLegalFormOf(s)}
            onValueChange={(v) => (s.elsterLegalForm = v as Settings["elsterLegalForm"])}
          />
        </Field>
      </FieldGrid>
    </FormSection>

    <FormSection level={3}
      title="Für die Steuer-Rücklage"
      description="Grundlage für die Schätzung der Steuer-Rücklage. Keine Steuerberatung, nur eine Vorhersage zur Liquiditätsplanung."
    >
      <FieldGrid>
        <Field label="Rechtsform">
          <Select items={legalFormItems} bind:value={s.legalForm} />
        </Field>
        {#if s.legalForm === "trade"}
          <Field label="Gewerbe-Hebesatz (%)" hint="Hebesatz deiner Gemeinde. Bundesdurchschnitt etwa 400 %.">
            <Input
              type="number"
              min="200"
              max="900"
              step="10"
              value={Math.round(s.tradeTaxRate * 100)}
              oninput={(e) => {
                const n = Number.parseInt(e.currentTarget.value, 10);
                if (!Number.isNaN(n)) s.tradeTaxRate = n / 100;
              }}
            />
          </Field>
        {/if}
        <Field label="Kirchensteuer">
          <Select
            items={churchRateItems}
            value={String(s.churchTaxRate)}
            onValueChange={(v) => (s.churchTaxRate = Number.parseFloat(v))}
          />
        </Field>
        <Field label="Familienstand (Steuer)">
          <Select items={filingStatusItems} bind:value={s.taxFilingStatus} />
        </Field>
        <Field label="Weitere Jahreseinkünfte (zu versteuerndes Einkommen ohne Zettel-Gewinn, € pro Jahr)" wide>
          {#snippet hint()}
            Zu versteuerndes Einkommen (zvE) aus allen Einkünften außer dem Gewinn, den Zettel rechnet, etwa aus
            Anstellung, Rente oder Vermietung; bei Zusammenveranlagung das gemeinsame zvE. Du findest es im letzten
            Steuerbescheid in der Zeile „zu versteuerndes Einkommen“. Steckt dort schon ein Gewinn aus deiner
            Selbstständigkeit drin, zieh ihn ab. Nicht das Brutto-Gehalt eintragen: Es liegt deutlich höher, weil
            Sozialabgaben, Werbungskosten und Sonderausgaben noch nicht abgezogen sind, und würde die Rücklage zu
            hoch ansetzen. Die Rücklage rechnet als <em>Aufschlag</em>: ESt(Gesamt-zvE) minus ESt(nur dieses zvE).
          {/snippet}
          <Input
            type="text"
            inputmode="decimal"
            value={centsToEur(s.otherIncomeAnnualCent)}
            onblur={(e) => (s.otherIncomeAnnualCent = eurStringToCents(e.currentTarget.value))}
            class="max-w-xs"
          />
        </Field>
      </FieldGrid>
    </FormSection>

    <FormSection level={3} title="Pauschale Rücklage">
      <PauschalReserveField bind:enabled={s.usePauschalTaxReserve} bind:percent={s.pauschalTaxPercent} />
    </FormSection>  {/snippet}
</SettingsFormPage>
