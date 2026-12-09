import { createHash, timingSafeEqual } from "node:crypto";

/** A fixed-length digest of a secret, so that comparing secrets of different length takes the same time. */
export const digestOf = (value: string) => createHash("sha256").update(value).digest();

/** Whether `given` is the secret that `expected` is the digest of, compared in constant time. */
export const matchesDigest = (given: string, expected: Buffer) => timingSafeEqual(digestOf(given), expected);
