import type { FollowUpGroup } from "$lib/dashboard/follow-up";
import type { FollowUpItem } from "$lib/dashboard/queries";
import type { DraftSummary } from "$lib/dashboard/overview-queries";
import type { RecurringListRow } from "$lib/db/recurring";
import type { RecurringExpenseListRow } from "$lib/db/recurring-expenses";
import {
  CURRENT_YEAR_LIMIT_CENT,
  CURRENT_YEAR_LIMIT_LABEL,
  limitState,
  percentOfLimit,
  PRIOR_YEAR_LIMIT_CENT,
  PRIOR_YEAR_LIMIT_LABEL,
  type KleinunternehmerTurnover,
} from "$lib/tax/kleinunternehmer-limits";
import type { VatReturnStatus } from "$lib/reports/vat-return-status";
import type { UnfiledAnnualReturn } from "$lib/reports/annual-return-status";
import type { DueSpecialPrepayment } from "$lib/reports/vat-special-prepayment";
import { vatPeriodLabel, type VatPeriod } from "$lib/reports/vat-period";
import { zmPeriodLabel, type ZmPeriod } from "$lib/reports/zm";
import type { ZmStatus } from "$lib/reports/zm-status";
import { prepaymentLabel, type UnpaidTaxPrepayment } from "$lib/tax/prepayments";
import { formatDuration } from "$lib/time/duration";
import { formatDate, SECONDS_PER_DAY, startOfDayUnix } from "$lib/utils/date";
import { centsToEur } from "$lib/utils/money";
import { pluralize } from "../entity/format";

export type TodoUrgency = "late" | "due" | "calm";

export type TodoAction =
  | { kind: "link"; label: string; href: string }
  | { kind: "generate"; label: string; recurringId: number }
  | { kind: "generate-expense"; label: string; recurringExpenseId: number };

export type TodoItem = {
  id: string;
  urgency: TodoUrgency;
  title: string;
  detail?: string;
  action: TodoAction;
};

export type UnbilledTime = { minutes: number; amountCent: number; projectCount: number };

export type TodoSources = {
  now: number;
  overdue: { count: number; total: number };
  /** Days since the oldest open invoice fell due; null without open invoices. */
  oldestDaysOverdue: number | null;
  dueTemplates: Pick<RecurringListRow, "id" | "name" | "customerName" | "nextDueDate">[];
  dueExpenseTemplates: Pick<RecurringExpenseListRow, "id" | "name" | "vendorName" | "totalCent" | "nextDueDate">[];
  expiringOffersCount: number;
  followUps: FollowUpItem[];
  drafts: DraftSummary;
  unbilled: UnbilledTime;
  /** Null when the Kleinunternehmer status does not apply now. */
  kleinunternehmer: KleinunternehmerTurnover | null;
  /** Imported bank bookings that are neither assigned nor marked as kein Betriebsvorgang. */
  openBankBookings: number;
  /** Receipts in the Eingang folder that no expense was captured from yet. */
  inboxReceipts: number;
  vatReturns: VatReturnStatus;
  /** Years whose Anlage EÜR changed after its last filing. */
  changedEuerYears: number[];
  /** Years whose Umsatzsteuererklärung changed after its last filing. */
  changedVatReturnYears: number[];
  /** This year's Sondervorauszahlung while it is owed and not recorded. */
  specialPrepayment: DueSpecialPrepayment | null;
  /** Unpaid Vorauszahlungen of Einkommen- and Gewerbesteuer, for the taxes the user has recorded some for. */
  taxPrepayments: UnpaidTaxPrepayment[];
  /** The Anlage EÜR and Umsatzsteuererklärung of the previous year that have no filing record. */
  annualReturns: UnfiledAnnualReturn[];
  zm: ZmStatus;
};

const URGENCY_RANK: Record<TodoUrgency, number> = { late: 0, due: 1, calm: 2 };

const FOLLOW_UP_URGENCY: Record<FollowUpGroup, TodoUrgency> = { overdue: "late", today: "due", week: "calm" };

const count = (n: number, singular: string, plural: string) => `${n} ${pluralize(n, singular, plural)}`;

