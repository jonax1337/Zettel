import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { fileLog, LOG_FILE_MAX_BYTES, logFatalErrors, logTo, stdoutLog } from "./log";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-log-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z /;

describe("fileLog", () => {
  it("writes one line per event with the time, as UTF-8", () => {
    const path = join(dir, "server.log");
    const log = fileLog(path);

    log("Zettel Server 1.2.3");
    log("Bereit auf https://127.0.0.1:8420 (Größe, Äpfel)");

    const lines = readFileSync(path, "utf8").split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(TIMESTAMP);
    expect(lines[0]).toMatch(/ Zettel Server 1\.2\.3$/);
    expect(lines[1]).toMatch(/ Bereit auf https:\/\/127\.0\.0\.1:8420 \(Größe, Äpfel\)$/);
    expect(lines[2]).toBe("");
  });

  it("makes the last folder of the file, and no other", () => {
    const inside = join(dir, "state", "server.log");
    fileLog(inside)("a");
    expect(readFileSync(inside, "utf8")).toContain(" a\n");

    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    fileLog(join(dir, "missing", "state", "server.log"))("b");
    expect(stdout.mock.calls.map(([text]) => String(text)).join("")).toContain("lässt sich nicht schreiben");
  });

  it("continues a file that is there", () => {
    const path = join(dir, "server.log");
    writeFileSync(path, "alt\n");

    fileLog(path)("neu");

    expect(readFileSync(path, "utf8")).toMatch(/^alt\n.* neu\n$/);
  });

  it("starts a new file before the old one passes its limit and keeps one earlier file", () => {
    const path = join(dir, "server.log");
    const log = fileLog(path, 200);

    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) log(`Zeile ${n} ${"x".repeat(30)}`);

    const current = readFileSync(path, "utf8");
    const earlier = readFileSync(`${path}.1`, "utf8");
    expect(Buffer.byteLength(current)).toBeLessThanOrEqual(200);
    expect(Buffer.byteLength(earlier)).toBeLessThanOrEqual(200);
    expect(current).toContain("Zeile 9");
    expect(earlier).toContain("Zeile 6");
    expect(`${earlier}${current}`).not.toContain("Zeile 1 ");
  });

  it("counts what is in the file already towards the limit", () => {
    const path = join(dir, "server.log");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, "x".repeat(190));

    fileLog(path, 200)("eine Zeile, die nicht mehr hineinpasst");

    expect(readFileSync(`${path}.1`, "utf8")).toBe("x".repeat(190));
    expect(readFileSync(path, "utf8")).toContain("eine Zeile");
  });

  it("keeps appending when the earlier file cannot be replaced", () => {
    const path = join(dir, "server.log");
    mkdirSync(`${path}.1`); // a folder where the earlier file would go: renaming onto it fails on every system
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const log = fileLog(path, 100);

    for (const n of [1, 2, 3, 4, 5]) log(`Zeile ${n} ${"x".repeat(30)}`);

    expect(readFileSync(path, "utf8").split("\n").filter(Boolean)).toHaveLength(5);
    expect(readFileSync(path, "utf8")).toMatch(/Zeile 1 .*\n.*Zeile 5 /s);
    expect(stdout).not.toHaveBeenCalled();
  });

  it("is limited to a megabyte by default", () => {
    expect(LOG_FILE_MAX_BYTES).toBe(1_048_576);
  });

  it("puts a line that cannot be written on stdout, and says why once", () => {
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const log = fileLog(dir);

    log("erste");
    log("zweite");

    const written = stdout.mock.calls.map(([text]) => String(text));
    expect(written.filter((text) => text.includes("lässt sich nicht schreiben"))).toHaveLength(1);
    expect(written.filter((text) => /erste\n$|zweite\n$/.test(text))).toHaveLength(2);
  });
});

describe("logTo", () => {
  it("is stdout without a file and the file with one", () => {
    expect(logTo(undefined)).toBe(stdoutLog);

    const path = join(dir, "server.log");
    logTo(path)("zeile");

    expect(readFileSync(path, "utf8")).toMatch(/ zeile\n$/);
  });
});

describe("logFatalErrors", () => {
  const TIMESTAMPED = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z Nicht abgefangener Fehler \(/;

  it("writes the error that ends the process, with its stack and where it came from", () => {
    const path = join(dir, "server.log");
    const process = new EventEmitter();
    logFatalErrors(fileLog(path), process);

    process.emit("uncaughtExceptionMonitor", new Error("kaputt"), "uncaughtException");
    process.emit("uncaughtExceptionMonitor", "kein Error-Objekt", "unhandledRejection");

    const text = readFileSync(path, "utf8");
    expect(text.split("\n")[0]).toMatch(TIMESTAMPED);
    expect(text).toContain("(uncaughtException): Error: kaputt\n    at ");
    expect(text).toContain("(unhandledRejection): kein Error-Objekt\n");
  });
});
