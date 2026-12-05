import { describe, expect, it } from "vitest";
import { guessNetworkAddress } from "./addresses";

describe("guessNetworkAddress", () => {
  it("prefers the home network over link-local and virtual adapters", () => {
    // The order Windows reported on a machine with Tailscale, Hyper-V and WSL.
    expect(guessNetworkAddress(["169.254.83.107", "172.22.240.1", "192.168.178.32", "172.30.64.1"])).toBe("192.168.178.32");
  });

  it("ranks 192.168 before 10 before 172.16/12 before the rest, keeping the order within a rank", () => {
    expect(guessNetworkAddress(["100.64.1.2", "172.16.0.5", "10.1.2.3"])).toBe("10.1.2.3");
    expect(guessNetworkAddress(["100.64.1.2", "172.31.0.5", "172.16.0.9"])).toBe("172.31.0.5");
    expect(guessNetworkAddress(["172.32.0.1", "100.64.1.2"])).toBe("172.32.0.1");
  });

  it("never picks a link-local address", () => {
    expect(guessNetworkAddress(["169.254.1.1"])).toBeUndefined();
    expect(guessNetworkAddress([])).toBeUndefined();
  });
});
