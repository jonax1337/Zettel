import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readServerSetupFile } from "./setup-file";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-setup-file-"));
  file = join(dir, "server-setup.json");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = (content: unknown) => writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));

describe("readServerSetupFile", () => {
  it("is null without the file", () => {
    expect(readServerSetupFile(file)).toBeNull();
  });

  it("reads the data folder and the port, and counts a relative folder from the file", () => {
    write({ version: 1, dataDir: "daten", port: 8420 });

    expect(readServerSetupFile(file)).toEqual({ version: 1, dataDir: join(dir, "daten"), port: 8420 });
  });

  it("reads the task that runs the server, when the file names one", () => {
    write({ version: 1, dataDir: "daten", port: 8420, task: "\\Zettel\\Server S-1-5-21-1-2-3-1001" });

    expect(readServerSetupFile(file)).toMatchObject({ task: "\\Zettel\\Server S-1-5-21-1-2-3-1001" });
    write({ version: 1, dataDir: "daten", port: 8420, task: "" });
    expect(() => readServerSetupFile(file)).toThrow("task muss der Name einer Aufgabe sein");
    write({ version: 1, dataDir: "daten", port: 8420, task: 7 });
    expect(() => readServerSetupFile(file)).toThrow("task muss der Name einer Aufgabe sein");
  });

  it("keeps an absolute data folder", () => {
    write({ version: 1, dataDir: dir, port: 9000 });

    expect(readServerSetupFile(file)).toMatchObject({ dataDir: dir });
  });

  it.each([
    ["no JSON", "{", "keine gültige JSON-Datei"],
    ["null", "null", "ist keine Einrichtungsdatei"],
    ["an array", "[]", "ist keine Einrichtungsdatei"],
    ["a number", "1", "ist keine Einrichtungsdatei"],
    ["another version", { version: 2, dataDir: "d", port: 8420 }, "unbekannte Version 2"],
    ["no data folder", { version: 1, port: 8420 }, "dataDir fehlt"],
    ["no port", { version: 1, dataDir: "d" }, "port muss eine Zahl"],
    ["a port out of range", { version: 1, dataDir: "d", port: 70000 }, "port muss eine Zahl"],
  ])("refuses %s", (_name, content, message) => {
    write(content);

    expect(() => readServerSetupFile(file)).toThrow(message);
  });
});
