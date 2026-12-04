/**
 * Umsatzsteuererklärung (Datenart USt, Vordruck USt 2 A) as Nutzdaten for ERiC. Paths and formats follow the
 * ERiC schema E50, whose elements Zettel fills are the same for 2025 and 2026: Bemessungsgrundlagen in whole
 * euros, Steuer with cents, zero values left out except the three fields the schema requires.
 */
import type { Settings } from "$lib/db/schema";
import { economicIdBase } from "./company";
import type { VatAnnualReturn, VatReturnLine, VatReturnLineKey } from "$lib/reports/vat-annual";
import {
  elsterCents,
  elsterDate,
  elsterWholeEuros,
  nestedXml,
  textProblems,
  vorsatzLines,
  vorsatzProblems,
  type ElsterField,
} from "./elster-xml";

/** Years whose schema Zettel writes and whose ERiC plugin ships with it. */
export const UST_XML_YEARS: readonly number[] = [2025, 2026];

const SUBCASE = "50";
/** Die Steuer wurde berechnet nach: 1 vereinbarten, 2 vereinnahmten Entgelten. */
const ACCOUNTING_CODES = { accrual: "1", cash: "2" } as const;

type Paths = { base?: string; amount?: string; text?: string };

/** Where each line of the return goes; lines without an entry have no field in the schema. */
/** Zeile 22: Umsätze zu 19 %. */
const SUPPLIES_19 = { base: "Umsaetze/Tabelle/Ums_allg/E3003303", amount: "Umsaetze/Tabelle/Ums_allg/E3003304" };

export const UST_FIELD_PATHS: Partial<Record<VatReturnLineKey, Paths>> = {
  switchDate: { text: "Allg/Kleinunternehmer/E3001601" },
  accounting: { text: "Allg/Best_Art/E3002203" },
  supplies19: SUPPLIES_19,
  withdrawals19: {
    base: "Umsaetze/Tabelle/Ums_allg/Unent_Wertabgaben/E3003405",
    amount: "Umsaetze/Tabelle/Ums_allg/Unent_Wertabgaben/E3003406",
  },
  privateUse19: {
    base: "Umsaetze/Tabelle/Ums_allg/Unent_Wertabgaben/E3003505",
    amount: "Umsaetze/Tabelle/Ums_allg/Unent_Wertabgaben/E3003506",
  },
  supplies7: { base: "Umsaetze/Tabelle/Ums_erm/E3004401", amount: "Umsaetze/Tabelle/Ums_erm/E3004402" },
  suppliesTaxSum: { amount: "Umsaetze/Tabelle/Ums_Sum/E3006001" },
  intraEuSupplies: { base: "Ums_stfrei/Tabelle/Mit_VoSt_Abz/Ig_Lfg/E3103301" },
  exports: { base: "Ums_stfrei/Tabelle/Mit_VoSt_Abz/Ums_stfrei_weit/E3103801" },
  smallBusinessSupplies: { base: "Ums_stfrei/Tabelle/Ohne_VoSt_Abz/Ges_Ums/E3104701" },
  euAcquisition19: { base: "Ig_Erw/Tabelle/Stpfl/E3100902", amount: "Ig_Erw/Tabelle/Stpfl/E3100903" },
  euAcquisition7: { base: "Ig_Erw/Tabelle/Stpfl/E3101301", amount: "Ig_Erw/Tabelle/Stpfl/E3101302" },
  euAcquisitionTaxSum: { amount: "Ig_Erw/Tabelle/Ig_Erw_Sum/E3101501" },
  reverseChargeEu: { base: "Ums_13b/Tabelle/E3102205", amount: "Ums_13b/Tabelle/E3102206" },
  reverseChargeOther: { base: "Ums_13b/Tabelle/E3102503", amount: "Ums_13b/Tabelle/E3102504" },
  reverseChargeTaxSum: { amount: "Ums_13b/Tabelle/Ums_13b_Sum/E3102601" },
  nonTaxableEuServices: { base: "Erg_Ang_Ums/Tabelle/E3105702" },
  otherNonTaxable: { base: "Erg_Ang_Ums/Tabelle/E3105801" },
  inputVat: { amount: "Abz_VoSt/Tabelle/E3006201" },
  inputVatEuAcquisition: { amount: "Abz_VoSt/Tabelle/E3006301" },
  inputVatReverseCharge: { amount: "Abz_VoSt/Tabelle/E3006502" },
  inputVatSum: { amount: "Abz_VoSt/Tabelle/Abz_VoSt_Sum/E3006901" },
  suppliesTax: { amount: "Berech_USt/Tabelle/E3009201" },
  euAcquisitionTax: { amount: "Berech_USt/Tabelle/E3009401" },
  reverseChargeTax: { amount: "Berech_USt/Tabelle/E3009502" },
  subtotal: { amount: "Berech_USt/Tabelle/E3009801" },
  deductible: { amount: "Berech_USt/Tabelle/E3009901" },
  remainingAmount: { amount: "Berech_USt/Tabelle/E3010201" },
  taxOrSurplus: { amount: "Berech_USt/Tabelle/E3010601" },
  remaining: { amount: "Berech_USt/Tabelle/Verbl_USt/E3011101" },
  prepayments: { amount: "Berech_USt/Tabelle/Verbl_USt/E3011301" },
  balance: { amount: "Berech_USt/Tabelle/Zahl_Erstatt/E3011401" },
};

