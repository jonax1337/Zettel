import { invoke } from "@tauri-apps/api/core";
import type { Booking } from "$lib/bank/match";
import type { ParsedStatement } from "$lib/bank/statement-check";
import type { SidecarErrorInfo } from "./types";

export type BankParseResult = {
  success: true;
  format: "camt" | "mt940";
  bookings: Booking[];
  /** Balances of the statements in the file; none for CAMT.052/.054 reports and notifications. */
  statements: ParsedStatement[];
};

export type BankParseError = {
  success: false;
  error: SidecarErrorInfo;
};

export async function parseBankStatement(
  path: string,
  format: "auto" | "camt" | "mt940" = "auto",
): Promise<BankParseResult | BankParseError> {
  return invoke<BankParseResult | BankParseError>("parse_bank_statement", { path, format });
}
