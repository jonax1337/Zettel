import { describe, expect, it } from "vitest";
import { SETUP_LINK_VALIDITY_MS, SetupLink, setupLinkLines } from "./setup-link";

const T0 = Date.UTC(2026, 11, 7, 12);

describe("the token of a setup link", () => {
  it("is 32 random bytes, new for every link", () => {
    const first = new SetupLink(T0);
    const second = new SetupLink(T0);

    expect(first.token).toMatch(/^[\w-]{43}$/);
    expect(second.token).not.toBe(first.token);
  });

  it("is exchanged once for a session key that works until the link ends", () => {
    const link = new SetupLink(T0);

    const exchange = link.exchange(link.token, T0 + 1000);
    if (exchange.result !== "ok") throw new Error(exchange.result);

    expect(exchange.sessionKey).toMatch(/^[\w-]{43}$/);
    expect(exchange.sessionKey).not.toBe(link.token);
    expect(exchange.expiresAt).toBe(T0 + SETUP_LINK_VALIDITY_MS);
    expect(link.checkSession(exchange.sessionKey, T0 + 2000)).toBe("ok");
    expect(link.exchange(link.token, T0 + 3000)).toEqual({ result: "used" });
    expect(link.checkSession(exchange.sessionKey, T0 + 4000)).toBe("ok");
  });

  it("is wrong for anything else, also when it is the session key", () => {
    const link = new SetupLink(T0);
    const exchange = link.exchange(link.token, T0);
    if (exchange.result !== "ok") throw new Error(exchange.result);

    expect(link.exchange("", T0)).toEqual({ result: "wrong" });
    expect(link.exchange(exchange.sessionKey, T0)).toEqual({ result: "wrong" });
    expect(link.exchange(link.token.slice(0, -1), T0)).toEqual({ result: "wrong" });
    expect(link.checkSession(link.token, T0)).toBe("wrong");
    expect(link.checkSession("", T0)).toBe("wrong");
  });

  it("has no session before the exchange, whatever is presented", () => {
    const link = new SetupLink(T0);

    expect(link.checkSession(link.token, T0)).toBe("wrong");
  });

  it("is good for 24 hours from the start, not a moment longer, for the exchange and for the session", () => {
    const link = new SetupLink(T0);
    const lateLink = new SetupLink(T0);

    expect(link.exchange(link.token, T0 + SETUP_LINK_VALIDITY_MS)).toEqual({ result: "expired" });
    const exchange = lateLink.exchange(lateLink.token, T0 + SETUP_LINK_VALIDITY_MS - 1);
    if (exchange.result !== "ok") throw new Error(exchange.result);

    expect(lateLink.checkSession(exchange.sessionKey, T0 + SETUP_LINK_VALIDITY_MS - 1)).toBe("ok");
    expect(lateLink.checkSession(exchange.sessionKey, T0 + SETUP_LINK_VALIDITY_MS)).toBe("expired");
  });

  it("is no guess when it is right but used or out of date: only a wrong token is \"wrong\"", () => {
    const link = new SetupLink(T0);
    link.exchange(link.token, T0);

    expect(link.exchange(link.token, T0 + SETUP_LINK_VALIDITY_MS)).toEqual({ result: "used" });
  });
});

describe("the lines the start logs", () => {
  const link = { address: "https://192.168.1.10:8420", token: "TOKEN", fingerprint: null, guessed: false };

  it("put the link on one line with nothing else on it", () => {
    expect(setupLinkLines(link)).toEqual(["Einrichtung im Browser: https://192.168.1.10:8420/setup#token=TOKEN"]);
  });

  it("add the hint for the host's address when the address is the server's guess, and the fingerprint when there is one", () => {
    expect(setupLinkLines({ ...link, address: "https://172.17.0.2:8420", fingerprint: "ab".repeat(32), guessed: true })).toEqual([
      "Einrichtung im Browser: https://172.17.0.2:8420/setup#token=TOKEN",
      "  Im Container die Adresse und den Port des Hosts einsetzen statt 172.17.0.2:8420.",
      `  Zertifikat (SHA-256), mit der Warnung des Browsers zu vergleichen: ${"ab".repeat(32)}`,
    ]);
  });
});
