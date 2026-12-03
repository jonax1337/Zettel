import { describe, expect, it } from "vitest";
import type { FollowUpItem } from "$lib/dashboard/queries";
import type { UnfiledAnnualReturn } from "$lib/reports/annual-return-status";
import type { VatPeriod } from "$lib/reports/vat-period";
import type { UnpaidTaxPrepayment } from "$lib/tax/prepayments";
import type { ZmPeriod } from "$lib/reports/zm";
import { toUnix } from "$lib/utils/date";
import { centsToEur } from "$lib/utils/money";
import { buildTodoItems, type TodoSources } from "./todo";

const NOW = toUnix(new Date(2026, 10, 27, 12));
const midnight = (month: number, day: number) => toUnix(new Date(2026, month - 1, day));

const NOTHING: TodoSources = {
  now: NOW,
  overdue: { count: 0, total: 0 },
  oldestDaysOverdue: null,
  dueTemplates: [],
  dueExpenseTemplates: [],
  expiringOffersCount: 0,
  followUps: [],
  drafts: { count: 0, total: 0, unconvertedCount: 0 },
  unbilled: { minutes: 0, amountCent: 0, projectCount: 0 },
  kleinunternehmer: null,
  openBankBookings: 0,
  inboxReceipts: 0,
  vatReturns: { unfiled: [], changed: [] },
  changedEuerYears: [],
  changedVatReturnYears: [],
  specialPrepayment: null,
  taxPrepayments: [],
  annualReturns: [],
  zm: { unfiled: [], changed: [], filed: [] },
};

const todo = (overrides: Partial<TodoSources>) => buildTodoItems({ ...NOTHING, ...overrides });
const followUp = (overrides: Partial<FollowUpItem>): FollowUpItem => ({
  kind: "customer",
  id: 1,
  title: "Acme GmbH",
  subtitle: "K-0001",
  followUpDate: midnight(11, 27),
  href: "/customers/1",
  group: "today",
  ...overrides,
});