function overdueInvoices({ overdue, oldestDaysOverdue }: TodoSources): TodoItem[] {
  if (overdue.count === 0) return [];
  const oldest =
    oldestDaysOverdue === null
      ? ""
      : oldestDaysOverdue < 1
        ? ", die älteste seit heute"
        : `, die älteste seit ${count(oldestDaysOverdue, "Tag", "Tagen")}`;
  return [
    {
      id: "overdue-invoices",
      urgency: "late",
      title: `${count(overdue.count, "Rechnung", "Rechnungen")} ${overdue.count === 1 ? "ist" : "sind"} überfällig`,
      detail: `${centsToEur(overdue.total)} offen${oldest}`,
      action: { kind: "link", label: "Mahnen", href: "/reminders" },
    },
  ];
}

/** Days from today to the due date, negative once it has passed. */
function daysUntilDue(nextDueDate: number, now: number): number {
  return Math.round((nextDueDate - startOfDayUnix(new Date(now * 1000))) / SECONDS_PER_DAY);
}

function dueWhen(nextDueDate: number, daysUntil: number): string {
  if (daysUntil < 0) return `seit ${count(-daysUntil, "Tag", "Tagen")} fällig`;
  return daysUntil === 0 ? "heute fällig" : `am ${formatDate(nextDueDate)} fällig`;
}

function dueTemplates({ dueTemplates: templates, now }: TodoSources): TodoItem[] {
  return templates.map((template) => {
    const daysUntil = daysUntilDue(template.nextDueDate, now);
    return {
      id: `recurring-${template.id}`,
      urgency: daysUntil < 0 ? "late" : "due",
      title: `Serie „${template.name}“ ist ${dueWhen(template.nextDueDate, daysUntil)}`,
      detail: template.customerName,
      action: { kind: "generate", label: "Jetzt erzeugen", recurringId: template.id },
    };
  });
}

function dueExpenseTemplates({ dueExpenseTemplates: templates, now }: TodoSources): TodoItem[] {
  return templates.map((template) => {
    const daysUntil = daysUntilDue(template.nextDueDate, now);
    return {
      id: `recurring-expense-${template.id}`,
      urgency: daysUntil < 0 ? "late" : "due",
      title: `Wiederkehrende Ausgabe „${template.name}“ ist ${dueWhen(template.nextDueDate, daysUntil)}`,
      detail: `${template.vendorName} · ${centsToEur(template.totalCent)}`,
      action: { kind: "generate-expense", label: "Jetzt erzeugen", recurringExpenseId: template.id },
    };
  });
}

function expiringOffers({ expiringOffersCount }: TodoSources): TodoItem[] {
  if (expiringOffersCount === 0) return [];
  return [
    {
      id: "expiring-offers",
      urgency: "due",
      title: `${count(expiringOffersCount, "Angebot läuft", "Angebote laufen")} bald ab`,
      action: { kind: "link", label: "Angebote ansehen", href: "/offers" },
    },
  ];
}

function followUpItems({ followUps }: TodoSources): TodoItem[] {
  return followUps.map((item) => {
    const when =
      item.group === "today"
        ? "Wiedervorlage heute"
        : item.group === "overdue"
          ? `Wiedervorlage war am ${formatDate(item.followUpDate)}`
          : `Wiedervorlage am ${formatDate(item.followUpDate)}`;
    return {
      id: `follow-up-${item.kind}-${item.id}`,
      urgency: FOLLOW_UP_URGENCY[item.group],
      title: item.title,
      detail: `${item.subtitle} · ${when}`,
      action: { kind: "link", label: "Öffnen", href: item.href },
    };
  });
}

function unbilledTime({ unbilled }: TodoSources): TodoItem[] {
  if (unbilled.minutes === 0) return [];
  return [
    {
      id: "unbilled-time",
      urgency: "calm",
      title: `${formatDuration(unbilled.minutes)} Stunden sind noch nicht abgerechnet`,
      detail: `${count(unbilled.projectCount, "Projekt", "Projekte")}, ${centsToEur(unbilled.amountCent)} netto`,
      action: { kind: "link", label: "Abrechnen", href: "/time" },
    },
  ];
}

function invoiceDrafts({ drafts }: TodoSources): TodoItem[] {
  if (drafts.count === 0) return [];
  const withoutRate =
    drafts.unconvertedCount > 0 ? `, ${drafts.unconvertedCount} ohne Wechselkurs nicht in der Summe` : "";
  return [
    {
      id: "invoice-drafts",
      urgency: "calm",
      title: `${count(drafts.count, "Rechnungsentwurf wartet", "Rechnungsentwürfe warten")}`,
      detail: `zusammen ${centsToEur(drafts.total)}${withoutRate}`,
      action: { kind: "link", label: "Ansehen", href: "/invoices" },
    },
  ];
}

