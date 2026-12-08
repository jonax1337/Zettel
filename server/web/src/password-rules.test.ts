import { describe, expect, it } from "vitest";
import { changeProblems, hasProblems, MIN_PASSWORD_LENGTH, passwordProblems } from "./password-rules";

const LONG = "x".repeat(MIN_PASSWORD_LENGTH);

describe("passwordProblems", () => {
  it("asks for a password when none is given", () => expect(passwordProblems("", "").password).toMatch(/mindestens 12 Zeichen/));
  it("names the length when too short", () => expect(passwordProblems("kurz", "kurz").password).toBe("Das Passwort hat 4 Zeichen, mindestens 12 sind nötig."));
  it("accepts exactly the minimum", () => expect(passwordProblems(LONG, LONG)).toEqual({}));
  it("flags a differing repetition at the repetition", () => expect(passwordProblems(LONG, LONG + "y")).toEqual({ repeat: "Die beiden Passwörter stimmen nicht überein." }));
  it("reports the length before the mismatch", () => expect(Object.keys(passwordProblems("kurz", "anders"))).toEqual(["password"]));
  it("asks for the repetition when it is empty, next to any other problem", () => {
    expect(passwordProblems("", "")).toMatchObject({ repeat: "Wiederhole das Passwort." });
    expect(passwordProblems(LONG, "")).toEqual({ repeat: "Wiederhole das Passwort." });
  });
});

describe("changeProblems", () => {
  it("needs the current password", () => expect(changeProblems("", LONG, LONG).current).toBe("Gib dein aktuelles Passwort ein."));
  it("rejects a new password equal to the current one", () => expect(changeProblems(LONG, LONG, LONG).password).toMatch(/unterscheiden/));
  it("asks for the repetition next to the other problems of an empty form", () => expect(Object.keys(changeProblems("", "", "")).sort()).toEqual(["current", "password", "repeat"]));
  it("still flags a mismatching repetition when the new password equals the current one", () => expect(changeProblems(LONG, LONG, "x")).toMatchObject({ password: expect.any(String), repeat: expect.any(String) }));
  it("passes a valid change", () => expect(changeProblems("old", LONG, LONG)).toEqual({}));
  it("collects the current and the new problem together", () => expect(Object.keys(changeProblems("", "kurz", "kurz")).sort()).toEqual(["current", "password"]));
});

describe("hasProblems", () => {
  it("is false for no problem and true for one", () => {
    expect(hasProblems({})).toBe(false);
    expect(hasProblems({ password: "x" })).toBe(true);
  });
});