describe("buildTodoItems", () => {
  it("has nothing to list when there is nothing to do", () => {
    expect(todo({})).toEqual([]);
  });

  describe("Kleinunternehmer limits", () => {
    const turnover = (currentYearCent: number, priorYearCent = 0) => ({ year: 2026, currentYearCent, priorYearCent });
    const limitItem = (currentYearCent: number, priorYearCent = 0) =>
      todo({ kleinunternehmer: turnover(currentYearCent, priorYearCent) });

    it("stays quiet up to 25.000 € and below 80 % of 100.000 €", () => {
      expect(limitItem(2_500_000)).toEqual([]);
      expect(limitItem(1_000_000, 2_500_000)).toEqual([]);
    });

    it("announces the Regelbesteuerung for next year above 25.000 €, with the founding-year rule", () => {
      const [item] = limitItem(2_500_001);
      expect(item).toMatchObject({ urgency: "calm", title: "Umsatz 2026 über 25.000 €: ab 1.1.2027 gilt die Regelbesteuerung" });
      expect(item.detail).toContain("Gründungsjahr");
    });

    it("warns from 80 % of 100.000 € and leads to the tax settings", () => {
      const [item] = limitItem(8_000_000);
      expect(item).toMatchObject({
        urgency: "due",
        title: "Umsatz 2026 bei 80 % der Grenze von 100.000 €",
        action: { kind: "link", label: "Ansehen", href: "/settings/tax" },
      });
    });

    it("still counts exactly 100.000 € as within the limit", () => {
      expect(limitItem(10_000_000)[0]).toMatchObject({ urgency: "due", title: "Umsatz 2026 bei 100 % der Grenze von 100.000 €" });
    });

    it("asks to record the switch once 100.000 € are exceeded", () => {
      expect(limitItem(10_000_001)[0]).toMatchObject({
        urgency: "late",
        title: "Umsatz 2026 über 100.000 €: die Kleinunternehmerregelung ist beendet",
        action: { kind: "link", label: "Wechsel erfassen", href: "/settings/tax" },
      });
    });

    it("puts a previous year above 25.000 € first: the status already ended on 1 January", () => {
      const items = limitItem(9_000_000, 2_500_001);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        urgency: "late",
        title: "Umsatz 2025 über 25.000 €: seit 1. Januar gilt die Regelbesteuerung",
      });
    });
  });

  it("words overdue invoices with sum and age of the oldest, and leads to the reminders", () => {
    const [item] = todo({ overdue: { count: 3, total: 208_150 }, oldestDaysOverdue: 34 });

    expect(item).toMatchObject({
      urgency: "late",
      title: "3 Rechnungen sind überfällig",
      action: { kind: "link", label: "Mahnen", href: "/reminders" },
    });
    expect(item.detail).toMatch(/^2\.081,50\s€ offen, die älteste seit 34 Tagen$/);
  });

  it("speaks of one invoice in the singular and of a fresh one as overdue since today", () => {
    const [item] = todo({ overdue: { count: 1, total: 1_000 }, oldestDaysOverdue: 0 });

    expect(item.title).toBe("1 Rechnung ist überfällig");
    expect(item.detail).toMatch(/, die älteste seit heute$/);
  });

  it("offers to generate each due template, late when its day has passed", () => {
    const items = todo({
      dueTemplates: [
        { id: 7, name: "Support", customerName: "Nordlicht", nextDueDate: midnight(11, 24) },
        { id: 8, name: "Hosting", customerName: "Atelier Blau", nextDueDate: midnight(11, 27) },
        { id: 9, name: "Pflege", customerName: "Grünwerk", nextDueDate: midnight(12, 4) },
      ],
    });

    expect(items.map((i) => [i.urgency, i.title])).toEqual([
      ["late", "Serie „Support“ ist seit 3 Tagen fällig"],
      ["due", "Serie „Hosting“ ist heute fällig"],
      ["due", "Serie „Pflege“ ist am 4.12.2026 fällig"],
    ]);
    expect(items[0].action).toEqual({ kind: "generate", label: "Jetzt erzeugen", recurringId: 7 });
  });

  it("offers to generate each due recurring expense, apart from the series and with its own id", () => {
    const items = todo({
      dueTemplates: [{ id: 7, name: "Support", customerName: "Nordlicht", nextDueDate: midnight(11, 27) }],
      dueExpenseTemplates: [
        { id: 7, name: "Büromiete", vendorName: "Vermieter GmbH", totalCent: 85_000, nextDueDate: midnight(11, 24) },
        { id: 8, name: "Hosting", vendorName: "Host AG", totalCent: 1_190, nextDueDate: midnight(12, 4) },
      ],
    });

    expect(items.map((i) => [i.id, i.urgency, i.title])).toEqual([
      ["recurring-expense-7", "late", "Wiederkehrende Ausgabe „Büromiete“ ist seit 3 Tagen fällig"],
      ["recurring-7", "due", "Serie „Support“ ist heute fällig"],
      ["recurring-expense-8", "due", "Wiederkehrende Ausgabe „Hosting“ ist am 4.12.2026 fällig"],
    ]);
    expect(items[0].detail).toMatch(/^Vermieter GmbH · 850,00\s€$/);
    expect(items[0].action).toEqual({ kind: "generate-expense", label: "Jetzt erzeugen", recurringExpenseId: 7 });
  });

  it("words expiring offers in singular and plural", () => {
    expect(todo({ expiringOffersCount: 1 })[0].title).toBe("1 Angebot läuft bald ab");
    expect(todo({ expiringOffersCount: 2 })[0].title).toBe("2 Angebote laufen bald ab");
  });

  it("keeps one row per follow-up with its link and rates it by its group", () => {
    const items = todo({
      followUps: [
        followUp({ id: 1, group: "overdue", followUpDate: midnight(11, 20) }),
        followUp({ id: 2, kind: "invoice", title: "RE-2026-0004", subtitle: "Atelier Blau", href: "/invoices/2", group: "week", followUpDate: midnight(12, 1) }),
      ],
    });

    expect(items.map((i) => [i.urgency, i.title, i.detail, i.action])).toEqual([
      ["late", "Acme GmbH", "K-0001 · Wiedervorlage war am 20.11.2026", { kind: "link", label: "Öffnen", href: "/customers/1" }],
      ["calm", "RE-2026-0004", "Atelier Blau · Wiedervorlage am 1.12.2026", { kind: "link", label: "Öffnen", href: "/invoices/2" }],
    ]);
  });

  it("reports unbilled time with hours, projects and net amount", () => {
    const [item] = todo({ unbilled: { minutes: 390, amountCent: 61_750, projectCount: 2 } });

    expect(item).toMatchObject({ urgency: "calm", title: "6:30 Stunden sind noch nicht abgerechnet", action: { href: "/time" } });
    expect(item.detail).toMatch(/^2 Projekte, 617,50\s€ netto$/);
  });

  it("reports drafts, and names drafts that lack an exchange rate", () => {
    const [item] = todo({ drafts: { count: 2, total: 118_603, unconvertedCount: 1 } });

    expect(item.title).toBe("2 Rechnungsentwürfe warten");
    expect(item.detail).toMatch(/^zusammen 1\.186,03\s€, 1 ohne Wechselkurs nicht in der Summe$/);
  });

  it("asks to assign open bank bookings and leads to the bank page", () => {
    const [item] = todo({ openBankBookings: 3 });

    expect(item).toMatchObject({
      title: "3 Kontoumsätze sind noch nicht zugeordnet",
      action: { kind: "link", href: "/bank-import" },
    });
    expect(todo({ openBankBookings: 1 })[0].title).toBe("1 Kontoumsatz ist noch nicht zugeordnet");
  });

  it("asks to capture receipts waiting in the Eingang folder", () => {
    const [item] = todo({ inboxReceipts: 2 });

    expect(item).toMatchObject({
      title: "2 Belege warten im Eingangsordner",
      urgency: "calm",
      action: { kind: "link", href: "/expenses" },
    });
    expect(todo({ inboxReceipts: 1 })[0].title).toBe("1 Beleg wartet im Eingangsordner");
  });

  it("orders by urgency and keeps the order within one urgency", () => {
    const items = todo({
      drafts: { count: 1, total: 100, unconvertedCount: 0 },
      expiringOffersCount: 1,
      overdue: { count: 1, total: 100 },
      oldestDaysOverdue: 3,
      followUps: [followUp({ group: "today" })],
    });

    expect(items.map((i) => i.id)).toEqual([
      "overdue-invoices",
      "expiring-offers",
      "follow-up-customer-1",
      "invoice-drafts",
    ]);
  });

  describe("Voranmeldungen", () => {
    const quarter = (index: number, year = 2026): VatPeriod => ({ year, kind: "quarter", index });
    const october: VatPeriod = { year: 2026, kind: "month", index: 10 };
    const unfiled = (...returns: { period: VatPeriod; dueDate: number }[]) => todo({ vatReturns: { unfiled: returns, changed: [] } });

    it("lists one coming due with its date and opens its period", () => {
      const [item] = unfiled({ period: october, dueDate: midnight(11, 27) });
      expect(item).toMatchObject({
        urgency: "due",
        title: "UStVA Oktober 2026 bis 27.11.2026 abgeben",
        action: { kind: "link", label: "Öffnen", href: "/reports/ustva?year=2026&period=10" },
      });
    });

    it("calls a single missed one late", () => {
      const [item] = unfiled({ period: october, dueDate: midnight(11, 10) });
      expect(item).toMatchObject({ urgency: "late", title: "UStVA Oktober 2026 war am 10.11.2026 fällig" });
      expect(item.detail).toContain("vermerke die Abgabe");
    });

    it("puts several missed ones into one item that starts at the oldest", () => {
      const items = unfiled(
        { period: quarter(1), dueDate: midnight(4, 10) },
        { period: quarter(2), dueDate: midnight(7, 10) },
        { period: quarter(3), dueDate: midnight(10, 12) },
      );
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        urgency: "late",
        title: "3 Voranmeldungen ohne Abgabevermerk",
        detail: "Q1 2026, Q2 2026, Q3 2026",
        action: { href: "/reports/ustva?year=2026&period=1" },
      });
    });

    it("asks for a corrected Voranmeldung when filed figures changed", () => {
      const [item] = todo({ vatReturns: { unfiled: [], changed: [quarter(2)] } });
      expect(item).toMatchObject({
        urgency: "late",
        title: "UStVA Q2 2026 hat sich seit der Abgabe geändert",
        action: { label: "Prüfen", href: "/reports/ustva?year=2026&period=2" },
      });
      expect(item.detail).toContain("berichtigte Voranmeldung");
    });

    it("puts several changed ones into one item", () => {
      const items = todo({ vatReturns: { unfiled: [], changed: [quarter(1), quarter(2)] } });
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ urgency: "late", title: "2 abgegebene Voranmeldungen haben sich geändert" });
      expect(items[0].detail).toMatch(/^Q1 2026, Q2 2026\./);
    });
  });

  describe("filed Umsatzsteuererklärung", () => {
    it("names each year whose figures changed after the filing and opens it", () => {
      const [item] = todo({ changedVatReturnYears: [2025] });
      expect(item).toMatchObject({
        urgency: "late",
        title: "Umsatzsteuererklärung 2025 hat sich seit der Abgabe geändert",
        action: { kind: "link", label: "Prüfen", href: "/reports/vat-return?year=2025" },
      });
    });
  });

  describe("Sondervorauszahlung", () => {
    it("asks for the Anmeldung until its date and opens the UStVA of the year", () => {
      const [item] = todo({ specialPrepayment: { year: 2026, dueDate: midnight(12, 10) } });
      expect(item).toMatchObject({
        urgency: "due",
        title: "Sondervorauszahlung 2026 bis 10.12.2026 anmelden",
        action: { kind: "link", label: "Öffnen", href: "/reports/ustva?year=2026&period=1" },
      });
      expect(item.detail).toContain("Ein Elftel der Vorauszahlungen 2025");
    });

    it("calls it late after its date", () => {
      const [item] = todo({ specialPrepayment: { year: 2026, dueDate: midnight(2, 10) } });
      expect(item).toMatchObject({ urgency: "late", title: "Sondervorauszahlung 2026 war am 10.2.2026 fällig" });
    });
  });

  describe("filed Anlage EÜR", () => {
    it("names each year whose figures changed after the filing and opens it", () => {
      const items = todo({ changedEuerYears: [2024, 2025] });
      expect(items.map((item) => [item.urgency, item.title, item.action])).toEqual([
        ["late", "Anlage EÜR 2024 hat sich seit der Abgabe geändert", { kind: "link", label: "Prüfen", href: "/reports/euer?year=2024" }],
        ["late", "Anlage EÜR 2025 hat sich seit der Abgabe geändert", { kind: "link", label: "Prüfen", href: "/reports/euer?year=2025" }],
      ]);
    });
  });
});

