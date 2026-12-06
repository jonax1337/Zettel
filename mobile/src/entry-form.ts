import { MAX_ENTRY_MINUTES, parseDuration } from "$lib/time/duration";

const SECONDS_PER_MINUTE = 60;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** As the server allows (`MAX_DESCRIPTION_LENGTH` in `server/src/mobile-write.ts`). */
export const MAX_DESCRIPTION_LENGTH = 2000;

export type EntryFields = { projectId: number | null; date: string; duration: string; description: string };

/** The timing an entry has now: a duration, or the clock range of a stopped timer. */
export type Timing = { minutes: number | null; startedAt: number | null; endedAt: number | null };

export type EntryErrors = Partial<Record<keyof EntryFields, string>>;

export type CheckedEntry = { projectId: number; date: string; description: string; timing: Timing };

/** Whole minutes of a clock range, at least one; as `elapsed_minutes` in `timer.rs`. */
export function rangeMinutes(startedAt: number, endedAt: number): number {
  return Math.max(1, Math.round(Math.max(0, endedAt - startedAt) / SECONDS_PER_MINUTE));
}

export function minutesOf(timing: Timing): number {
  if (timing.minutes !== null) return timing.minutes;
  if (timing.startedAt !== null && timing.endedAt !== null) return rangeMinutes(timing.startedAt, timing.endedAt);
  return 0;
}

/**
 * Checks the form. A clock range stays as long as day and duration are unchanged; otherwise the
 * entry becomes a duration, since the server takes a range only within its day.
 */
export function checkEntry(
  fields: EntryFields,
  kept?: { date: string; timing: Timing },
): { errors: EntryErrors } | { entry: CheckedEntry } {
  const errors: EntryErrors = {};
  if (fields.projectId === null) errors.projectId = "Bitte ein Projekt wählen.";
  if (!ISO_DAY.test(fields.date)) errors.date = "Bitte ein Datum wählen.";
  const minutes = parseDuration(fields.duration);
  if (minutes === null || minutes < 1) errors.duration = "Bitte eine Dauer wie 1:30 oder 1,5 angeben.";
  else if (minutes > MAX_ENTRY_MINUTES) errors.duration = "Ein Eintrag dauert höchstens 24 Stunden.";
  if (fields.description.length > MAX_DESCRIPTION_LENGTH) errors.description = "Höchstens 2000 Zeichen.";
  if (Object.keys(errors).length > 0 || fields.projectId === null || minutes === null) return { errors };

  const keepsRange =
    kept !== undefined &&
    kept.timing.startedAt !== null &&
    kept.date === fields.date &&
    minutesOf(kept.timing) === minutes;
  const timing = keepsRange ? kept.timing : { minutes, startedAt: null, endedAt: null };
  return { entry: { projectId: fields.projectId, date: fields.date, description: fields.description.trim(), timing } };
}
