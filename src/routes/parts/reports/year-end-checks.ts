import { describeStatementIssue } from "$lib/bank/statement-check";
import type { YearEndFacts } from "$lib/reports/year-end";
import { vatPeriodLabel } from "$lib/reports/vat-period";
import { zmPeriodLabel } from "$lib/reports/zm";
import type { StatusTable } from "$lib/ui/status-meta";
import { formatDate } from "$lib/utils/date";
import { centsToEur } from "$lib/utils/money";
import { pluralize } from "../entity/format";

/** done: nothing left; open: to settle before filing; note: worth knowing, nothing to do. */
export type YearEndCheckState = "done" | "open" | "note";

export const CHECK_STATE: StatusTable<YearEndCheckState> = {
  done: { label: "Erledigt", variant: "paid" },
  open: { label: "Offen", variant: "open" },
  note: { label: "Hinweis", variant: "calm" },
};

export type YearEndCheck = {
  id: string;
  state: YearEndCheckState;
  title: string;
  detail?: string;
  link?: { label: string; href: string };
};

const count = (n: number, singular: string, plural: string) => `${n} ${pluralize(n, singular, plural)}`;

function bankCheck({ bank, year }: YearEndFacts): YearEndCheck {
  const link = { label: "Bank-Abgleich", href: "/bank-import" };
  if (bank.total === 0) {
    return {
      id: "bank",
      state: "open",
      title: `Keine Kontoumsätze für ${year} eingelesen`,
      detail: "Lies die Auszüge des ganzen Jahres ein: Erst dann zeigt sich, ob jede Zahlung als Beleg oder Vorgang erfasst ist.",
      link,
    };
  }
  if (bank.open > 0) {
    return {
      id: "bank",
      state: "open",
      title: `${count(bank.open, "Kontoumsatz ist", "Kontoumsätze sind")} nicht zugeordnet`,
      detail: "Ordne jeden einer Rechnung, Ausgabe oder einem Vorgang zu oder markiere ihn als „kein Betriebsvorgang“.",
      link,
    };
  }
  return {
    id: "bank",
    state: "done",
    title: "Alle Kontoumsätze zugeordnet",
    detail: `${count(bank.total, "Kontoumsatz", "Kontoumsätze")} im Jahr`,
  };
}

/**
 * The Saldenprüfung: gaps and inconsistencies between the statements of the year are to be settled;
 * an account with bookings but no statement balances cannot be checked, and bookings dated outside
 * every statement are not covered by a balance. Both are only hints.
 */
function statementsCheck({ bankStatements, year }: YearEndFacts): YearEndCheck[] {
  const link = { label: "Bank-Abgleich", href: "/bank-import" };
  const several = bankStatements.length > 1;
  const issues = bankStatements.flatMap(({ account, issues }) =>
    issues.map((issue) => (several ? `${account.name}: ` : "") + describeStatementIssue(issue)),
  );
  const unchecked = bankStatements.filter((entry) => entry.bookingCount > 0 && entry.statements.length === 0);
  const uncovered = bankStatements
    .filter((entry) => entry.statements.length > 0)
    .reduce((total, entry) => total + entry.uncoveredBookingCount, 0);
  const checks: YearEndCheck[] = [];
  if (issues.length > 0) {
    const [first, ...rest] = issues;
    checks.push({
      id: "statements",
      state: "open",
      title: `${count(issues.length, "Auffälligkeit", "Auffälligkeiten")} in den Kontoauszügen von ${year}`,
      detail: rest.length > 0 ? `${first} (und ${rest.length} weitere)` : first,
      link,
    });
  }
  if (unchecked.length > 0) {
    checks.push({
      id: "statements-missing",
      state: "note",
      title: `Keine Kontoauszug-Salden für ${unchecked.map(({ account }) => account.name).join(", ")}`,
      detail: "Ohne Salden zeigt sich nicht, ob ein Auszug fehlt. Lies den Auszug als CAMT.053- oder MT940-Datei ein.",
      link,
    });
  }
  if (issues.length === 0 && unchecked.length === 0 && bankStatements.some((entry) => entry.statements.length > 0)) {
    const statementCount = bankStatements.reduce((total, entry) => total + entry.statements.length, 0);
    checks.push({
      id: "statements",
      state: "done",
      title: "Salden der Kontoauszüge stimmig",
      detail: `${count(statementCount, "Auszug", "Auszüge")} geprüft`,
    });
  }
  if (uncovered > 0) {
    checks.push({
      id: "statements-uncovered",
      state: "note",
      title: `${count(uncovered, "Umsatz", "Umsätze")} ohne Kontoauszug-Saldo`,
      detail: "Sie liegen außerhalb der eingelesenen Auszüge. Lies den Auszug dazu als CAMT.053- oder MT940-Datei ein.",
      link,
    });
  }
  return checks;
}