describe("Zusammenfassende Meldungen", () => {
  const q3: ZmPeriod = { year: 2026, firstMonth: 7, lastMonth: 9 };
  const zmTodo = (zm: Partial<TodoSources["zm"]>) => todo({ zm: { unfiled: [], changed: [], filed: [], ...zm } });

  it("lists one coming due and opens its period by its last month", () => {
    const [item] = zmTodo({ unfiled: [{ period: q3, dueDate: midnight(11, 27) }] });
    expect(item).toMatchObject({
      urgency: "due",
      title: "ZM Q3 2026 bis 27.11.2026 abgeben",
      action: { kind: "link", label: "Öffnen", href: "/reports/zm?year=2026&month=9" },
    });
  });

  it("calls a missed one late and gathers several", () => {
    const [single] = zmTodo({ unfiled: [{ period: q3, dueDate: midnight(10, 26) }] });
    expect(single).toMatchObject({ urgency: "late", title: "ZM Q3 2026 war am 26.10.2026 fällig" });

    const months = [7, 8].map((m): ZmPeriod => ({ year: 2026, firstMonth: m, lastMonth: m }));
    const items = zmTodo({ unfiled: months.map((period, i) => ({ period, dueDate: midnight(8 + i, 25) })) });
    expect(items).toEqual([
      expect.objectContaining({
        urgency: "late",
        title: "2 Zusammenfassende Meldungen ohne Abgabevermerk",
        detail: "Juli 2026, August 2026",
      }),
    ]);
  });

  it("asks for a correction when the filed lines changed", () => {
    const [item] = zmTodo({ changed: [q3] });
    expect(item).toMatchObject({
      urgency: "late",
      title: "ZM Q3 2026 hat sich seit der Abgabe geändert",
      action: { label: "Prüfen", href: "/reports/zm?year=2026&month=9" },
    });
    expect(item.detail).toContain("innerhalb eines Monats");
  });

  describe("Steuervorauszahlungen", () => {
    const prepayment = (dueDate: number, quarter = 4): UnpaidTaxPrepayment => ({
      tax: "income_tax",
      year: 2026,
      quarter,
      dueDate,
      expectedCent: 123_400,
    });

    it("shows one coming due within 14 days, with the amount of the last one and a prefilled Vorgang", () => {
      const [item] = todo({ taxPrepayments: [prepayment(midnight(12, 10))] });
      expect(item).toMatchObject({
        urgency: "due",
        title: "ESt-Vorauszahlung 4. Quartal 2026 bis 10.12.2026 zahlen",
        action: {
          kind: "link",
          label: "Zahlung erfassen",
          href: "/transactions/new?prepayment=income_tax&year=2026&quarter=4&amount=123400",
        },
      });
      expect(item.detail).toContain(`Voraussichtlich ${centsToEur(123_400)}`);
    });

    it("shows it from 14 days before its date, not earlier, and on the day itself", () => {
      expect(todo({ taxPrepayments: [prepayment(midnight(12, 11))] })).toHaveLength(1); // in 14 days
      expect(todo({ taxPrepayments: [prepayment(midnight(12, 12))] })).toEqual([]); // in 15 days
      expect(todo({ taxPrepayments: [prepayment(midnight(11, 27))] })[0]).toMatchObject({ urgency: "due" });
    });

    it("says no payment is recorded the day after its date", () => {
      const [item] = todo({ taxPrepayments: [prepayment(midnight(11, 26), 3)] });
      expect(item).toMatchObject({
        urgency: "late",
        title: "ESt-Vorauszahlung 3. Quartal 2026: keine Zahlung erfasst (fällig am 26.11.2026)",
      });
      expect(item.detail).toContain("Schon gezahlt?");
    });

    it("puts several without a recorded payment into one item that opens the oldest", () => {
      const items = todo({ taxPrepayments: [prepayment(midnight(6, 10), 2), prepayment(midnight(9, 10), 3)] });
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        urgency: "late",
        title: "2 Steuervorauszahlungen ohne erfasste Zahlung",
        action: { href: "/transactions/new?prepayment=income_tax&year=2026&quarter=2&amount=123400" },
      });
      expect(items[0].detail).toContain("ESt-Vorauszahlung 2. Quartal 2026, ESt-Vorauszahlung 3. Quartal 2026");
    });

    it("stays quiet when nothing is unpaid", () => {
      expect(todo({ taxPrepayments: [] })).toEqual([]);
    });
  });

  describe("annual returns", () => {
    const euer = (dueDate: number): UnfiledAnnualReturn => ({ kind: "euer", year: 2025, dueDate });

    it("asks for the Anlage EÜR with its date and the note on Steuerberatung, calm while it is far away, and opens the report", () => {
      const [item] = todo({ annualReturns: [euer(midnight(12, 31))] });
      expect(item).toMatchObject({
        urgency: "calm",
        title: "Anlage EÜR 2025 bis 31.12.2026 abgeben (Frist ohne Steuerberatung)",
        action: { kind: "link", label: "Öffnen", href: "/reports/euer?year=2025" },
      });
      expect(item.detail).toContain("Dieselbe Frist gilt für die Einkommensteuererklärung.");
      expect(item.detail).toContain("§ 149 Abs. 3 AO");
    });

    it("turns urgent within 30 days of the date", () => {
      expect(todo({ annualReturns: [euer(midnight(12, 27))] })[0].urgency).toBe("due"); // in 30 days
      expect(todo({ annualReturns: [euer(midnight(12, 28))] })[0].urgency).toBe("calm"); // in 31 days
    });

    it("never turns late: after the date it says nothing is recorded and names both deadlines", () => {
      const [item] = todo({ annualReturns: [euer(midnight(11, 26))] });
      expect(item).toMatchObject({ urgency: "due", title: "Anlage EÜR 2025 noch nicht als abgegeben vermerkt" });
      expect(item.detail).toContain("Die Frist ohne Steuerberatung war der 26.11.2026");
      expect(item.detail).toContain("mit Steuerberatung gilt ein späterer Termin (§ 149 Abs. 3 AO)");
      expect(item.detail).toContain("vermerke die Abgabe");
    });

    it("asks for the Umsatzsteuererklärung separately, the same way, and opens its report", () => {
      const items = todo({ annualReturns: [euer(midnight(11, 26)), { kind: "vat_return", year: 2025, dueDate: midnight(11, 26) }] });
      expect(items.map((i) => i.title)).toEqual([
        "Anlage EÜR 2025 noch nicht als abgegeben vermerkt",
        "Umsatzsteuererklärung 2025 noch nicht als abgegeben vermerkt",
      ]);
      expect(items[1]).toMatchObject({ urgency: "due", action: { href: "/reports/vat-return?year=2025" } });
      expect(items[1].detail).not.toContain("Einkommensteuererklärung");
      expect(todo({ annualReturns: [{ kind: "vat_return", year: 2025, dueDate: midnight(12, 31) }] })[0].title).toBe(
        "Umsatzsteuererklärung 2025 bis 31.12.2026 abgeben (Frist ohne Steuerberatung)",
      );
    });
  });

});
