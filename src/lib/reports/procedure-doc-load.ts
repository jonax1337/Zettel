/**
 * Reads what the Verfahrensdokumentation can state about this installation: settings, Kleinunternehmer
 * periods, the documents root and which optional features have data. Read-only.
 */
import { host } from "$lib/host";
import { select } from "$lib/db/client";
import { listKleinunternehmerPeriods } from "$lib/db/kleinunternehmer";
import { loadSettings } from "$lib/db/queries";
import type { Settings } from "$lib/db/schema";
import { version as appVersion } from "../../../package.json";
import { buildProcedureDoc, type FeatureKey, type FeatureUsage, type ProcedureDocFacts } from "./procedure-doc";

/** One count per feature; a feature with several tables sums them. */
const USAGE_COUNTS: Record<FeatureKey, string> = {
  offers: "SELECT COUNT(*) FROM offers",
  reminders: "SELECT COUNT(*) FROM reminders",
  recurringInvoices: "SELECT COUNT(*) FROM recurring_invoices",
  timeEntries: "SELECT COUNT(*) FROM time_entries",
  foreignCurrency: "SELECT COUNT(*) FROM invoices WHERE currency <> 'EUR'",
  bankTransactions: "SELECT COUNT(*) FROM bank_transactions",
  bankStatements: "SELECT COUNT(*) FROM bank_statements",
  expenseDiscounts: "SELECT COUNT(*) FROM expense_discounts",
  recurringExpenses: "SELECT COUNT(*) FROM recurring_expenses",
  transactions: "SELECT COUNT(*) FROM transactions",
  flatRates: "SELECT COUNT(*) FROM flat_rates",
  assets: "SELECT COUNT(*) FROM assets",
  filings:
    "(SELECT COUNT(*) FROM vat_filings) + (SELECT COUNT(*) FROM annual_filings) + (SELECT COUNT(*) FROM zm_filings)",
};

async function loadFeatureUsage(): Promise<FeatureUsage> {
  const keys = Object.keys(USAGE_COUNTS) as FeatureKey[];
  const columns = keys.map((key) => "(" + USAGE_COUNTS[key] + ") AS " + key).join(", ");
  const [counts] = await select<FeatureUsage>("SELECT " + columns);
  return counts;
}

async function loadDocumentsRoot(): Promise<string | null> {
  try {
    return await host.call("get_documents_root");
  } catch (e) {
    console.error("Resolving the documents root failed", e);
    return null;
  }
}

/** Facts of a real installation: unlike the template, every one is known. */
export type LoadedProcedureDocFacts = ProcedureDocFacts & { settings: Settings; usage: FeatureUsage };

/** `sandbox`: whether the open data set is the sandbox, which the device knows (`isSandboxActive`). */
export async function loadProcedureDocFacts(generatedAt: Date, sandbox: boolean): Promise<LoadedProcedureDocFacts> {
  const [settings, kleinunternehmerPeriods, usage, documentsRoot] = await Promise.all([
    loadSettings(),
    listKleinunternehmerPeriods(),
    loadFeatureUsage(),
    loadDocumentsRoot(),
  ]);
  return { generatedAt, appVersion, settings, kleinunternehmerPeriods, documentsRoot, usage, sandbox };
}

export async function loadProcedureDoc(generatedAt: Date, sandbox: boolean): Promise<string> {
  return buildProcedureDoc(await loadProcedureDocFacts(generatedAt, sandbox));
}
