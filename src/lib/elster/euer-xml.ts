/**
 * Anlage EÜR mit Anlage AVEÜR (Datenart EUER, ERiC-Schema E77) as Nutzdaten for ERiC. Every Kennzahl Zettel
 * fills has its element here, checked against the Vordruckzeile of the Jahresdokumentation 2025 and listed in
 * the order of the schema; the rows of "Allgemeine Angaben" and "Ermittlung des Gewinns" go by their key, because
 * their Kennzahlen repeat numbers of the income and expense lines. Amounts with cents, empty lines left out.
 */
import type { Settings } from "$lib/db/schema";
import type { EuerFrameRow, EuerFormRow } from "$lib/reports/euer-form";
import type { EuerReport } from "$lib/reports/euer";
import { economicIdWithSuffix, elsterLegalFormOf } from "./company";
import { elsterCents, nestedXml, textProblems, vorsatzLines, vorsatzProblems, type ElsterField } from "./elster-xml";

/** Years whose schema Zettel writes and whose ERiC plugin ships with it. */
export const EUER_XML_YEARS: readonly number[] = [2025];

const SUBCASE = "77";

/** Kennzahl of the Anlage EÜR → element below `<EUER>`, in schema order. */
export const EUER_FIELDS: readonly [kz: string, path: string][] = [
  ["111", "BEin/Kleinunternehmer/Sum/E6000101"],
  ["112", "BEin/USt_StPflicht/Sum/E6000401"],
  ["103", "BEin/USt_StFrei/Sum/E6000501"],
  ["140", "BEin/USt_Vereinnahmt_Unentgeltl/Sum/E6000601"],
  ["141", "BEin/USt_Erstattet_Verrechnet/Sum/E6000701"],
  ["102", "BEin/Anlagevermoegen/Sum/E6000801"],
  ["106", "BEin/Nutzung_Priv_Kfz/Sum/E6000901"],
  ["108", "BEin/Entnahme_Sonst/Sum/E6001001"],
  ["159", "BEin/GesamtSum/E6001201"],
  ["100", "BAus/Ware_Rohstoff_Hilfsstoff/Sum/E6001601"],
  ["110", "BAus/Fremdleistung/Sum/E6001701"],
  ["136", "BAus/AfA/E6001901"],
  ["131", "BAus/AfA/E6002001"],
  ["130", "BAus/AfA/E6002101"],
  ["134", "BAus/AfA/E6002201"],
  ["132", "BAus/AfA/Wirtschaftsgut_geringwertig/Sum/E6002301"],
  ["137", "BAus/AfA/Weitere_Angabe/E6003302"],
  ["135", "BAus/AfA/Weitere_Angabe/E6002401"],
  ["150", "BAus/Raumkosten_u_sonst/Miete_Pacht/Sum/E6003201"],
  ["280", "BAus/Sonst_unbeschraenkt/Kommunikation/Sum/E6003901"],
  ["221", "BAus/Sonst_unbeschraenkt/Auswertstaetigkeit/Sum/E6004004"],
  ["281", "BAus/Sonst_unbeschraenkt/Fortbildung/Sum/E6004003"],
  ["194", "BAus/Sonst_unbeschraenkt/Rechtsberatung_StB_Buchf/Sum/E6004801"],
  ["228", "BAus/Sonst_unbeschraenkt/EDV/Sum/E6004405"],
  ["229", "BAus/Sonst_unbeschraenkt/Arbeitsmittel/Sum/E6004408"],
  ["224", "BAus/Sonst_unbeschraenkt/Werbung/Sum/E6004501"],
  ["185", "BAus/Sonst_unbeschraenkt/Vorsteuer/Sum/E6005001"],
  ["186", "BAus/Sonst_unbeschraenkt/USt/Sum/E6005101"],
  ["183", "BAus/Sonst_unbeschraenkt/Sonst_unbeschr_abziehbar/Sum/E6004901"],
  ["164", "BAus/Beschr_abziehbar/Nicht_abziehbar/Geschenke/Sum/E6004001"],
  ["165", "BAus/Beschr_abziehbar/Nicht_abziehbar/Bewirtung/Sum/E6004101"],
  ["162", "BAus/Beschr_abziehbar/Nicht_abziehbar/Arbeitszimmer/Sum/E6005102"],
  ["168", "BAus/Beschr_abziehbar/Nicht_abziehbar/Sonst/Sum/E6004301"],
  ["174", "BAus/Beschr_abziehbar/Abziehbar/Geschenke/Sum/E6004002"],
  ["175", "BAus/Beschr_abziehbar/Abziehbar/Bewirtung/Sum/E6004102"],
  ["171", "BAus/Beschr_abziehbar/Abziehbar/Verpflegung/Sum/E6005002"],
  ["172", "BAus/Beschr_abziehbar/Abziehbar/Arbeitszimmer/Sum/E6003101"],
  ["163", "BAus/Beschr_abziehbar/Abziehbar/Tagespauschale_1/E6006405"],
  ["177", "BAus/Beschr_abziehbar/Abziehbar/Sonst/Sum/E6004302"],
  ["144", "BAus/KFZ_u_Fahrtkosten/Leasing/Sum/E6005801"],
  ["145", "BAus/KFZ_u_Fahrtkosten/Steuer_Versicherung_Maut/Sum/E6005903"],
  ["146", "BAus/KFZ_u_Fahrtkosten/Sonst/Sum/E6006003"],
  ["147", "BAus/KFZ_u_Fahrtkosten/Fahrtkosten_Nutzungseinlage/Sum/E6006103"],
  ["142", "BAus/KFZ_u_Fahrtkosten/Fahrtkosten_Arbeitsweg/Sum/E6002701"],
  ["176", "BAus/KFZ_u_Fahrtkosten/Entfernungspausch_Familienheimfahrt/Sum/E6003702"],
  ["199", "BAus/Summe_BAus/E6005301"],
  ["122", "Zus_Angabe_EinzelUntern/Entnahme_Einlage/Entnahme/Sum/E6006601"],
  ["123", "Zus_Angabe_EinzelUntern/Entnahme_Einlage/Einlage/Sum/E6006701"],
];

