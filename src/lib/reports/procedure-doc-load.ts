/**
 * Reads what the Verfahrensdokumentation can state about this installation: settings, Kleinunternehmer
 * periods, the documents root and which optional features have data. Read-only.
 */
import { invoke } from "@tauri-apps/api/core";
import { select } from "$lib/db/client";
import { listKleinunternehmerPeriods } from "$lib/db/kleinunternehmer";
import { loadSettings } from "$lib/db/queries";
import { version as appVersion } from "../../../package.json";
import { buildProcedureDoc, type FeatureKey, type FeatureUsage, type ProcedureDocFacts } from "./procedure-doc";

/** One count per feature; a feature with several tables sums them. */
const USAGE_COUNTS: Record<FeatureKey, string> = {
  offers: "SELECT COUNT(*) FROM offers",
  reminders: "SELECT COUNT(*) FROM reminders",
  recurringInvoices: "SELECT COUNT(*) FROM recurring_invoices",
  timeEntries: "SELECT COUNT(*) FROM time_entries",
  foreignCurrency:
    "(SELECT COUNT(*) FROM invoices WHERE currency <> 'EUR') + (SELECT COUNT(*) FROM expenses WHERE currency <> 'EUR')",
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
    return await invoke<string>("get_documents_root");
  } catch (e) {
    console.error("Resolving the documents root failed", e);
    return null;
  }
}

export async function loadProcedureDocFacts(generatedAt: Date): Promise<ProcedureDocFacts> {
  const [settings, kleinunternehmerPeriods, usage, documentsRoot] = await Promise.all([
    loadSettings(),
    listKleinunternehmerPeriods(),
    loadFeatureUsage(),
    loadDocumentsRoot(),
  ]);
  return { generatedAt, appVersion, settings, kleinunternehmerPeriods, documentsRoot, usage };
}

export async function loadProcedureDoc(generatedAt: Date): Promise<string> {
  return buildProcedureDoc(await loadProcedureDocFacts(generatedAt));
}
