/** Checks of the values a device sends; a wrong one ends the request with 400. */
import { fromIsoDate, toIsoDate } from "$lib/utils/date";
import { error, HttpError } from "./reply";

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

export const badRequest = (message: string) => new HttpError(error(400, "BAD_REQUEST", message));

/** A calendar day `YYYY-MM-DD` as local midnight, Unix seconds. */
export function calendarDay(value: unknown, name: string): number {
  if (typeof value !== "string" || !CALENDAR_DAY.test(value) || toIsoDate(fromIsoDate(value)) !== value) {
    throw badRequest(`${name} muss ein Kalendertag im Format JJJJ-MM-TT sein.`);
  }
  return fromIsoDate(value);
}

/** The id of a row: a positive whole number. */
export function rowId(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw badRequest(`${name} muss eine positive ganze Zahl sein.`);
  return value;
}

/** A point in time in Unix seconds. */
export function unixSeconds(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw badRequest(`${name} muss ein Zeitpunkt in Unix-Sekunden sein.`);
  return value;
}

/** Text of at most `maxLength` characters. */
export function text(value: unknown, name: string, maxLength: number): string {
  if (typeof value !== "string" || value.length > maxLength) throw badRequest(`${name} muss ein Text mit höchstens ${maxLength} Zeichen sein.`);
  return value;
}
