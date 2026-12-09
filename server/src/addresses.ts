/**
 * The origin of an address devices are to use: https, no path. `what` names it in the messages (the option
 * or the setting it came from). The apps put /api/v1/… right behind it; a path would silently be dropped.
 */
export function httpsOrigin(value: string, what: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Ungültige ${what}: ${value}`);
  }
  if (url.protocol !== "https:") throw new Error(`${what} muss mit https:// beginnen: ${value}`);
  if (url.pathname !== "/" || url.search || url.hash) throw new Error(`${what} ohne Pfad angeben: ${value}`);
  return url.origin;
}

/**
 * How likely an IPv4 address is the one devices reach the server on: home and office networks first,
 * link-local (169.254.x.x, a VPN adapter without DHCP, for instance) never.
 */
function rank(address: string): number {
  if (address.startsWith("169.254.")) return -1;
  if (address.startsWith("192.168.")) return 3;
  if (address.startsWith("10.")) return 2;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 1;
  return 0;
}

/**
 * The best guess among this machine's network addresses for the pairing link when the server listens
 * on all of them. Only a guess (virtual adapters of Hyper-V, WSL or Docker look like any other
 * network), so the server logs all candidates and `--public-url` overrides it.
 */
export function guessNetworkAddress(addresses: string[]): string | undefined {
  let best: string | undefined;
  for (const address of addresses) if (rank(address) >= 0 && (best === undefined || rank(address) > rank(best))) best = address;
  return best;
}
