import { createHash, randomInt } from "node:crypto";
import type { Role } from "./devices";

/** Digits and capitals without the ones that are easy to mix up (0/O, 1/I/L). */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 8;
export const CODE_VALIDITY_MS = 10 * 60_000;

const hashCode = (code: string) => createHash("sha256").update(code).digest("hex");

/** As typed: case, spaces and the dash of the display form do not matter. */
const normalize = (input: string) => input.toUpperCase().replace(/[\s-]/g, "");

/** `ABCD-EFGH`, as the terminal and the setup page show a code. */
export const displayCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

/**
 * One-time pairing codes, held in memory only (a restart voids them), each bound to the role the new
 * device gets. Kept by hash; redeeming checks and removes in one synchronous step.
 */
export class PairingCodes {
  private readonly codes = new Map<string, { role: Role; expiresAt: number }>();

  issue(role: Role, now: number): { code: string; expiresAt: number } {
    for (const [hash, entry] of this.codes) if (entry.expiresAt <= now) this.codes.delete(hash);
    let code = "";
    for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    const expiresAt = now + CODE_VALIDITY_MS;
    this.codes.set(hashCode(code), { role, expiresAt });
    return { code, expiresAt };
  }

  /** The role of a valid code, which is used up by this; null for an unknown, used or expired one. */
  redeem(input: string, now: number): Role | null {
    const hash = hashCode(normalize(input));
    const entry = this.codes.get(hash);
    if (!entry) return null;
    this.codes.delete(hash);
    return entry.expiresAt > now ? entry.role : null;
  }
}
