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

/** The eight 16-bit groups of an IPv6 address (`::` filled in, a trailing IPv4 part turned into two groups). */
function ipv6Groups(address: string): number[] {
  let text = address;
  const embedded = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (embedded) {
    const [a, b, c, d] = embedded.slice(1).map(Number);
    text = `${text.slice(0, embedded.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split("::");
  const front = head === "" ? [] : head.split(":");
  const back = tail === undefined || tail === "" ? [] : tail.split(":");
  const gap = tail === undefined ? 0 : 8 - front.length - back.length;
  return [...front, ...Array<string>(gap).fill("0"), ...back].map((group) => parseInt(group, 16));
}

/**
 * The key failed attempts are counted under (plan 3.5, wiring note 5): an IPv4 address as it is, an IPv4-mapped IPv6
 * address as its IPv4 address, any other IPv6 address by its /64, since one host owns a whole /64 and would otherwise
 * have as many attempts as it has addresses.
 */
export function limiterKey(address: string): string {
  const zoneAt = address.indexOf("%");
  const bare = zoneAt < 0 ? address : address.slice(0, zoneAt);
  if (isIP(bare) !== 6) return address;
  const groups = ipv6Groups(bare);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join(".");
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(":")}::/64`;
}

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
