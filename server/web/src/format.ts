import { formatDateTime as formatUnixDateTime } from "$lib/utils/date";

const KILOBYTE = 1024;
const MEGABYTE = KILOBYTE ** 2;
const GIGABYTE = KILOBYTE ** 3;
const SECOND_MS = 1000;
const MINUTE_S = 60;
const HOUR_S = 60 * MINUTE_S;
const DAY_S = 24 * HOUR_S;

const decimal = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1, minimumFractionDigits: 0 });

/** Sizes as the server words them: gigabytes with one decimal, megabytes and kilobytes whole. */
export function formatBytes(bytes: number): string {
  if (bytes >= GIGABYTE) return `${decimal.format(Math.round((bytes / GIGABYTE) * 10) / 10)} GB`;
  if (bytes >= MEGABYTE) return `${Math.round(bytes / MEGABYTE)} MB`;
  if (bytes >= KILOBYTE) return `${Math.round(bytes / KILOBYTE)} KB`;
  return `${bytes} B`;
}

const timeOnly = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });

export const formatDateTime = (iso: string): string => formatUnixDateTime(Date.parse(iso) / SECOND_MS);
export const formatTime = (iso: string): string => timeOnly.format(new Date(iso));

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "30 Sekunden", "1 Minute", "2 Stunden": the wait a refusal names, rounded up so that it is never too short. */
export function durationText(seconds: number): string {
  if (seconds < MINUTE_S) return plural(Math.max(1, Math.ceil(seconds)), "Sekunde", "Sekunden");
  if (seconds < HOUR_S) return plural(Math.ceil(seconds / MINUTE_S), "Minute", "Minuten");
  return plural(Math.ceil(seconds / HOUR_S), "Stunde", "Stunden");
}

/** "Gerade eben", "vor 5 Minuten", "vor 2 Stunden", "vor 3 Tagen". */
export function relativeTime(iso: string, now: Date): string {
  const seconds = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / SECOND_MS));
  if (seconds < MINUTE_S) return "gerade eben";
  if (seconds < HOUR_S) return `vor ${plural(Math.floor(seconds / MINUTE_S), "Minute", "Minuten")}`;
  if (seconds < DAY_S) return `vor ${plural(Math.floor(seconds / HOUR_S), "Stunde", "Stunden")}`;
  return `vor ${plural(Math.floor(seconds / DAY_S), "Tag", "Tagen")}`;
}

/** How long the server has run: the two largest units, "3 Tage 4 Std.", "4 Std. 12 Min.", "12 Min.". */
export function uptimeText(startedAt: string, now: Date): string {
  const seconds = Math.max(0, Math.floor((now.getTime() - new Date(startedAt).getTime()) / SECOND_MS));
  const days = Math.floor(seconds / DAY_S);
  const hours = Math.floor((seconds % DAY_S) / HOUR_S);
  const minutes = Math.floor((seconds % HOUR_S) / MINUTE_S);
  if (days > 0) return `${plural(days, "Tag", "Tage")} ${hours} Std.`;
  if (hours > 0) return `${hours} Std. ${minutes} Min.`;
  return `${minutes} Min.`;
}

/** The time left until `expiresAt` as "9:41", or null once it has passed. */
export function countdown(expiresAt: string, now: Date): string | null {
  const left = Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / SECOND_MS);
  if (left <= 0) return null;
  const seconds = String(left % MINUTE_S).padStart(2, "0");
  return `${Math.floor(left / MINUTE_S)}:${seconds}`;
}