function openBankBookings({ openBankBookings: open }: TodoSources): TodoItem[] {
  if (open === 0) return [];
  return [
    {
      id: "open-bank-bookings",
      urgency: "calm",
      title: `${count(open, "Kontoumsatz ist", "Kontoumsätze sind")} noch nicht zugeordnet`,
      detail: "Erst wenn jeder Umsatz zugeordnet ist, sind Einnahmen und Ausgaben vollständig.",
      action: { kind: "link", label: "Zuordnen", href: "/bank-import" },
    },
  ];
}

function inboxReceipts({ inboxReceipts: waiting }: TodoSources): TodoItem[] {
  if (waiting === 0) return [];
  return [
    {
      id: "inbox-receipts",
      urgency: "calm",
      title: `${count(waiting, "Beleg wartet", "Belege warten")} im Eingangsordner`,
      detail: "Erfasse sie als Ausgabe oder sortiere sie aus.",
      action: { kind: "link", label: "Erfassen", href: "/expenses" },
    },
  ];
}

function ustvaLink(label: string, period: VatPeriod): TodoAction {
  return { kind: "link", label, href: `/reports/ustva?year=${period.year}&period=${period.index}` };
}

const RECORD_FILING_HINT = "Schon abgegeben? Dann vermerke die Abgabe in der UStVA.";

/** Voranmeldungen without a filing record: each one coming due, the late ones together when there are several. */
function unfiledVatReturns({ vatReturns, now }: TodoSources): TodoItem[] {
  const today = startOfDayUnix(new Date(now * 1000));
  const late = vatReturns.unfiled.filter((r) => r.dueDate < today);
  const coming = vatReturns.unfiled.filter((r) => r.dueDate >= today);
  const items: TodoItem[] = coming.map(({ period, dueDate }) => ({
    id: `vat-return-${period.year}-${period.index}`,
    urgency: "due",
    title: `UStVA ${vatPeriodLabel(period)} bis ${formatDate(dueDate)} abgeben`,
    detail: RECORD_FILING_HINT,
    action: ustvaLink("Öffnen", period),
  }));
  if (late.length === 1) {
    const [{ period, dueDate }] = late;
    items.push({
      id: `vat-return-${period.year}-${period.index}`,
      urgency: "late",
      title: `UStVA ${vatPeriodLabel(period)} war am ${formatDate(dueDate)} fällig`,
      detail: RECORD_FILING_HINT,
      action: ustvaLink("Öffnen", period),
    });
  } else if (late.length > 1) {
    items.push({
      id: "vat-returns-late",
      urgency: "late",
      title: `${late.length} Voranmeldungen ohne Abgabevermerk`,
      detail: late.map((r) => vatPeriodLabel(r.period)).join(", "),
      action: ustvaLink("Ansehen", late[0].period),
    });
  }
  return items;
}

const CORRECTION_HINT = "Die Werte weichen vom letzten Abgabevermerk ab; eine berichtigte Voranmeldung ist fällig.";

/** Filed Voranmeldungen whose figures changed afterwards: a corrected one is due (§ 153 AO). */
function changedVatReturns({ vatReturns: { changed } }: TodoSources): TodoItem[] {
  if (changed.length === 0) return [];
  if (changed.length === 1) {
    const [period] = changed;
    return [{
      id: `vat-return-changed-${period.year}-${period.index}`,
      urgency: "late",
      title: `UStVA ${vatPeriodLabel(period)} hat sich seit der Abgabe geändert`,
      detail: CORRECTION_HINT,
      action: ustvaLink("Prüfen", period),
    }];
  }
  return [{
    id: "vat-returns-changed",
    urgency: "late",
    title: `${changed.length} abgegebene Voranmeldungen haben sich geändert`,
    detail: `${changed.map(vatPeriodLabel).join(", ")}. ${CORRECTION_HINT}`,
    action: ustvaLink("Prüfen", changed[0]),
  }];
}

/** A filed Anlage EÜR whose figures changed afterwards: the return may need correcting (§ 153 AO). */
function changedEuerFilings({ changedEuerYears }: TodoSources): TodoItem[] {
  return changedEuerYears.map((year) => ({
    id: `euer-changed-${year}`,
    urgency: "late",
    title: `Anlage EÜR ${year} hat sich seit der Abgabe geändert`,
    detail: "Die Werte weichen vom letzten Abgabevermerk ab; prüfe, ob du die Erklärung berichtigen musst.",
    action: { kind: "link", label: "Prüfen", href: `/reports/euer?year=${year}` },
  }));
}

