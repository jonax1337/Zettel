import { randomBytes } from "node:crypto";
import { digestOf, matchesDigest } from "./constant-time";

/** How long a setup link works: the exchange and the session it gives both end this long after the start. */
export const SETUP_LINK_VALIDITY_MS = 24 * 60 * 60_000;
/** Header that carries the link's token to the exchange; the session key the exchange gives goes in the second one. */
export const SETUP_TOKEN_HEADER = "x-zettel-setup";
export const SETUP_SESSION_HEADER = "x-zettel-setup-session";

export type SetupExchange = { result: "ok"; sessionKey: string; expiresAt: number } | { result: "wrong" | "used" | "expired" };
export type SetupSessionCheck = "ok" | "wrong" | "expired";

/**
 * The setup link of one start (plan 6.2): a token of 32 random bytes that lives in memory only, the log line
 * carries it once. The first exchange turns it into a session key; a second one finds it used. A restart makes a
 * new link, and the old one is gone with the process.
 */
export class SetupLink {
  readonly token = randomBytes(32).toString("base64url");
  readonly expiresAt: number;
  private readonly tokenDigest = digestOf(this.token);
  private sessionDigest: Buffer | null = null;

  constructor(issuedAt: number) {
    this.expiresAt = issuedAt + SETUP_LINK_VALIDITY_MS;
  }

  /** "wrong" is the only answer that is a failed attempt: a right token that was used or ran out is no guess. */
  exchange(given: string, now: number): SetupExchange {
    if (!matchesDigest(given, this.tokenDigest)) return { result: "wrong" };
    if (this.sessionDigest !== null) return { result: "used" };
    if (now >= this.expiresAt) return { result: "expired" };
    const sessionKey = randomBytes(32).toString("base64url");
    this.sessionDigest = digestOf(sessionKey);
    return { result: "ok", sessionKey, expiresAt: this.expiresAt };
  }

  checkSession(given: string, now: number): SetupSessionCheck {
    if (this.sessionDigest === null || !matchesDigest(given, this.sessionDigest)) return "wrong";
    return now >= this.expiresAt ? "expired" : "ok";
  }
}

/**
 * The lines the start logs while the setup is open. The first is the link on one line with this start: the
 * container smoke test (plan 6.4) reads it from the log. `guessed` says that the address is the server's own
 * guess among its network addresses, which in a container is the container's, not the host's.
 */
export function setupLinkLines({ address, token, fingerprint, guessed }: { address: string; token: string; fingerprint: string | null; guessed: boolean }): string[] {
  const lines = [`Einrichtung im Browser: ${address}/setup#token=${token}`];
  if (guessed) lines.push(`  Im Container die Adresse und den Port des Hosts einsetzen statt ${new URL(address).host}.`);
  if (fingerprint) lines.push(`  Zertifikat (SHA-256), mit der Warnung des Browsers zu vergleichen: ${fingerprint}`);
  return lines;
}