/** Kennzahl of the Anlage AVEÜR → element below `<AVEUER>`, in schema order. */
export const AVEUER_FIELDS: readonly [kz: string, path: string][] = [
  ["100", "Grundstueck/Grund_u_Boden/Sum/E6007013"],
  ["101", "Grundstueck/Grund_u_Boden/Sum/E6007015"],
  ["102", "Grundstueck/Grund_u_Boden/Sum/E6007017"],
  ["105", "Grundstueck/Grund_u_Boden/Sum/E6007021"],
  ["106", "Grundstueck/Grund_u_Boden/Sum/E6007023"],
  ["110", "Grundstueck/Gebaeude/Sum/E6007033"],
  ["111", "Grundstueck/Gebaeude/Sum/E6007035"],
  ["112", "Grundstueck/Gebaeude/Sum/E6007037"],
  ["113", "Grundstueck/Gebaeude/Sum/E6007045"],
  ["114", "Grundstueck/Gebaeude/Sum/E6007039"],
  ["115", "Grundstueck/Gebaeude/Sum/E6007041"],
  ["116", "Grundstueck/Gebaeude/Sum/E6007043"],
  ["120", "Grundstueck/Andere/Sum/E6007053"],
  ["121", "Grundstueck/Andere/Sum/E6007055"],
  ["122", "Grundstueck/Andere/Sum/E6007057"],
  ["124", "Grundstueck/Andere/Sum/E6007059"],
  ["125", "Grundstueck/Andere/Sum/E6007061"],
  ["126", "Grundstueck/Andere/Sum/E6007063"],
  ["190", "Grundstueck/GesamtSum/E6007071"],
  ["200", "Arbeitszimmer/Anteil_Grund_u_Boden/Sum/E6007113"],
  ["201", "Arbeitszimmer/Anteil_Grund_u_Boden/Sum/E6007115"],
  ["202", "Arbeitszimmer/Anteil_Grund_u_Boden/Sum/E6007117"],
  ["205", "Arbeitszimmer/Anteil_Grund_u_Boden/Sum/E6007121"],
  ["206", "Arbeitszimmer/Anteil_Grund_u_Boden/Sum/E6007123"],
  ["210", "Arbeitszimmer/Anteil_Gebauede/Sum/E6007133"],
  ["211", "Arbeitszimmer/Anteil_Gebauede/Sum/E6007135"],
  ["212", "Arbeitszimmer/Anteil_Gebauede/Sum/E6007137"],
  ["214", "Arbeitszimmer/Anteil_Gebauede/Sum/E6007139"],
  ["215", "Arbeitszimmer/Anteil_Gebauede/Sum/E6007141"],
  ["216", "Arbeitszimmer/Anteil_Gebauede/Sum/E6007143"],
  ["320", "Immaterielle_WG/Sum/E6007224"],
  ["321", "Immaterielle_WG/Sum/E6007225"],
  ["322", "Immaterielle_WG/Sum/E6007226"],
  ["324", "Immaterielle_WG/Sum/E6007227"],
  ["325", "Immaterielle_WG/Sum/E6007228"],
  ["326", "Immaterielle_WG/Sum/E6007229"],
  ["400", "Bewegliche_WG/KFZ/Sum/E6007313"],
  ["401", "Bewegliche_WG/KFZ/Sum/E6007315"],
  ["402", "Bewegliche_WG/KFZ/Sum/E6007317"],
  ["403", "Bewegliche_WG/KFZ/Sum/E6007319"],
  ["404", "Bewegliche_WG/KFZ/Sum/E6007321"],
  ["405", "Bewegliche_WG/KFZ/Sum/E6007323"],
  ["406", "Bewegliche_WG/KFZ/Sum/E6007325"],
  ["407", "Bewegliche_WG/KFZ/Sum/E6007328"],
  ["410", "Bewegliche_WG/Buero/Sum/E6007333"],
  ["411", "Bewegliche_WG/Buero/Sum/E6007335"],
  ["412", "Bewegliche_WG/Buero/Sum/E6007337"],
  ["413", "Bewegliche_WG/Buero/Sum/E6007339"],
  ["414", "Bewegliche_WG/Buero/Sum/E6007341"],
  ["415", "Bewegliche_WG/Buero/Sum/E6007343"],
  ["416", "Bewegliche_WG/Buero/Sum/E6007345"],
  ["420", "Bewegliche_WG/Andere/Sum/E6007353"],
  ["421", "Bewegliche_WG/Andere/Sum/E6007355"],
  ["422", "Bewegliche_WG/Andere/Sum/E6007357"],
  ["423", "Bewegliche_WG/Andere/Sum/E6007359"],
  ["424", "Bewegliche_WG/Andere/Sum/E6007361"],
  ["425", "Bewegliche_WG/Andere/Sum/E6007363"],
  ["426", "Bewegliche_WG/Andere/Sum/E6007365"],
  ["480", "Bewegliche_WG/GesamtSum/E6007371"],
  ["490", "Bewegliche_WG/GesamtSum/E6007372"],
  ["432", "Sammelposten_VZ/Sum/E6007393"],
  ["434", "Sammelposten_VZ/Sum/E6007394"],
  ["436", "Sammelposten_VZ/Sum/E6007395"],
  ["440", "Sammelposten_VZm1/E6017391"],
  ["441", "Sammelposten_VZm1/E6017392"],
  ["444", "Sammelposten_VZm1/E6017393"],
  ["446", "Sammelposten_VZm1/E6017394"],
  ["450", "Sammelposten_VZm2/E6017395"],
  ["451", "Sammelposten_VZm2/E6017396"],
  ["454", "Sammelposten_VZm2/E6017397"],
  ["456", "Sammelposten_VZm2/E6017398"],
  ["460", "Sammelposten_VZm3/E6017400"],
  ["461", "Sammelposten_VZm3/E6017401"],
  ["464", "Sammelposten_VZm3/E6017402"],
  ["466", "Sammelposten_VZm3/E6017403"],
  ["470", "Sammelposten_VZm4/E6017404"],
  ["471", "Sammelposten_VZm4/E6017405"],
  ["474", "Sammelposten_VZm4/E6017406"],
  ["499", "GesamtSum/E6017399"],
];