/** The Sondervorauszahlung of a monthly filer with Dauerfristverlängerung, until its Anmeldung is recorded. */
function dueSpecialPrepayment({ specialPrepayment, now }: TodoSources): TodoItem[] {
  if (!specialPrepayment) return [];
  const { year, dueDate } = specialPrepayment;
  const late = dueDate < startOfDayUnix(new Date(now * 1000));
  return [{
    id: `special-prepayment-${year}`,
    urgency: late ? "late" : "due",
    title: late
      ? `Sondervorauszahlung ${year} war am ${formatDate(dueDate)} fällig`
      : `Sondervorauszahlung ${year} bis ${formatDate(dueDate)} anmelden`,
    detail: `Ein Elftel der Vorauszahlungen ${year - 1}, Auflage der Dauerfristverlängerung. Schon angemeldet, auch mit 0 €? Dann vermerke es in der UStVA.`,
    action: { kind: "link", label: "Öffnen", href: `/reports/ustva?year=${year}&period=1` },
  }];
}

/** A Vorauszahlung shows up this many days before its due date. */
const PREPAYMENT_LEAD_DAYS = 14;

const RECORD_PAYMENT_HINT = "Schon gezahlt? Dann erfasse die Zahlung als Vorgang.";

function prepaymentAction(label: string, { tax, year, quarter, expectedCent }: UnpaidTaxPrepayment): TodoAction {
  return {
    kind: "link",
    label,
    href: `/transactions/new?prepayment=${tax}&year=${year}&quarter=${quarter}&amount=${expectedCent}`,
  };
}

/** Vorauszahlungen of taxes the user pays them for: each one coming due, the late ones together when there are several. */
function duePrepayments({ taxPrepayments, now }: TodoSources): TodoItem[] {
  const late = taxPrepayments.filter((p) => daysUntilDue(p.dueDate, now) < 0);
  const coming = taxPrepayments.filter((p) => {
    const daysUntil = daysUntilDue(p.dueDate, now);
    return daysUntil >= 0 && daysUntil <= PREPAYMENT_LEAD_DAYS;
  });
  const items: TodoItem[] = coming.map((p) => ({
    id: `tax-prepayment-${p.tax}-${p.year}-${p.quarter}`,
    urgency: "due",
    title: `${prepaymentLabel(p.tax, p.year, p.quarter)} bis ${formatDate(p.dueDate)} zahlen`,
    detail: `Voraussichtlich ${centsToEur(p.expectedCent)}, wie die letzte. ${RECORD_PAYMENT_HINT}`,
    action: prepaymentAction("Zahlung erfassen", p),
  }));
  if (late.length === 1) {
    const [p] = late;
    items.push({
      id: `tax-prepayment-${p.tax}-${p.year}-${p.quarter}`,
      urgency: "late",
      title: `${prepaymentLabel(p.tax, p.year, p.quarter)}: keine Zahlung erfasst (fällig am ${formatDate(p.dueDate)})`,
      detail: `Voraussichtlich ${centsToEur(p.expectedCent)}, wie die letzte. ${RECORD_PAYMENT_HINT}`,
      action: prepaymentAction("Zahlung erfassen", p),
    });
  } else if (late.length > 1) {
    items.push({
      id: "tax-prepayments-late",
      urgency: "late",
      title: `${late.length} Steuervorauszahlungen ohne erfasste Zahlung`,
      detail: `${late.map((p) => prepaymentLabel(p.tax, p.year, p.quarter)).join(", ")}. ${RECORD_PAYMENT_HINT}`,
      action: prepaymentAction("Zahlung erfassen", late[0]),
    });
  }
  return items;
}

/** The annual returns turn urgent this many days before their due date. */
const ANNUAL_RETURN_SOON_DAYS = 30;

const RECORD_ANNUAL_HINT = "Schon abgegeben? Dann vermerke die Abgabe im Bericht.";
const SAME_DEADLINE_HINT = "Dieselbe Frist gilt für die Einkommensteuererklärung. ";

/**
 * The Anlage EÜR and Umsatzsteuererklärung of the previous year until they are recorded as filed (§ 149 Abs. 2 Satz 1 AO).
 * Zettel does not know whether a Steuerberater files them, with whom a later date applies (§ 149 Abs. 3 AO),
 * so after the date the entry says nothing is recorded and never turns late.
 */
