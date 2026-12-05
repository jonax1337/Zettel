import { describe, expect, it } from "vitest";
import { CODE_ALPHABET, CODE_LENGTH, CODE_VALIDITY_MS, displayCode, PairingCodes } from "./pairing";

const T0 = Date.UTC(2026, 11, 5, 12);

describe("PairingCodes", () => {
  it("issues eight characters without ones that are easy to mix up", () => {
    const codes = new PairingCodes();
    const issued = Array.from({ length: 200 }, () => codes.issue("phone", T0).code);

    expect(issued.every((code) => code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c)))).toBe(true);
    expect(issued.join("")).not.toMatch(/[01OIL]/);
    expect(new Set(issued).size).toBe(issued.length);
  });

  it("redeems a code once, for the role it was issued for", () => {
    const codes = new PairingCodes();
    const { code } = codes.issue("phone", T0);

    expect(codes.redeem(code, T0 + 1000)).toBe("phone");
    expect(codes.redeem(code, T0 + 2000)).toBeNull();
  });

  it("is valid for ten minutes and not a moment longer", () => {
    const codes = new PairingCodes();
    const late = codes.issue("desktop", T0);
    const inTime = codes.issue("desktop", T0);

    expect(late.expiresAt).toBe(T0 + CODE_VALIDITY_MS);
    expect(codes.redeem(late.code, T0 + CODE_VALIDITY_MS)).toBeNull();
    expect(codes.redeem(inTime.code, T0 + CODE_VALIDITY_MS - 1)).toBe("desktop");
  });

  it("accepts the code as typed: lower case, with dash or spaces", () => {
    const codes = new PairingCodes();
    const first = codes.issue("phone", T0).code;
    const second = codes.issue("phone", T0).code;

    expect(codes.redeem(displayCode(first).toLowerCase(), T0)).toBe("phone");
    expect(codes.redeem(` ${second.slice(0, 4)} ${second.slice(4)} `, T0)).toBe("phone");
    expect(displayCode("ABCDEFGH")).toBe("ABCD-EFGH");
  });

  it("knows no code it did not issue", () => {
    expect(new PairingCodes().redeem("ABCDEFGH", T0)).toBeNull();
  });
});