/** Fields of type "GeldBetragMitCent ohne Vorzeichen": ELSTER takes no negative amount there. */
const UNSIGNED_EUER = new Set(["141", "106", "108", "136", "131", "134", "132", "137", "135", "186", "164", "165", "171", "163", "147", "142", "176", "122", "123"]);
const UNSIGNED_AVEUER = new Set(["100", "101", "105", "106", "110", "111", "114", "115", "116", "120", "121", "124", "125", "126", "190", "200", "201", "205", "206", "210", "211", "214", "215", "216", "320", "321", "324", "325", "326", "400", "401", "403", "404", "405", "406", "410", "411", "413", "414", "415", "416", "420", "421", "423", "425", "426", "480", "432", "434", "436", "440", "441", "444", "446", "450", "451", "454", "456", "460", "461", "464", "466", "470", "471", "474", "499"]);
/** The Tagespauschale takes no 0 either. */
const NONZERO_EUER = new Set(["163"]);
/** The sums, and Entnahmen and Einlagen, which § 4 Abs. 4a Satz 6 EStG requires, go out even when they are 0. */
const ALWAYS_EUER = new Set(["159", "199", "122", "123"]);

type FrameField = { path: string; frame: EuerFrameRow };

/** The rows of "Allgemeine Angaben" and "Ermittlung des Gewinns" with an element, in schema order. */
const FRAME_FIELDS: readonly FrameField[] = [
  { frame: "incomeType", path: "Allg/E6000603" },
  { frame: "owner", path: "Allg/E6000604" },
  { frame: "landDisposed", path: "Allg/E6000019" },
  { frame: "incomeCarry", path: "Ermittlung_Gewinn/Uebertrag/E6005501" },
  { frame: "expenseCarry", path: "Ermittlung_Gewinn/Uebertrag/E6005601" },
  { frame: "correctedProfit", path: "Ermittlung_Gewinn/Korrektur_GuV/E6006801" },
  { frame: "profitBeforeOverWithdrawals", path: "Ermittlung_Gewinn/Stpfl_GuV/E6007002" },
  { frame: "taxableProfit", path: "Ermittlung_Gewinn/Stpfl_GuV/E6007202" },
];

