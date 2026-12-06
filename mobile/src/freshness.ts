import { formatDateTime } from "$lib/utils/date";

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How old the shown data is: "Stand: vor 5 Minuten", after a day the time it came from the server. */
export function freshnessText(fetchedAt: number, now: number): string {
  const age = Math.max(0, now - fetchedAt);
  if (age < MINUTE) return "Stand: gerade eben";
  if (age < HOUR) {
    const minutes = Math.floor(age / MINUTE);
    return `Stand: vor ${minutes} ${minutes === 1 ? "Minute" : "Minuten"}`;
  }
  if (age < DAY) {
    const hours = Math.floor(age / HOUR);
    return `Stand: vor ${hours} ${hours === 1 ? "Stunde" : "Stunden"}`;
  }
  return `Stand: ${formatDateTime(fetchedAt)}`;
}
