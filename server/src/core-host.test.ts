import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import hostCommands from "$lib/host-commands.json";
import { checkedPayload, HOST_NAME_ARGS, isWin32Ambiguous, HOST_PATH_ARGS, HOST_VALUE_ARGS, refusedArgument, rootsOf } from "./core-host";

let base: string;
let documents: string;
let roots: ReturnType<typeof rootsOf>;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "zettel-core-host-"));
  documents = join(base, "documents");
  mkdirSync(join(documents, "Rechnungen"), { recursive: true });
  mkdirSync(join(base, "state"));
  writeFileSync(join(base, "state", "devices.json"), "{}");
  roots = rootsOf(documents);
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

const outside = /nicht im Datenbestand/;

describe("host arguments on the server", () => {
  it("are each classified as a path, a file name or a value, and nothing else is taken", () => {
    const classified = [...HOST_PATH_ARGS, ...HOST_NAME_ARGS, ...HOST_VALUE_ARGS];
    const all = new Set(hostCommands.commands.flatMap((command) => command.args));

    expect([...all].filter((name) => !classified.includes(name))).toEqual([]);
    expect(classified.filter((name) => !all.has(name))).toEqual([]);
    expect(new Set(classified).size).toBe(classified.length);
    expect(refusedArgument("pfad", join(documents, "a.pdf"), roots)).toMatch(/Unbekanntes Argument/);
  });

  it("take a path inside the data set, also one still to be written", () => {
    expect(refusedArgument("path", join(documents, "Rechnungen", "RE-1.pdf"), roots)).toBeNull();
    expect(refusedArgument("targetZip", join(documents, "Backups", "neu.zip"), roots)).toBeNull();
    expect(refusedArgument("paths", [join(documents, "Eingang", "a.pdf")], roots)).toBeNull();
    expect(refusedArgument("previous", null, roots)).toBeNull();
  });

  it("refuse a path outside it, the folder itself, a relative one and a value that is no path", () => {
    const refused = [
      ["srcPath", join(base, "state", "devices.json")],
      ["path", documents],
      ["path", "Rechnungen/RE-1.pdf"],
      ["paths", [join(documents, "ok.pdf"), join(base, "zettel.db")]],
      ["archived", 42],
    ] as const;

    for (const [name, value] of refused) expect(refusedArgument(name, value, roots), `${name}: ${String(value)}`).toMatch(outside);
  });

  it("refuse . and .. segments, even where the text stays inside", () => {
    for (const path of [`${documents}${sep}Rechnungen${sep}..${sep}a.pdf`, `${documents}${sep}.${sep}a.pdf`, `${documents}/Rechnungen/../../state/devices.json`]) {
      expect(refusedArgument("path", path, roots), path).toMatch(outside);
    }
  });

  it("refuse network shares and device paths", () => {
    for (const path of ["\\\\203.0.113.5\\s\\a.pdf", "\\\\?\\C:\\a.pdf", "\\\\.\\C:\\a.pdf", "//203.0.113.5/s/a.pdf"]) {
      expect(refusedArgument("srcPath", path, roots), path).toMatch(outside);
    }
  });

  it("refuse a path that leaves the data set through a link", () => {
    symlinkSync(join(base, "state"), join(documents, "Abkürzung"), "junction");

    expect(refusedArgument("srcPath", join(documents, "Abkürzung", "devices.json"), roots)).toMatch(outside);
    expect(refusedArgument("srcPath", join(documents, "Rechnungen", "RE-1.pdf"), roots)).toBeNull();
  });

  it("refuse a path through a link that points nowhere, which a write would follow", () => {
    symlinkSync(join(base, "nirgends"), join(documents, "Leer"), "junction");

    expect(refusedArgument("targetZip", join(documents, "Leer", "neu.zip"), roots)).toMatch(outside);
  });

  it("take names that only begin with two dots", () => {
    expect(refusedArgument("path", join(documents, "..Rechnung.pdf"), roots)).toBeNull();
  });

  it.runIf(process.platform === "win32")("refuse what Win32 would open as something else: a trailing dot or space, a stream, a device, no drive letter", () => {
    symlinkSync(join(base, "state"), join(documents, "Abkürzung"), "junction");
    const ambiguous = [
      `${documents}\\Abkürzung.\\devices.json`,
      `${documents}\\Abkürzung \\devices.json`,
      `${documents}\\Abkürzung.`,
      `${documents}\\a.pdf:versteckt`,
      `${documents}\\NUL`,
      `${documents}\\aux.pdf`,
      `${documents}\\COM1 .txt`,
      documents.slice(2) + "\\a.pdf",
    ];

    for (const path of ambiguous) expect(refusedArgument("srcPath", path, roots), path).toMatch(outside);
    expect(refusedArgument("srcPath", `${documents}\\Rechnungen\\RE-1.pdf`, roots)).toBeNull();
  });

  it("tell the names Win32 opens differently, on every platform", () => {
    const ambiguous = ["C:\\Zettel\\Link.\\a.pdf", "C:\\Zettel\\Link \\a.pdf", "C:\\Zettel\\a.pdf:s", "C:\\Zettel\\nul", "C:\\Zettel\\Aux.pdf", "C:\\Zettel\\com1 .txt", "\\\\nas\\share\\a.pdf", "\\\\?\\C:\\a.pdf", "\\Zettel\\a.pdf", "C:a.pdf"];
    const plain = ["C:\\Zettel\\Rechnungen\\RE-2026-0001.pdf", "D:/Zettel/Eingang/Handy 2026-12-06 10-00-00.jpg", "C:\\Zettel\\console.pdf", "C:\\Zettel\\..Rechnung.pdf"];

    for (const path of ambiguous) expect(isWin32Ambiguous(path), path).toBe(true);
    for (const path of plain) expect(isWin32Ambiguous(path), path).toBe(false);
  });

  it("leave out a previous PDF path outside the data set instead of refusing the command", () => {
    const inside = join(documents, "Rechnungen", "RE-1.pdf");

    expect(checkedPayload({ path: inside, previous: join(base, "state", "devices.json") }, roots)).toEqual({ path: inside, previous: null });
    expect(checkedPayload({ path: inside, previous: "" }, roots)).toEqual({ path: inside, previous: null });
    expect(checkedPayload({ path: inside, previous: inside }, roots)).toEqual({ path: inside, previous: inside });
  });

  it("hold no payload paths yet: zettel-host offers none of the commands that take a payload", () => {
    const rust = readFileSync(resolve(import.meta.dirname, "../../src-tauri/host/src/commands.rs"), "utf8");
    const offered = rust.slice(rust.indexOf("commands! {"), rust.indexOf("pub static PENDING"));

    // Once one moves out of PENDING (5.4), its payload paths need checking here.
    expect(offered).not.toMatch(/\bpayload\b/);
  });

  it("take a bare file name only", () => {
    expect(refusedArgument("filename", "Zettel-Backup.zip", roots)).toBeNull();
    for (const name of ["../x.zip", "a/b.zip", "a\\b.zip", "C:x.zip", "..", ""]) expect(refusedArgument("filename", name, roots), name).toMatch(/kein Dateiname/);
  });
});