export type EuerXmlInput = { report: EuerReport; settings: Settings };

/** Why the Anlage EÜR cannot go to ELSTER; empty when it can. */
export function euerXmlProblems({ report, settings }: EuerXmlInput): string[] {
  const problems: string[] = [];
  if (!EUER_XML_YEARS.includes(report.year)) {
    problems.push(`Die Anlage EÜR ${report.year} kann Zettel nicht an ELSTER übermitteln.`);
  }
  if (!settings.businessActivity.trim()) problems.push("Die Art des Betriebs fehlt in den Einstellungen unter Steuern.");
  const negative = [
    ...report.lines.filter((line) => UNSIGNED_EUER.has(line.kz) && (line.amountCent ?? 0) < 0).map((line) => line.kz),
    ...report.aveur.flatMap((s) => s.rows).filter((row) => UNSIGNED_AVEUER.has(row.kz) && (row.amountCent ?? 0) < 0).map((row) => row.kz),
  ];
  for (const kz of negative) problems.push(`Kennzahl ${kz} ist negativ; ELSTER nimmt dort nur Beträge ab 0 an.`);
  const texts = textProblems([
    ["Inhaber:in", settings.ownerName],
    ["Art des Betriebs", settings.businessActivity],
  ]);
  return [...problems, ...vorsatzProblems(settings), ...texts];
}

