import { formatDate, fromIsoDate } from "$lib/utils/date";
import { pluralize } from "../entity/format";

const MISSING_DATE = "—";

/** Bank statements carry ISO dates; the UI shows them the German way. */
export function formatBookingDate(isoDate: string): string {
  return isoDate ? formatDate(fromIsoDate(isoDate)) : MISSING_DATE;
}

/** The file name without its folders, for either path separator. */
export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** "5 Buchungen vom 02.11.2026 bis 26.11.2026"; the dates are the bookings' value dates. */
export function statementSummary(bookings: { valutaDate: string }[]): string {
  const count = `${bookings.length} ${pluralize(bookings.length, "Buchung", "Buchungen")}`;
  const dates = bookings.map((b) => b.valutaDate).filter(Boolean).sort();
  if (dates.length === 0) return count;
  const [first, last] = [dates[0], dates[dates.length - 1]];
  return first === last
    ? `${count} vom ${formatBookingDate(first)}`
    : `${count} vom ${formatBookingDate(first)} bis ${formatBookingDate(last)}`;
}
