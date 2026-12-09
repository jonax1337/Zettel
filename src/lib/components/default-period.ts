/**
 * The period the overview and the reports open with, remembered per computer in `localStorage`
 * (the settings table is a fixed-schema singleton). Kept apart from `$lib/dashboard/period`, which
 * the core uses and which must not touch browser storage.
 */
import {
  MONTHS_PER_QUARTER,
  periodCustom,
  periodForMonth,
  periodForQuarter,
  periodForYear,
  type Period,
  type PeriodType,
  type Quarter,
} from "$lib/dashboard/period";

function currentDefaultPeriod(): Period {
  return periodForYear(new Date().getFullYear());
}

const STORAGE_KEY = "dashboard_period_default";

type StoredPeriod = {
  type: PeriodType;
  year?: number;
  quarter?: Quarter;
  month?: number;
  start?: number;
  end?: number;
};

function periodFromStored(stored: StoredPeriod, now: Date): Period | null {
  const year = stored.year ?? now.getFullYear();
  switch (stored.type) {
    case "year":
      return periodForYear(year);
    case "quarter":
      return periodForQuarter(year, stored.quarter ?? 1);
    case "month":
      return periodForMonth(year, stored.month ?? now.getMonth() + 1);
    case "custom":
      return stored.start && stored.end ? periodCustom(stored.start, stored.end) : null;
  }
}

function storedFromPeriod(p: Period): StoredPeriod {
  const first = new Date(p.start * 1000);
  const year = first.getFullYear();
  switch (p.type) {
    case "year":
      return { type: "year", year };
    case "quarter":
      return {
        type: "quarter",
        year,
        quarter: (Math.floor(first.getMonth() / MONTHS_PER_QUARTER) + 1) as Quarter,
      };
    case "month":
      return { type: "month", year, month: first.getMonth() + 1 };
    case "custom":
      return { type: "custom", start: p.start, end: p.end };
  }
}

/** Falls back to the current year when storage is unavailable or holds garbage. */
export function loadDefaultPeriod(): Period {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const period = periodFromStored(JSON.parse(raw) as StoredPeriod, new Date());
      if (period) return period;
    }
  } catch {
    // Storage blocked or JSON corrupt: the default below is the documented fallback.
  }
  return currentDefaultPeriod();
}

export function saveDefaultPeriod(p: Period): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(storedFromPeriod(p)));
  } catch {
    // Storage blocked: the choice just doesn't persist across sessions.
  }
}
