import { BlockList, isIP } from "node:net";

/** Plan 3.7: loopback, private, link-local, CGNAT (Tailscale) and unique-local ranges; their IPv4-mapped forms are matched by the IPv4 rules. */
const ADMIN_RANGES = new BlockList();
for (const [network, prefix] of [
  ["127.0.0.0", 8],
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["169.254.0.0", 16],
  ["100.64.0.0", 10],
] as const)
  ADMIN_RANGES.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::1", 128],
  ["fe80::", 10],
  ["fc00::", 7],
] as const)
  ADMIN_RANGES.addSubnet(network, prefix, "ipv6");

/**
 * Whether a client at `address` may reach the administration. Anything that is not an IP address ("unbekannt",
 * an address with a port, garbage) is refused. `fromAnywhere` is `--admin-from-anywhere`.
 */
export function mayAdministerFrom(address: string, fromAnywhere: boolean): boolean {
  if (fromAnywhere) return true;
  // A zone ("fe80::1%eth0") names the interface, not the address; only an IPv6 address has one.
  const zoneAt = address.indexOf("%");
  const bare = zoneAt < 0 ? address : address.slice(0, zoneAt);
  const family = isIP(bare);
  if (family === 0 || (zoneAt >= 0 && (family !== 6 || zoneAt === address.length - 1))) return false;
  return ADMIN_RANGES.check(bare, family === 4 ? "ipv4" : "ipv6");
}
