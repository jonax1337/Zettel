/**
 * What the Zettel Server reports when data changes (plan 5.10): coarse areas of the data set, never a
 * record or a value. A connected desktop app reloads what it shows of an area when another device
 * changed it. `inbox` is the Eingang folder, the others are tables of the database
 * (`server/src/changes.ts` assigns each table its topic).
 */
export const CHANGE_TOPICS = [
  "invoices",
  "offers",
  "customers",
  "expenses",
  "time",
  "bank",
  "transactions",
  "tax",
  "catalog",
  "settings",
  "inbox",
] as const;

export type ChangeTopic = (typeof CHANGE_TOPICS)[number];