function unfiledAnnualReturns({ annualReturns, now }: TodoSources): TodoItem[] {
  return annualReturns.map(({ kind, year, dueDate }) => {
    const daysUntil = daysUntilDue(dueDate, now);
    const label = kind === "euer" ? "Anlage EÜR" : "Umsatzsteuererklärung";
    const sameDeadline = kind === "euer" ? SAME_DEADLINE_HINT : "";
    const passed = daysUntil < 0;
    return {
      id: `annual-return-${kind}-${year}`,
      urgency: daysUntil <= ANNUAL_RETURN_SOON_DAYS ? "due" : "calm",
      title: passed
        ? `${label} ${year} noch nicht als abgegeben vermerkt`
        : `${label} ${year} bis ${formatDate(dueDate)} abgeben (Frist ohne Steuerberatung)`,
      detail: passed
        ? `${sameDeadline}Die Frist ohne Steuerberatung war der ${formatDate(dueDate)}; mit Steuerberatung gilt ein späterer Termin (§ 149 Abs. 3 AO). ${RECORD_ANNUAL_HINT}`
        : `${sameDeadline}Mit Steuerberatung gilt ein späterer Termin (§ 149 Abs. 3 AO). ${RECORD_ANNUAL_HINT}`,
      action: {
        kind: "link",
        label: "Öffnen",
        href: kind === "euer" ? `/reports/euer?year=${year}` : `/reports/vat-return?year=${year}`,
      },
    };
  });
}

/** A filed Umsatzsteuererklärung whose figures changed afterwards: a corrected one is due (§ 153 AO). */
function changedVatReturnFilings({ changedVatReturnYears }: TodoSources): TodoItem[] {
  return changedVatReturnYears.map((year) => ({
    id: `vat-return-annual-changed-${year}`,
    urgency: "late",
    title: `Umsatzsteuererklärung ${year} hat sich seit der Abgabe geändert`,
    detail: "Die Werte weichen vom letzten Abgabevermerk ab; eine berichtigte Erklärung ist fällig.",
    action: { kind: "link", label: "Prüfen", href: `/reports/vat-return?year=${year}` },
  }));
}

function zmLink(label: string, period: ZmPeriod): TodoAction {
  return { kind: "link", label, href: `/reports/zm?year=${period.year}&month=${period.lastMonth}` };
}

const RECORD_ZM_HINT = "Schon abgegeben? Dann vermerke die Abgabe auf der Seite der ZM.";

/** Zusammenfassende Meldungen without a filing record: each one coming due, the late ones together. */
function unfiledZm({ zm, now }: TodoSources): TodoItem[] {
  const today = startOfDayUnix(new Date(now * 1000));
  const late = zm.unfiled.filter((r) => r.dueDate < today);
  const coming = zm.unfiled.filter((r) => r.dueDate >= today);
  const items: TodoItem[] = coming.map(({ period, dueDate }) => ({
    id: `zm-${period.year}-${period.lastMonth}`,
    urgency: "due",
    title: `ZM ${zmPeriodLabel(period)} bis ${formatDate(dueDate)} abgeben`,
    detail: RECORD_ZM_HINT,
    action: zmLink("Öffnen", period),
  }));
  if (late.length === 1) {
    const [{ period, dueDate }] = late;
    items.push({
      id: `zm-${period.year}-${period.lastMonth}`,
      urgency: "late",
      title: `ZM ${zmPeriodLabel(period)} war am ${formatDate(dueDate)} fällig`,
      detail: RECORD_ZM_HINT,
      action: zmLink("Öffnen", period),
    });
  } else if (late.length > 1) {
    items.push({
      id: "zm-late",
      urgency: "late",
      title: `${late.length} Zusammenfassende Meldungen ohne Abgabevermerk`,
      detail: late.map((r) => zmPeriodLabel(r.period)).join(", "),
      action: zmLink("Ansehen", late[0].period),
    });
  }
  return items;
}

