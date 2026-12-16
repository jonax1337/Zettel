import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import {
  addressMode, addressProblem, backupLimits, backupProblem, brokenUploadText, certificateHint, classifyProblem, firstStep, GIGABYTE, IMPORT_LOCKED,
  isEncryptedBackup, pointsToThisMachine, proposedAddress, restoreFailureText, summarize, takeToken,
} from "./setup-flow";

const error = (status: number, code: string, message = "Text.", wait: number | null = null, removed = false) => new ApiError(status, code, message, wait, removed);

describe("takeToken", () => {
  it("reads the token from the fragment and removes the fragment from the address", () => {
    const history = { replaceState: vi.fn() };
    expect(takeToken({ hash: "#token=abc123", pathname: "/setup" }, history)).toBe("abc123");
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/setup");
  });

  it("returns null and leaves the history alone when there is no fragment", () => {
    const history = { replaceState: vi.fn() };
    expect(takeToken({ hash: "", pathname: "/setup" }, history)).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it("clears a fragment that holds no token", () => {
    const history = { replaceState: vi.fn() };
    expect(takeToken({ hash: "#other=1", pathname: "/setup" }, history)).toBeNull();
    expect(history.replaceState).toHaveBeenCalled();
  });
});

describe("steps", () => {
  it("opens on the server when the password is set", () => {
    expect(firstStep({ adminPasswordSet: false })).toBe("password");
    expect(firstStep({ adminPasswordSet: true })).toBe("server");
  });
});

describe("classifyProblem", () => {
  it("treats the server's own 404 as a closed setup", () => expect(classifyProblem(error(404, "NOT_FOUND"))).toEqual({ kind: "closed" }));
  it("does not take a proxy's 404 for a closed setup", () => {
    expect(classifyProblem(error(404, "HTTP", "Der Server antwortete mit 404."))).toEqual({ kind: "other", message: "Der Server antwortete mit 404." });
  });
  it.each(["SETUP_LINK_USED", "SETUP_SESSION_INVALID"])("stops the setup for %s and warns about a stranger", (code) => {
    const problem = classifyProblem(error(409, code));
    expect(problem).toMatchObject({ kind: "stopped", title: "Der Link gilt nicht mehr" });
    expect((problem as { message: string }).message).toMatch(/jemand anderes/);
  });
  it("stops for an expired and for an invalid link with the server's words", () => {
    expect(classifyProblem(error(401, "SETUP_EXPIRED", "Abgelaufen."))).toEqual({ kind: "stopped", title: "Der Link ist abgelaufen", message: "Abgelaufen." });
    expect(classifyProblem(error(401, "SETUP_TOKEN_INVALID", "Ungültig."))).toMatchObject({ kind: "stopped", title: "Der Link ist ungültig" });
  });
  it("sends a missing password back to the first step", () => expect(classifyProblem(error(409, "ADMIN_PASSWORD_MISSING")).kind).toBe("password-missing"));
  it("names the wait after too many attempts", () => {
    expect(classifyProblem(error(429, "TOO_MANY_ATTEMPTS", "x", 90))).toEqual({ kind: "other", message: "Zu viele Fehlversuche. Versuche es in 2 Minuten noch einmal." });
  });
  it("passes any other refusal and any other error as a message", () => {
    expect(classifyProblem(error(500, "INTERNAL", "Kaputt."))).toEqual({ kind: "other", message: "Kaputt." });
    expect(classifyProblem(new Error("boom"))).toEqual({ kind: "other", message: "boom" });
  });
});

describe("address", () => {
  const link = (address: boolean) => ({ address, import: true });
  it("is fixed by --public-url, locked by a paired device, else free", () => {
    expect(addressMode({ publicUrl: "https://a.example", setupLink: link(true) })).toBe("public-url");
    expect(addressMode({ publicUrl: null, setupLink: link(false) })).toBe("locked");
    expect(addressMode({ publicUrl: null, setupLink: link(true) })).toBe("free");
  });
  it("proposes the public URL, else the stored address, else the page's own", () => {
    expect(proposedAddress({ publicUrl: "https://p", address: "https://a" }, "https://o")).toBe("https://p");
    expect(proposedAddress({ publicUrl: null, address: "https://a" }, "https://o")).toBe("https://a");
    expect(proposedAddress({ publicUrl: null, address: null }, "https://o")).toBe("https://o");
  });
  it.each(["localhost", "http://localhost:8420", "https://127.0.0.1:8420", "https://[::1]:8420/", "https://foo.localhost"])("%s leads back to this machine", (value) => expect(pointsToThisMachine(value)).toBe(true));
  it.each(["https://192.168.1.10:8420", "https://zettel.example", "https://localhost.example.com"])("%s does not", (value) => expect(pointsToThisMachine(value)).toBe(false));

  it("accepts an https origin and names the fix otherwise", () => {
    expect(addressProblem("https://192.168.1.10:8420")).toBeNull();
    expect(addressProblem(" https://zettel.example/ ")).toBeNull();
    expect(addressProblem("")).toMatch(/Gib die Adresse ein/);
    expect(addressProblem("kein url")).toMatch(/keine Adresse/);
    expect(addressProblem("http://192.168.1.10:8420")).toBe("Die Adresse muss mit https:// beginnen.");
    expect(addressProblem("https://zettel.example/pfad")).toMatch(/ohne Pfad/);
    expect(addressProblem("https://zettel.example/?q=1")).toMatch(/ohne Pfad/);
  });
});

describe("backups", () => {
  const limits = { backupMaxBytes: 8 * GIGABYTE, backupFitsBytes: 2 * GIGABYTE, backupFreeBytes: 3 * GIGABYTE };
  it("tells encrypted backups by their magic header only", () => {
    expect(isEncryptedBackup("ZETTEL-ENC-1")).toBe(true);
    expect(isEncryptedBackup("PK\u0003\u0004")).toBe(false);
  });
  it("accepts a zip and an encrypted file within the limits", () => {
    expect(backupProblem({ size: 1000 }, "PK\u0003\u0004", limits)).toBeNull();
    expect(backupProblem({ size: 1000 }, "ZETTEL-ENC-1", limits)).toBeNull();
  });
  it("refuses a file that is no backup, too big, or too big for the free room", () => {
    expect(backupProblem({ size: 1 }, "MZ", limits)).toMatch(/kein Zettel-Backup/);
    expect(backupProblem({ size: 9 * GIGABYTE }, "PK\u0003\u0004", limits)).toBe("Das Backup ist größer als die erlaubten 8 GB.");
    expect(backupProblem({ size: 3 * GIGABYTE }, "PK\u0003\u0004", limits)).toMatch(/zu wenig Platz.*3 GB/);
  });
  it("blames the lock for a broken upload only when the import is locked", () => {
    expect(brokenUploadText({ setupLink: { address: true, import: false } })).toBe(IMPORT_LOCKED);
    expect(brokenUploadText({ setupLink: { address: true, import: true } })).toMatch(/Verbindung brach/);
  });
  it("keeps the problem's own text when it adds that the upload was removed", () => {
    expect(restoreFailureText(error(429, "TOO_MANY_ATTEMPTS", "x", 90, true), "Zu viele Fehlversuche.")).toMatch(/^Zu viele Fehlversuche\. Der Server hat/);
  });
  it("works out what fits from the free room like the server", () => {
    expect(backupLimits(0).backupFitsBytes).toBe(0);
    expect(backupLimits(GIGABYTE).backupFitsBytes).toBe(0);
    expect(backupLimits(5 * GIGABYTE).backupFitsBytes).toBe(2 * GIGABYTE);
    expect(backupLimits(100 * GIGABYTE)).toEqual({ backupMaxBytes: 8 * GIGABYTE, backupFitsBytes: 8 * GIGABYTE, backupFreeBytes: 100 * GIGABYTE });
  });
  it("adds that the upload was removed when the server says so", () => {
    expect(restoreFailureText(error(422, "RESTORE_FAILED", "Passwort falsch.", null, true))).toMatch(/Passwort falsch\. Der Server hat das hochgeladene Backup gelöscht/);
    expect(restoreFailureText(error(422, "RESTORE_FAILED", "Passwort falsch."))).toBe("Passwort falsch.");
  });
});

describe("certificateHint", () => {
  it("warns to compare the fingerprint when there is one", () => expect(certificateHint("AA:BB")).toMatch(/Vergleiche vor dem Bestätigen/));
  it("says there is none behind a proxy", () => expect(certificateHint(null)).toMatch(/Proxy/));
});

describe("summarize", () => {
  const info = { name: "Büro", address: "https://a.example", publicUrl: null, updateCheck: false };
  it("lists what the steps settled, in order", () => {
    expect(summarize(info, false, 0, 0).map((r) => r.label)).toEqual(["Passwort für die Verwaltung", "Server", "Updates", "Daten", "Geräte"]);
  });
  it("says whether the server looks for newer releases", () => {
    expect(summarize(info, false, 0, 0)[2].value).toMatch(/^Aus: Der Server fragt nirgends/);
    expect(summarize({ ...info, updateCheck: true }, false, 0, 0)[2].value).toBe("Der Server sucht einmal am Tag bei GitHub nach neuen Versionen.");
  });
  it("words the import", () => expect(summarize(info, true, 0, 0)[3].value).toBe("Ein Backup ist eingespielt."));
  it("says that codes were created but no device has used one yet", () => {
    expect(summarize(info, false, 2, 0)[4].value).toBe("Noch kein Gerät gekoppelt: 2 Codes sind erzeugt, wurden aber noch nicht benutzt.");
    expect(summarize(info, false, 1, 0)[4].value).toBe("Noch kein Gerät gekoppelt: Ein Code ist erzeugt, wurde aber noch nicht benutzt.");
  });
  it("counts the paired devices, however many codes were created", () => {
    expect(summarize(info, false, 2, 1)[4].value).toBe("Ein Gerät ist gekoppelt.");
    expect(summarize(info, false, 3, 2)[4].value).toBe("2 Geräte sind gekoppelt.");
  });
  it("points to the administration when no code was created either", () => expect(summarize(info, false, 0, 0)[4].value).toMatch(/Noch kein Code/));
  it("prefers the public URL, falls back to the page", () => {
    expect(summarize({ ...info, publicUrl: "https://p.example" }, false, 0, 0)[1].value).toContain("https://p.example");
    expect(summarize({ ...info, address: null }, false, 0, 0)[1].value).toContain("der Adresse dieser Seite");
  });
});
