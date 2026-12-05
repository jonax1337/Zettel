import { host } from "$lib/host";

/** The ECB reference rate for one euro in `currency`, as the decimal text the ECB publishes. */
export function fetchEcbExchangeRate(currency: string): Promise<string> {
  return host.call("fetch_ecb_exchange_rate", { currency });
}