/** Filed Zusammenfassende Meldungen whose lines changed afterwards: a correction is due within a month (§ 18a Abs. 10 UStG). */
function changedZm({ zm: { changed } }: TodoSources): TodoItem[] {
  if (changed.length === 0) return [];
  const detail = "Die Meldezeilen weichen vom letzten Abgabevermerk ab; berichtige die ZM innerhalb eines Monats.";
  if (changed.length === 1) {
    const [period] = changed;
    return [{
      id: `zm-changed-${period.year}-${period.lastMonth}`,
      urgency: "late",
      title: `ZM ${zmPeriodLabel(period)} hat sich seit der Abgabe geändert`,
      detail,
      action: zmLink("Prüfen", period),
    }];
  }
  return [{
    id: "zm-changed",
    urgency: "late",
    title: `${changed.length} abgegebene Zusammenfassende Meldungen haben sich geändert`,
    detail: `${changed.map(zmPeriodLabel).join(", ")}. ${detail}`,
    action: zmLink("Prüfen", changed[0]),
  }];
}

const TAX_SETTINGS_HREF = "/settings/tax";

/** The one limit that matters most right now; a switch is recorded in the tax settings. */
function kleinunternehmerLimit({ kleinunternehmer: turnover }: TodoSources): TodoItem[] {
  if (!turnover) return [];
  const { year, currentYearCent, priorYearCent } = turnover;
  const received = `${centsToEur(currentYearCent)} netto eingenommen`;
  const recordSwitch: TodoAction = { kind: "link", label: "Wechsel erfassen", href: TAX_SETTINGS_HREF };
  const show: TodoAction = { kind: "link", label: "Ansehen", href: TAX_SETTINGS_HREF };

  if (limitState(priorYearCent, PRIOR_YEAR_LIMIT_CENT) === "exceeded") {
    return [{
      id: "kleinunternehmer-limit",
      urgency: "late",
      title: `Umsatz ${year - 1} über ${PRIOR_YEAR_LIMIT_LABEL}: seit 1. Januar gilt die Regelbesteuerung`,
      detail: `${centsToEur(priorYearCent)} im Vorjahr. Rechnungen ab dem 1.1.${year} weisen Umsatzsteuer aus.`,
      action: recordSwitch,
    }];
  }
  const current = limitState(currentYearCent, CURRENT_YEAR_LIMIT_CENT);
  if (current === "exceeded") {
    return [{
      id: "kleinunternehmer-limit",
      urgency: "late",
      title: `Umsatz ${year} über ${CURRENT_YEAR_LIMIT_LABEL}: die Kleinunternehmerregelung ist beendet`,
      detail: `${received}. Ab dem Umsatz, mit dem die Grenze überschritten wurde, gilt die Regelbesteuerung.`,
      action: recordSwitch,
    }];
  }
  if (current === "near") {
    return [{
      id: "kleinunternehmer-limit",
      urgency: "due",
      title: `Umsatz ${year} bei ${percentOfLimit(currentYearCent, CURRENT_YEAR_LIMIT_CENT)} % der Grenze von ${CURRENT_YEAR_LIMIT_LABEL}`,
      detail: `${received}. Mit dem Umsatz, der die Grenze überschreitet, endet die Regelung sofort.`,
      action: show,
    }];
  }
  if (limitState(currentYearCent, PRIOR_YEAR_LIMIT_CENT) === "exceeded") {
    return [{
      id: "kleinunternehmer-limit",
      urgency: "calm",
      title: `Umsatz ${year} über ${PRIOR_YEAR_LIMIT_LABEL}: ab 1.1.${year + 1} gilt die Regelbesteuerung`,
      detail: `${received}. Im Gründungsjahr gilt die Grenze von ${PRIOR_YEAR_LIMIT_LABEL} schon für das laufende Jahr.`,
      action: show,
    }];
  }
  return [];
}

/** What needs doing, most urgent first; only what exists, so an empty list means nothing to do. */
export function buildTodoItems(sources: TodoSources): TodoItem[] {
  return [
    ...overdueInvoices(sources),
    ...changedVatReturns(sources),
    ...changedEuerFilings(sources),
    ...changedVatReturnFilings(sources),
    ...changedZm(sources),
    ...unfiledVatReturns(sources),
    ...unfiledZm(sources),
    ...dueSpecialPrepayment(sources),
    ...duePrepayments(sources),
    ...unfiledAnnualReturns(sources),
    ...kleinunternehmerLimit(sources),
    ...dueTemplates(sources),
    ...dueExpenseTemplates(sources),
    ...expiringOffers(sources),
    ...followUpItems(sources),
    ...unbilledTime(sources),
    ...invoiceDrafts(sources),
    ...openBankBookings(sources),
    ...inboxReceipts(sources),
  ].sort((a, b) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]);
}
