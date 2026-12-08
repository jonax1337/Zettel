import { describe, expect, it } from "vitest";
import { limiterKey, mayAdministerFrom } from "./address";

const allowed = (address: string) => mayAdministerFrom(address, false);

describe("mayAdministerFrom", () => {
  it.each([
    // [address, why]
    ["127.0.0.1", "loopback"],
    ["127.255.255.255", "loopback, upper edge"],
    ["::1", "IPv6 loopback"],
    ["10.0.0.0", "10/8, lower edge"],
    ["10.255.255.255", "10/8, upper edge"],
    ["172.16.0.0", "172.16/12, lower edge"],
    ["172.31.255.255", "172.16/12, upper edge"],
    ["192.168.0.0", "192.168/16, lower edge"],
    ["192.168.255.255", "192.168/16, upper edge"],
    ["169.254.0.1", "link-local, lower edge"],
    ["169.254.255.255", "link-local, upper edge"],
    ["100.64.0.0", "CGNAT, lower edge"],
    ["100.127.255.255", "CGNAT, upper edge"],
    ["fe80::1", "IPv6 link-local"],
    ["febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "fe80::/10, upper edge"],
    ["fc00::1", "unique local, lower edge"],
    ["fd12:3456:789a::1", "unique local"],
    ["fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "unique local, upper edge"],
  ])("allows %s (%s)", (address) => expect(allowed(address)).toBe(true));

  it.each([
    ["8.8.8.8", "public"],
    ["203.0.113.7", "documentation range, not private"],
    ["126.255.255.255", "just below loopback"],
    ["128.0.0.1", "just above loopback"],
    ["9.255.255.255", "just below 10/8"],
    ["11.0.0.0", "just above 10/8"],
    ["172.15.255.255", "just below 172.16/12"],
    ["172.32.0.0", "just above 172.16/12"],
    ["192.167.255.255", "just below 192.168/16"],
    ["192.169.0.0", "just above 192.168/16"],
    ["169.253.255.255", "just below link-local"],
    ["169.255.0.0", "just above link-local"],
    ["100.63.255.255", "just below CGNAT"],
    ["100.128.0.0", "just above CGNAT"],
    ["0.0.0.0", "unspecified"],
    ["::", "IPv6 unspecified"],
    ["2001:db8::1", "public IPv6"],
    ["2606:4700:4700::1111", "public IPv6"],
    ["fec0::1", "just above fe80::/10 (site-local, deprecated)"],
    ["fbff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "just below fc00::/7"],
    ["fe00::1", "just above fc00::/7"],
    ["ff02::1", "multicast"],
  ])("refuses %s (%s)", (address) => expect(allowed(address)).toBe(false));

  describe("IPv4-mapped IPv6", () => {
    it.each(["::ffff:10.0.0.1", "::ffff:a00:1", "::ffff:192.168.1.20", "::ffff:c0a8:114", "::ffff:127.0.0.1", "::ffff:100.64.0.1", "::ffff:172.16.0.1", "::ffff:169.254.1.1"])(
      "allows the private address %s in either notation",
      (address) => expect(allowed(address)).toBe(true),
    );

    it.each(["::ffff:8.8.8.8", "::ffff:808:808", "::ffff:172.32.0.1", "::ffff:100.128.0.1", "::ffff:11.0.0.1"])("refuses the public address %s in either notation", (address) =>
      expect(allowed(address)).toBe(false),
    );
  });

  it("takes an IPv6 address with its zone, and a zone on nothing else", () => {
    expect(allowed("fe80::1%eth0")).toBe(true);
    expect(allowed("2001:db8::1%eth0")).toBe(false);
    expect(allowed("10.0.0.1%eth0")).toBe(false);
  });

  it.each(["unbekannt", "", "10.0.0.1:8420", "[::1]", "[::1]:8420", "10.0.0", "10.0.0.256", "localhost", "10.0.0.1 ", "10.0.0.1, 8.8.8.8", "::1%", "%eth0", "0x7f.0.0.1", "127.1"])(
    "refuses '%s', which is not an IP address",
    (address) => expect(allowed(address)).toBe(false),
  );

  describe("limiterKey", () => {
    it("keeps an IPv4 address as it is and takes an IPv4-mapped one for its IPv4 address", () => {
      expect(limiterKey("192.168.1.20")).toBe("192.168.1.20");
      expect(limiterKey("::ffff:192.168.1.20")).toBe("192.168.1.20");
      expect(limiterKey("::ffff:c0a8:0114")).toBe("192.168.1.20");
    });

    it("counts a whole /64 as one address, so that a host cannot start over with every address of its prefix", () => {
      const key = limiterKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd");

      expect(key).toBe("2001:db8:1:2::/64");
      expect(limiterKey("2001:db8:1:2::1")).toBe(key);
      expect(limiterKey("2001:0db8:0001:0002:ffff:ffff:ffff:ffff")).toBe(key);
      expect(limiterKey("2001:db8:1:3::1")).not.toBe(key);
    });

    it("drops the zone of a link-local address, and leaves what is no address alone", () => {
      expect(limiterKey("fe80::1%eth0")).toBe(limiterKey("fe80::2"));
      expect(limiterKey("unbekannt")).toBe("unbekannt");
    });
  });

  describe("with --admin-from-anywhere", () => {
    it("allows a public address", () => {
      expect(mayAdministerFrom("8.8.8.8", true)).toBe(true);
      expect(mayAdministerFrom("2001:db8::1", true)).toBe(true);
      expect(mayAdministerFrom("unbekannt", true)).toBe(true);
    });

    it("changes nothing for a private one", () => expect(mayAdministerFrom("192.168.1.20", true)).toBe(true));
  });
});