/** "Testgasse 13a" → street, house number (digits only in ELSTER) and suffix. */
const STREET_WITH_NUMBER = /^(.*\S)\s+(\d{1,4})\s*([^\s\d][^\s]{0,5})?$/;

/** The schema requires these even when they are 0. */
const REQUIRED: VatReturnLineKey[] = ["remaining", "prepayments", "balance"];

/**
 * A date in Zeile 16 (switch from § 19 UStG) needs an entry for the regular taxation (rule on E3001601). Without
 * taxable supplies after the switch, Zeile 22 goes out as 0 and the sums built on it follow.
 */
const TAXABLE_SUPPLIES: VatReturnLineKey[] = ["supplies19", "withdrawals19", "privateUse19", "supplies7"];

/**
 * Sums and carried-over amounts with the lines they come from. ELSTER rejects a sum without its addends and
 * addends without their sum (rules 30907 to 30914 and their siblings), so a sum goes out, even as 0, as soon
 * as one of its addends does.
 */
const SUM_OF: Partial<Record<VatReturnLineKey, VatReturnLineKey[]>> = {
  suppliesTaxSum: ["supplies19", "withdrawals19", "privateUse19", "supplies7"],
  euAcquisitionTaxSum: ["euAcquisition19", "euAcquisition7"],
  reverseChargeTaxSum: ["reverseChargeEu", "reverseChargeOther"],
  inputVatSum: ["inputVat", "inputVatEuAcquisition", "inputVatReverseCharge"],
  suppliesTax: ["suppliesTaxSum"],
  euAcquisitionTax: ["euAcquisitionTaxSum"],
  reverseChargeTax: ["reverseChargeTaxSum"],
  subtotal: ["suppliesTax", "euAcquisitionTax", "reverseChargeTax"],
  deductible: ["inputVatSum"],
  remainingAmount: ["subtotal", "deductible"],
  taxOrSurplus: ["remainingAmount"],
};

export type UstXmlInput = {
  vatReturn: Extract<VatAnnualReturn, { kind: "return" }>;
  settings: Settings;
  /** A return for the year was filed before: this one is a berichtigte Erklärung. */
  isCorrection: boolean;
};

/** Why the return cannot go to ELSTER; empty when it can. */
export function ustXmlProblems({ vatReturn, settings }: Pick<UstXmlInput, "vatReturn" | "settings">): string[] {
  const yearProblem = UST_XML_YEARS.includes(vatReturn.year)
    ? []
    : [`Die Umsatzsteuererklärung ${vatReturn.year} kann Zettel nicht an ELSTER übermitteln.`];
  const texts = textProblems([
    ["Inhaber:in", settings.ownerName],
    ["Art des Betriebs", settings.businessActivity],
    ["Telefon", settings.phone],
    ["E-Mail", settings.email],
  ]);
  return [...yearProblem, ...vorsatzProblems(settings), ...texts];
}