function draftsCheck({ invoiceDrafts, expenseDrafts, year }: YearEndFacts): YearEndCheck {
  if (invoiceDrafts + expenseDrafts === 0) return { id: "drafts", state: "done", title: `Keine Entwürfe aus ${year}` };
  const parts = [
    invoiceDrafts > 0 ? count(invoiceDrafts, "Rechnungsentwurf", "Rechnungsentwürfe") : null,
    expenseDrafts > 0 ? count(expenseDrafts, "Ausgabenentwurf", "Ausgabenentwürfe") : null,
  ].filter((part) => part !== null);
  return {
    id: "drafts",
    state: "open",
    title: `${parts.join(" und ")} aus ${year}`,
    detail: "Entwürfe zählen nirgends. Stelle sie aus, erfasse sie oder verwirf sie.",
    link: invoiceDrafts > 0 ? { label: "Rechnungen", href: "/invoices" } : { label: "Ausgaben", href: "/expenses" },
  };
}

function documentsCheck({ expensesWithoutDocument }: YearEndFacts): YearEndCheck {
  if (expensesWithoutDocument === 0) return { id: "documents", state: "done", title: "Jede Ausgabe hat einen Beleg" };
  return {
    id: "documents",
    state: "open",
    title: `${count(expensesWithoutDocument, "Ausgabe", "Ausgaben")} ohne Beleg`,
    detail: "Jede Ausgabe braucht einen Beleg. Hänge die Rechnung an, damit sie im Archiv liegt.",
    link: { label: "Ausgaben", href: "/expenses" },
  };
}

/** Only a hint: the tax authority expects a Beleg for business income and expenses, but Zettel cannot tell which Vorgang had none. */
function transactionDocumentsNote({ transactionsWithoutDocument: missing, year }: YearEndFacts): YearEndCheck[] {
  if (missing === 0) return [];
  return [
    {
      id: "transaction-documents",
      state: "note",
      title: `${count(missing, "Vorgang", "Vorgänge")} aus ${year} ohne Beleg`,
      detail: "Gemeint sind sonstige Einnahmen und Ausgaben. Hänge den Kassenbon oder die Quittung an; Privatbewegungen und Steuerzahlungen brauchen keinen.",
      link: { label: "Vorgänge", href: "/transactions" },
    },
  ];
}

function unpaidNote({ unpaidInvoices, unpaidExpenses, year }: YearEndFacts): YearEndCheck[] {
  if (unpaidInvoices + unpaidExpenses === 0) return [];
  const parts = [
    unpaidInvoices > 0 ? count(unpaidInvoices, "Rechnung", "Rechnungen") : null,
    unpaidExpenses > 0 ? count(unpaidExpenses, "Ausgabe", "Ausgaben") : null,
  ].filter((part) => part !== null);
  return [
    {
      id: "unpaid",
      state: "note",
      title: `${parts.join(" und ")} aus ${year} noch offen`,
      detail: "Sie zählen in der Anlage EÜR erst im Jahr, in dem sie bezahlt werden.",
    },
  ];
}

function vatReturnsCheck({ vatReturns, year }: YearEndFacts): YearEndCheck {
  const link = { label: "UStVA", href: `/reports/ustva?year=${year}` };
  const { unfiled, changed } = vatReturns;
  if (changed.length > 0) {
    return {
      id: "vat-returns",
      state: "open",
      title: `${count(changed.length, "abgegebene Voranmeldung hat", "abgegebene Voranmeldungen haben")} sich geändert`,
      detail: `${changed.map(vatPeriodLabel).join(", ")}: Gib berichtigte Voranmeldungen ab und vermerke sie.`,
      link,
    };
  }
  if (unfiled.length > 0) {
    return {
      id: "vat-returns",
      state: "open",
      title: `${count(unfiled.length, "Voranmeldung", "Voranmeldungen")} ohne Abgabevermerk`,
      detail: unfiled.map((r) => vatPeriodLabel(r.period)).join(", "),
      link,
    };
  }
  return { id: "vat-returns", state: "done", title: "Keine Voranmeldung offen" };
}

