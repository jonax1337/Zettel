/**
 * The core: the modules of `src/lib` that read or write the database or touch the files of the data
 * set (through `host.call`), plus those that only combine such modules into one call (loading a
 * report, rendering a document). Locally the app calls them directly; connected, the generated
 * wrappers send each call to the server, which builds its call table from this same list (phase 5a).
 *
 * A wrapper replaces the import of a core module from any module outside this list: routes,
 * components, the device part and helpers such as `mail/send.ts`. Core modules call each other
 * directly. What a wrapper sends is decided by the export's type (`core/exports.ts`): every function
 * returning a Promise; synchronous exports and values stay local and must get by without the database.
 *
 * `core/manifest.test.ts` enforces the boundary: every module with database or host access is listed,
 * and nothing a core module loads at runtime touches the device, the interface or browser globals.
 * Paths are relative to `src/lib`, without extension, sorted.
 */
export const CORE_MODULES = [
  "dashboard/kleinunternehmer-turnover",
  "dashboard/overview-queries",
  "dashboard/queries",
  "dashboard/tax",
  "db/annual-filings",
  "db/assets",
  "db/audit",
  "db/bank",
  "db/bank-statements",
  "db/catalog",
  "db/client-ops",
  "db/customer-overview",
  "db/danger",
  "db/database-copy",
  "db/doc-queries",
  "db/eric-filings",
  "db/expense-categories",
  "db/expense-discounts",
  "db/expense-payments",
  "db/expenses",
  "db/flat-rates",
  "db/invoice-payments",
  "db/invoices",
  "db/kleinunternehmer",
  "db/numbering",
  "db/offers",
  "db/project-overview",
  "db/projects",
  "db/queries",
  "db/recurring",
  "db/recurring-expenses",
  "db/references",
  "db/reminders",
  "db/restricted-expenses",
  "db/seals",
  "db/search",
  "db/snapshots",
  "db/time-billing",
  "db/time-entries",
  "db/transactions",
  "db/vat-filings",
  "db/vendor-overview",
  "db/zm-filings",
  "documents",
  "exchange-rate",
  "export/gdpdu/load",
  "inbox",
  "reference-years/reference-year",
  "reports/annual-return-status",
  "reports/audit-export",
  "reports/euer-filing",
  "reports/euer-load",
  "reports/procedure-doc-load",
  "reports/tax-prepayment-status",
  "reports/ustva",
  "reports/ustva-cash",
  "reports/vat-annual",
  "reports/vat-return-status",
  "reports/vat-special-prepayment",
  "reports/year-archive",
  "reports/year-end",
  "reports/zm",
  "reports/zm-status",
  "sidecar/bank",
  "sidecar/extract",
  "sidecar/invoice",
  "sidecar/offer",
  "sidecar/payload",
  "sidecar/pdf-preview",
  "sidecar/preview",
  "sidecar/reminder",
  "sidecar/render-document",
  "sidecar/shown-document",
  "utils/auto-backup",
  "utils/backup",
  "validator",
] as const;

export type CoreModule = (typeof CORE_MODULES)[number];

/**
 * Modules that call the core and export async functions but stay outside it, with the reason.
 * A new module of that kind has to be placed in one of the two lists.
 */
export const NOT_CORE: Record<string, string> = {
  "elster/eric-pending": "Records the sends ERiC made on this device; the sends and their protocols are kept on the device until then.",
  "mail/send": "Hands the message to the mail program of the device and reports through toasts.",
  "overdue-count.svelte": "Counter state of the sidebar.",
  "utils/company-guard": "Navigates and reports through toasts.",
};

/**
 * Sent exports a connected app must not send, with the reason. The server's call table leaves them
 * out (`server/src/core-table.ts`), and once connected their wrappers refuse them (`core/transport.ts`).
 */
export const LOCAL_ONLY_EXPORTS: Record<string, string> = {
  "db/database-copy.writeDatabaseCopy": "Copies the database of a local tenant to a path of this device; a connected app has no tenants.",
};

/**
 * Seams the core reaches the outside world through. The server replaces them (a driver on
 * `node:sqlite`, `zettel-host`); the window runs them on Tauri.
 */
export const CORE_SEAMS = ["db/client", "host"] as const;
