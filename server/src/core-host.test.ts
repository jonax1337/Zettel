import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import hostCommands from "$lib/host-commands.json";
import { HOST_NAME_ARGS, HOST_PATH_ARGS, refusedArgument } from "./core-host";

/** Arguments that carry no path or file name: values, document payloads, texts for an archive. */
const VALUE_ARGS = ["currency", "dbSchemaVersion", "form", "format", "id", "invoiceCount", "kind", "password", "payload", "sections", "text", "texts", "vendorSlug", "year"];

let base: string;
let documents: string;
let roots: string[];

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "zettel-core-host-"));
  documents = join(base, "documents");
  mkdirSync(join(documents, "Rechnungen"), { recursive: true });
  mkdirSync(join(base, "state"));
  writeFileSync(join(base, "state", "devices.json"), "{}");
  roots = [documents];
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("host arguments on the server", () => {
  it("are each classified as a path, a file name or a value", () => {
    const classified = new Set([...HOST_PATH_ARGS, ...HOST_NAME_ARGS, ...VALUE_ARGS]);
    const all = new Set(hostCommands.commands.flatMap((command) => command.args));

    expect([...all].filter((name) => !classified.has(name))).toEqual([]);
    expect([...classified].filter((name) => !all.has(name))).toEqual([]);
  });

  it("take a path inside the data set, also one still to be written", () => {
    expect(refusedArgument("path", join(documents, "Rechnungen", "RE-1.pdf"), roots)).toBeNull();
    expect(refusedArgument("targetZip", join(documents, "Backups", "neu.zip"), roots)).toBeNull();
    expect(refusedArgument("paths", [join(documents, "Eingang", "a.pdf")], roots)).toBeNull();
    expect(refusedArgument("previous", null, roots)).toBeNull();
  });

  it("refuse a path outside it, the folder itself, a relative one and one that climbs out", () => {
    const refused = [
      ["srcPath", join(base, "state", "devices.json")],
      ["path", documents],
      ["path", "Rechnungen/RE-1.pdf"],
      ["path", join(documents, "..", "state", "devices.json")],
      ["paths", [join(documents, "ok.pdf"), join(base, "zettel.db")]],
      ["archived", 42],
    ] as const;

    for (const [name, value] of refused) expect(refusedArgument(name, value, roots), `${name}: ${String(value)}`).toMatch(/nicht im Datenbestand/);
  });

  it("refuse a path that leaves the data set through a link", () => {
    symlinkSync(join(base, "state"), join(documents, "Abkürzung"), "junction");

    expect(refusedArgument("srcPath", join(documents, "Abkürzung", "devices.json"), roots)).toMatch(/nicht im Datenbestand/);
  });

  it("take a bare file name only", () => {
    expect(refusedArgument("filename", "Zettel-Backup.zip", roots)).toBeNull();
    for (const name of ["../x.zip", "a/b.zip", "a\\b.zip", "..", ""]) expect(refusedArgument("filename", name, roots), name).toMatch(/kein Dateiname/);
  });
});