/** Only a year with intra-EU sales has Zusammenfassende Meldungen, so the others get no check. */
function zmCheck({ zm, year }: YearEndFacts): YearEndCheck[] {
  const { unfiled, changed, filed } = zm;
  if (unfiled.length + changed.length + filed.length === 0) return [];
  const link = { label: "ZM", href: `/reports/zm?year=${year}` };
  if (changed.length > 0) {
    return [{
      id: "zm",
      state: "open",
      title: `${count(changed.length, "abgegebene ZM hat", "abgegebene ZM haben")} sich geändert`,
      detail: `${changed.map(zmPeriodLabel).join(", ")}: Berichtige sie und vermerke die Berichtigung.`,
      link,
    }];
  }
  if (unfiled.length > 0) {
    return [{
      id: "zm",
      state: "open",
      title: `${count(unfiled.length, "Zusammenfassende Meldung", "Zusammenfassende Meldungen")} ohne Abgabevermerk`,
      detail: unfiled.map((r) => zmPeriodLabel(r.period)).join(", "),
      link,
    }];
  }
  return [{ id: "zm", state: "done", title: "Keine Zusammenfassende Meldung offen" }];
}

function euerWarningsCheck({ euer, year }: YearEndFacts): YearEndCheck {
  if (euer.warnings.length === 0) return { id: "euer-warnings", state: "done", title: "Anlage EÜR ohne Hinweise" };
  const [first, ...rest] = euer.warnings;
  return {
    id: "euer-warnings",
    state: "open",
    title: `Anlage EÜR: ${count(euer.warnings.length, "Hinweis", "Hinweise")}`,
    detail: rest.length > 0 ? `${first} (und ${rest.length} weitere)` : first,
    link: { label: "Anlage EÜR", href: `/reports/euer?year=${year}` },
  };
}

function euerFilingCheck({ filings, changedSinceFiling, year }: YearEndFacts, currentYear: number): YearEndCheck {
  const link = { label: "Anlage EÜR", href: `/reports/euer?year=${year}` };
  const last = filings.at(-1);
  if (year >= currentYear) {
    return { id: "euer-filing", state: "note", title: "Die Anlage EÜR gibst du nach dem Jahresende ab" };
  }
  if (!last) {
    return {
      id: "euer-filing",
      state: "open",
      title: `Anlage EÜR ${year} abgeben und vermerken`,
      detail: "Wenn oben alles erledigt ist: Werte in Mein ELSTER eintragen oder der Steuerberatung geben, dann die Abgabe vermerken.",
      link,
    };
  }
  if (changedSinceFiling) {
    return {
      id: "euer-filing",
      state: "open",
      title: "Anlage EÜR hat sich seit der Abgabe geändert",
      detail: `Abgegeben am ${formatDate(last.filedAt)}. Prüfe, ob du die Erklärung berichtigen musst.`,
      link,
    };
  }
  return { id: "euer-filing", state: "done", title: `Anlage EÜR am ${formatDate(last.filedAt)} abgegeben` };
}

/** Kleinunternehmer for the whole year without tax on purchases file none, so they get no check. */
function vatAnnualReturnCheck(facts: YearEndFacts, currentYear: number): YearEndCheck[] {
  const { vatAnnualReturn: ret, vatAnnualFilings: filings, vatAnnualChangedSinceFiling: changed, year } = facts;
  if (ret.kind === "none" && filings.length === 0) return [];
  const id = "vat-annual-return";
  const link = { label: "USt-Erklärung", href: `/reports/vat-return?year=${year}` };
  const last = filings.at(-1);
  if (year >= currentYear) {
    return [{ id, state: "note", title: "Die Umsatzsteuererklärung gibst du nach dem Jahresende ab" }];
  }
  if (!last) {
    const balance =
      ret.kind === "return"
        ? `${ret.balanceCent < 0 ? "Erstattung" : "Abschlusszahlung"} nach den Voranmeldungen: ${centsToEur(Math.abs(ret.balanceCent))}. `
        : "";
    return [{
      id,
      state: "open",
      title: `Umsatzsteuererklärung ${year} abgeben und vermerken`,
      detail: `${balance}Werte in Mein ELSTER eintragen oder der Steuerberatung geben, dann die Abgabe vermerken.`,
      link,
    }];
  }
  if (changed) {
    return [{
      id,
      state: "open",
      title: "Umsatzsteuererklärung hat sich seit der Abgabe geändert",
      detail: `Abgegeben am ${formatDate(last.filedAt)}. Gib eine berichtigte Erklärung ab.`,
      link,
    }];
  }
  return [{ id, state: "done", title: `Umsatzsteuererklärung am ${formatDate(last.filedAt)} abgegeben` }];
}

/** The year-end checks in the order of the work: books complete, then the returns. */
export function yearEndChecks(facts: YearEndFacts, currentYear: number): YearEndCheck[] {
  return [
    bankCheck(facts),
    ...statementsCheck(facts),
    draftsCheck(facts),
    documentsCheck(facts),
    ...transactionDocumentsNote(facts),
    ...unpaidNote(facts),
    vatReturnsCheck(facts),
    ...zmCheck(facts),
    euerWarningsCheck(facts),
    euerFilingCheck(facts, currentYear),
    ...vatAnnualReturnCheck(facts, currentYear),
  ];
}
