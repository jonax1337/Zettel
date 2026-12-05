import { describe, expect, it } from "vitest";
import { DEFAULT_LISTEN, DEFAULT_PORT, parseServeArgs, USAGE } from "./args";

describe("parseServeArgs", () => {
  it("serves HTTPS on all interfaces and port 8420 by default", () => {
    expect(parseServeArgs(["serve", "--data", "/srv/zettel"])).toEqual({
      dataDir: "/srv/zettel",
      port: DEFAULT_PORT,
      transport: { kind: "tls", listen: DEFAULT_LISTEN },
      zettelHost: undefined,
    });
    expect([DEFAULT_PORT, DEFAULT_LISTEN]).toEqual([8420, "0.0.0.0"]);
  });

  it("takes an address, a port and the path of zettel-host", () => {
    expect(parseServeArgs(["serve", "--data", "d", "--listen", "192.168.1.5", "--port", "9000", "--zettel-host", "/opt/zh"])).toEqual({
      dataDir: "d",
      port: 9000,
      transport: { kind: "tls", listen: "192.168.1.5" },
      zettelHost: "/opt/zh",
    });
  });

  it("behind a proxy leaves the address to the server", () => {
    expect(parseServeArgs(["serve", "--data", "d", "--behind-proxy"]).transport).toEqual({ kind: "proxy" });
    expect(() => parseServeArgs(["serve", "--data", "d", "--behind-proxy", "--listen", "0.0.0.0"])).toThrow(
      "--listen und --behind-proxy schließen sich aus",
    );
  });

  it("refuses a missing data directory, another command and an invalid port", () => {
    expect(() => parseServeArgs(["serve"])).toThrow(USAGE);
    expect(() => parseServeArgs(["start", "--data", "d"])).toThrow(USAGE);
    expect(() => parseServeArgs(["serve", "--data", "d", "--port", "70000"])).toThrow("Ungültiger Port: 70000");
  });
});
