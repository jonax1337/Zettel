import { formatDate, nowUnix, startOfDayUnix } from "$lib/utils/date";
import { execute, select } from "./client";

/**
 * Kleinunternehmer status (§ 19 UStG) over time. Reports take the status at a
 * document's date from here; `settings.is_kleinunternehmer` is the current
 * status, kept equal to the latest period by triggers (migration 0033).
 */
export type KleinunternehmerPeriod = {
  id: number;
  /** Local midnight, unix seconds; {@link FROM_THE_BEGINNING} for the first period. */
  validFrom: number;
  isKleinunternehmer: boolean;
};

export const FROM_THE_BEGINNING = 0;

type PeriodRow = { id: number; valid_from: number; is_kleinunternehmer: number };

/** Oldest first. */
export async function listKleinunternehmerPeriods(): Promise<KleinunternehmerPeriod[]> {
  const rows = await select<PeriodRow>(
    "SELECT id, valid_from, is_kleinunternehmer FROM kleinunternehmer_periods ORDER BY valid_from",
  );
  return rows.map((r) => ({ id: r.id, validFrom: r.valid_from, isKleinunternehmer: r.is_kleinunternehmer === 1 }));
}

/** SQL expression that is 1 when the Kleinunternehmer status applies at the unix date `dateSql`, else 0. */
export function kleinunternehmerAtSql(dateSql: string): string {
  return `(SELECT kp.is_kleinunternehmer FROM kleinunternehmer_periods kp
           WHERE kp.valid_from <= ${dateSql} ORDER BY kp.valid_from DESC LIMIT 1)`;
}

/** The period in force at `date`; `periods` oldest first. */
function periodAt(periods: KleinunternehmerPeriod[], date: number): KleinunternehmerPeriod | undefined {
  return periods.filter((p) => p.validFrom <= date).at(-1);
}

export function isKleinunternehmerAt(periods: KleinunternehmerPeriod[], date: number): boolean {
  return periodAt(periods, date)?.isKleinunternehmer ?? false;
}

/** True when the Kleinunternehmer status applies on every day of [from, to] (unix seconds, inclusive). */
export function isKleinunternehmerThroughout(periods: KleinunternehmerPeriod[], from: number, to: number): boolean {
  const changesInside = periods.filter((p) => p.validFrom > from && p.validFrom <= to);
  return isKleinunternehmerAt(periods, from) && changesInside.every((p) => p.isKleinunternehmer);
}

/** True when the Kleinunternehmer status applies on no day of [from, to] (unix seconds, inclusive). */
export function isRegularThroughout(periods: KleinunternehmerPeriod[], from: number, to: number): boolean {
  const changesInside = periods.filter((p) => p.validFrom > from && p.validFrom <= to);
  return !isKleinunternehmerAt(periods, from) && changesInside.every((p) => !p.isKleinunternehmer);
}

/** Why a change of status from `validFrom` cannot be recorded, or null when it can. */
export function statusChangeError(
  periods: KleinunternehmerPeriod[],
  validFrom: number,
  today: number,
): string | null {
  if (!Number.isFinite(validFrom) || validFrom <= FROM_THE_BEGINNING) return "Bitte ein Datum wählen.";
  if (validFrom > today) return "Ein Wechsel lässt sich erst ab seinem Datum erfassen, nicht im Voraus.";
  const latest = periods.at(-1);
  if (latest && validFrom <= latest.validFrom) {
    return `Der Wechsel muss nach dem letzten erfassten Wechsel am ${formatDate(latest.validFrom)} liegen.`;
  }
  return null;
}

/** Records a switch of the status (Kleinunternehmer ↔ Regelbesteuerung) from `validFrom` on. */
export async function recordKleinunternehmerChange(validFrom: number): Promise<void> {
  const periods = await listKleinunternehmerPeriods();
  const error = statusChangeError(periods, validFrom, startOfDayUnix(new Date(nowUnix() * 1000)));
  if (error) throw new Error(error);
  const switchesTo = !(periods.at(-1)?.isKleinunternehmer ?? false);
  await execute("INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (?, ?)", [
    validFrom,
    switchesTo ? 1 : 0,
  ]);
}

/** Takes back the latest recorded switch; the status from the beginning stays. */
export async function removeLatestKleinunternehmerChange(): Promise<void> {
  await execute(
    `DELETE FROM kleinunternehmer_periods
     WHERE valid_from > ? AND valid_from = (SELECT MAX(valid_from) FROM kleinunternehmer_periods)`,
    [FROM_THE_BEGINNING],
  );
}

/**
 * The status from the beginning, as chosen in the onboarding. Once there are
 * documents it would rewrite the years they belong to, so it is then left
 * alone and false is returned; a switch is recorded with a date instead.
 */
export async function setInitialKleinunternehmerStatus(isKleinunternehmer: boolean): Promise<boolean> {
  const result = await execute(
    `UPDATE kleinunternehmer_periods SET is_kleinunternehmer = ?
     WHERE valid_from = ? AND NOT EXISTS (SELECT 1 FROM invoices) AND NOT EXISTS (SELECT 1 FROM expenses)`,
    [isKleinunternehmer ? 1 : 0, FROM_THE_BEGINNING],
  );
  return result.rowsAffected > 0;
}

/** Invoices dated from `validFrom` on that carry a different status than `isKleinunternehmer`. */
export type InvoicesWithOldStatus = {
  issued: number;
  /** Drafts keep the status they were created with, also when they are issued later. */
  drafts: number;
};

export async function countInvoicesWithOldStatus(
  validFrom: number,
  isKleinunternehmer: boolean,
): Promise<InvoicesWithOldStatus> {
  const rows = await select<{ issued: number; drafts: number }>(
    `SELECT COALESCE(SUM(status IN ('sent','partial','paid')), 0) AS issued,
            COALESCE(SUM(status = 'draft'), 0) AS drafts
     FROM invoices WHERE issue_date >= ? AND is_kleinunternehmer != ?`,
    [validFrom, isKleinunternehmer ? 1 : 0],
  );
  return { issued: rows[0]?.issued ?? 0, drafts: rows[0]?.drafts ?? 0 };
}