/** The `<E77>` element without XML declaration, as Nutzdaten of an ERiC transmission; call `euerXmlProblems` first. */
export function buildEuerPayload(input: EuerXmlInput): string {
  const problems = euerXmlProblems(input);
  if (problems.length > 0) throw new Error(`Anlage EÜR nicht übermittelbar: ${problems.join(" ")}`);
  const { report, settings } = input;
  const aveur = aveuerFields(report);
  return [
    `<E77 xmlns="http://finkonsens.de/elster/elstererklaerung/euer/e77/v${report.year}" version="${report.year}">`,
    "  <EUER>",
    ...nestedXml([...generalFields(report, settings), ...lineFields(report), ...profitFields(report)].sort(bySchemaOrder), 2),
    "  </EUER>",
    ...(aveur.length > 0 ? ["  <AVEUER>", ...nestedXml(aveur, 2), "  </AVEUER>"] : []),
    ...vorsatzLines(SUBCASE, report.year, settings, 1),
    "</E77>",
  ].join("\n");
}

/** Allg comes first, the lines next, Ermittlung_Gewinn after them and the Zusatzangaben (Kz 122, 123) last. */
const SECTION_ORDER = ["Allg", "BEin", "BAus", "Ermittlung_Gewinn", "Zus_Angabe_EinzelUntern"];

function bySchemaOrder(a: ElsterField, b: ElsterField): number {
  return SECTION_ORDER.indexOf(a.path.split("/")[0]) - SECTION_ORDER.indexOf(b.path.split("/")[0]);
}

function generalFields(report: EuerReport, settings: Settings): ElsterField[] {
  const optional = (path: string, value: string) => (value ? [{ path, value }] : []);
  const general = frameValues(report.general);
  return [
    { path: "Allg/E6000016", value: (settings.ownerName || settings.companyName).trim() },
    { path: "Allg/E6000023", value: settings.street.trim() },
    { path: "Allg/E6000024", value: settings.postalCode.trim() },
    { path: "Allg/E6000025", value: settings.city.trim() },
    ...optional("Allg/E6000404", economicIdWithSuffix(settings)),
    { path: "Allg/E6000017", value: settings.businessActivity.trim() },
    { path: "Allg/E6000602", value: elsterLegalFormOf(settings) },
    ...FRAME_FIELDS.filter((f) => f.path.startsWith("Allg/")).map((f) => ({ path: f.path, value: general.get(f.frame) ?? "" })),
  ].filter((field) => field.value !== "");
}

/** "2 = Gewerbebetrieb" → "2"; amounts with cents. */
function frameValues(rows: EuerFormRow[]): Map<EuerFrameRow, string> {
  return new Map(
    rows.flatMap((row) => {
      if (row.text !== undefined) return [[row.key, row.text.split(" = ")[0]] as const];
      return row.amountCent === null ? [] : [[row.key, elsterCents(row.amountCent)] as const];
    }),
  );
}

function lineFields(report: EuerReport): ElsterField[] {
  const amounts = new Map(report.lines.map((line) => [line.kz, line.amountCent]));
  return EUER_FIELDS.flatMap(([kz, path]) => {
    const cents = amounts.get(kz) ?? null;
    if (ALWAYS_EUER.has(kz)) return [{ path, value: elsterCents(cents ?? 0) }];
    if (cents === null || (cents === 0 && NONZERO_EUER.has(kz))) return [];
    return [{ path, value: elsterCents(cents) }];
  });
}

function profitFields(report: EuerReport): ElsterField[] {
  const profit = frameValues(report.profit);
  return FRAME_FIELDS.filter((f) => f.path.startsWith("Ermittlung_Gewinn/") && profit.has(f.frame)).map((f) => ({
    path: f.path,
    value: profit.get(f.frame) as string,
  }));
}

function aveuerFields(report: EuerReport): ElsterField[] {
  const rows = new Map(report.aveur.flatMap((section) => section.rows).map((row) => [row.kz, row]));
  return AVEUER_FIELDS.flatMap(([kz, path]) => {
    const row = rows.get(kz);
    if (!row) return [];
    if (row.text !== undefined) return [{ path, value: row.text.split(" = ")[0] }];
    return row.amountCent === null ? [] : [{ path, value: elsterCents(row.amountCent) }];
  });
}