/** The `<E50>` element without XML declaration, as Nutzdaten of an ERiC transmission; call `ustXmlProblems` first. */
export function buildUstPayload({ vatReturn, settings, isCorrection }: UstXmlInput): string {
  const problems = ustXmlProblems({ vatReturn, settings });
  if (problems.length > 0) throw new Error(`Umsatzsteuererklärung nicht übermittelbar: ${problems.join(" ")}`);
  const { year } = vatReturn;
  const filled = new Set<VatReturnLineKey>();
  const zeroInSwitchYear = needsZeroSupplies(vatReturn);
  const lineFields = vatReturn.sections.flatMap((section) =>
    section.lines.flatMap((line) => {
      const out =
        zeroInSwitchYear && line.key === "supplies19" ? zeroSupplyFields() : fieldsOf(line, vatReturn, settings, filled);
      if (out.length > 0) filled.add(line.key);
      return out;
    }),
  );
  const fields: ElsterField[] = [
    ...(isCorrection ? [{ path: "Ber_Erkl/E3000601", value: "1" }] : []),
    ...companyFields(settings),
    ...lineFields,
  ];
  return [
    `<E50 xmlns="http://finkonsens.de/elster/elstererklaerung/ust/e50/v${year}" version="${year}">`,
    "  <USt2A>",
    ...nestedXml(fields, 2),
    "  </USt2A>",
    ...vorsatzLines(SUBCASE, year, settings, 1),
    "</E50>",
  ].join("\n");
}

function needsZeroSupplies(vatReturn: UstXmlInput["vatReturn"]): boolean {
  const lines = vatReturn.sections.flatMap((section) => section.lines);
  return (
    vatReturn.switchedOn !== null &&
    !lines.some((line) => TAXABLE_SUPPLIES.includes(line.key) && (line.baseCent || line.amountCent))
  );
}

function zeroSupplyFields(): ElsterField[] {
  return [
    { path: SUPPLIES_19.base, value: elsterWholeEuros(0) },
    { path: SUPPLIES_19.amount, value: elsterCents(0) },
  ];
}

/** W-IdNr., name, activity, address and contact of the Unternehmer (Zeilen 4 bis 11). */
function companyFields(settings: Settings): ElsterField[] {
  const owner = settings.ownerName.trim();
  const company = settings.companyName.trim();
  const optional = (path: string, value: string | null | undefined) => (value?.trim() ? [{ path, value: value.trim() }] : []);
  return [
    ...optional("Allg/Unternehmen/E3000401", economicIdBase(settings)),
    { path: "Allg/Unternehmen/E3000901", value: owner || company },
    ...(owner && company && company !== owner ? [{ path: "Allg/Unternehmen/E3000902", value: company }] : []),
    ...optional("Allg/Unternehmen/E3001001", settings.businessActivity),
    ...addressFields(settings.street.trim()),
    { path: "Allg/Unternehmen/Adr/E3001206", value: settings.postalCode.trim() },
    { path: "Allg/Unternehmen/Adr/E3001207", value: settings.city.trim() },
    ...optional("Allg/Unternehmen/Kontakt/E3001202", settings.phone),
    ...optional("Allg/Unternehmen/Kontakt/E3001301", settings.email),
  ];
}

function addressFields(street: string): ElsterField[] {
  const match = STREET_WITH_NUMBER.exec(street);
  if (!match) return [{ path: "Allg/Unternehmen/Adr/E3001101", value: street }];
  const [, name, number, suffix] = match;
  return [
    { path: "Allg/Unternehmen/Adr/E3001101", value: name },
    { path: "Allg/Unternehmen/Adr/E3001203", value: number },
    ...(suffix ? [{ path: "Allg/Unternehmen/Adr/E3001204", value: suffix }] : []),
  ];
}

/** `filled`: the lines before this one that went out; the report lists every addend before its sum. */
function fieldsOf(
  line: VatReturnLine,
  vatReturn: UstXmlInput["vatReturn"],
  settings: Settings,
  filled: ReadonlySet<VatReturnLineKey>,
): ElsterField[] {
  const paths = UST_FIELD_PATHS[line.key];
  if (!paths) return [];
  if (paths.text) return [{ path: paths.text, value: textOf(line.key, vatReturn, settings) }];
  const required = REQUIRED.includes(line.key) || (SUM_OF[line.key] ?? []).some((addend) => filled.has(addend));
  const fields: ElsterField[] = [];
  if (paths.base && line.baseCent) fields.push({ path: paths.base, value: elsterWholeEuros(line.baseCent) });
  if (paths.amount && (line.amountCent || required)) fields.push({ path: paths.amount, value: elsterCents(line.amountCent ?? 0) });
  return fields;
}

function textOf(key: VatReturnLineKey, vatReturn: UstXmlInput["vatReturn"], settings: Settings): string {
  if (key === "accounting") return ACCOUNTING_CODES[settings.vatAccounting];
  if (key === "switchDate" && vatReturn.switchedOn !== null) return elsterDate(vatReturn.switchedOn);
  throw new Error(`Kein Wert für Zeile ${key}.`);
}

