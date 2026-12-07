import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import hostCommands from "$lib/host-commands.json";
import { createCallQueue, type NodeDatabase } from "$lib/db/driver-node";
import { buildInvoicePayload } from "$lib/sidecar/invoice";
import { buildOfferPayload } from "$lib/sidecar/offer";
import { buildReminderPayload } from "$lib/sidecar/reminder";
import {
  checkedArguments,
  checkedDocument,
  checkedPayload,
  HOST_ARCHIVE_ARGS,
  HOST_DOCUMENT_ARGS,
  HOST_NAME_ARGS,
  HOST_PATH_ARGS,
  HOST_READING_DOCUMENT_COMMANDS,
  HOST_STORED_PATH_ARGS,
  HOST_VALUE_ARGS,
  HOST_WRITING_DOCUMENT_COMMANDS,
  asServerCall,
  host,
  isAtOrBelow,
  isPathLikeField,
  isWin32Ambiguous,
  layoutProblem,
  refusedArgument,
  rootsOf,
  TENANTS_DIR,
  useHostProcess,
  VALIDATOR_WORK_FOLDER,
} from "./core-host";
import type { HostProcess } from "./zettel-host";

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
    const classified = [...HOST_PATH_ARGS, ...HOST_STORED_PATH_ARGS, ...HOST_NAME_ARGS, ...HOST_VALUE_ARGS, ...HOST_DOCUMENT_ARGS];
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
    const ambiguous = ["C:\\Zettel\\Link.\\a.pdf", "C:\\Zettel\\Link \\a.pdf", "C:\\Zettel\\a.pdf:s", "C:\\Zettel\\nul", "C:\\Zettel\\Aux.pdf", "C:\\Zettel\\com1 .txt", "C:\\Zettel\\CON .pdf", "C:\\Zettel\\COM¹.pdf", "C:\\Zettel\\CONOUT$", "C:\\Zettel\\conin$.pdf", "\\\\nas\\share\\a.pdf", "\\\\?\\C:\\a.pdf", "\\Zettel\\a.pdf", "C:a.pdf"];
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

  it("take the stored paths of a Jahresarchiv wherever they point: relative, inside the data set or absolute from another machine", () => {
    const stored = ["Steuer/UStVA/2025/Protokoll.pdf", "Eingangsrechnungen/Acme/Beleg 1.pdf", join(documents, "Rechnungen", "RE-1.pdf"), join(base, "state", "devices.json"), "D:/Zettel/Rechnungen/RE-0.pdf"];

    expect(refusedArgument("files", stored, roots)).toBeNull();
    expect(refusedArgument("files", [], roots)).toBeNull();
  });

  it("refuse a stored path that is empty, has a . or .. segment or is no text", () => {
    const refused = ["", "../state/devices.json", "Steuer/../../state/devices.json", "./a.pdf", "Steuer/.", `${documents}/Rechnungen/../../state/devices.json`, 7];

    for (const path of refused) expect(refusedArgument("files", ["Steuer/ok.pdf", path], roots), String(path)).toMatch(outside);
  });

  it.runIf(process.platform === "win32")("refuse a stored path that Win32 opens as something else: a share, a device, a stream, a trailing dot or space, no drive letter", () => {
    const ambiguous = ["Steuer/NUL", "Steuer\\aux.pdf", "Steuer./a.pdf", "Steuer /a.pdf", "a.pdf:versteckt", "C:a.pdf", "\\\\203.0.113.5\\s\\a.pdf", "\\\\?\\C:\\a.pdf", "\\\\.\\C:\\a.pdf", "//203.0.113.5/s/a.pdf", "\\a.pdf", "C:\\Zettel\\a.pdf:s", "C:\\Zettel\\nul"];

    for (const path of ambiguous) expect(refusedArgument("files", [path], roots), path).toMatch(outside);
  });

  it("name `files` only for the Jahresarchiv, the one command that reads stored paths", () => {
    const withStoredPaths = hostCommands.commands.filter((command) => command.args.some((name) => HOST_STORED_PATH_ARGS.has(name))).map((command) => command.name);

    expect(withStoredPaths).toEqual(["write_year_archive"]);
  });

  it("let a command write only into the archives folder where it is listed for that, and each listed one exists", () => {
    const archives = rootsOf(join(base, "cache", "archives"));
    const archive = (target: string) => () => checkedArguments("write_year_archive", { target, texts: [], files: [] }, rootsOf(documents, join(base, "cache")), null, archives);

    expect(archive(join(base, "cache", "archives", "Jahresarchiv.zip"))).not.toThrow();
    const refused = [
      join(base, "cache", "Jahresarchiv.zip"),
      join(base, "cache", "pdf-preview", "Vorschau-Rechnung-1.pdf"),
      join(documents, "archiv.zip"),
      join(base, "archiv.zip"),
      join(base, "cache", "archives"),
      join(base, "cache", "archives", "..", "Jahresarchiv.zip"),
      "Jahresarchiv.zip",
    ];
    for (const target of refused) expect(archive(target), target).toThrow(/Archiv-Ordner|nicht im Datenbestand/);
    for (const [command, name] of HOST_ARCHIVE_ARGS) {
      expect(hostCommands.commands.find((c) => c.name === command)?.args, command).toContain(name);
      expect(HOST_PATH_ARGS.has(name), name).toBe(true);
    }
  });

  it("take a bare file name only", () => {
    expect(refusedArgument("filename", "Zettel-Backup.zip", roots)).toBeNull();
    for (const name of ["../x.zip", "a/b.zip", "a\\b.zip", "C:x.zip", "..", ""]) expect(refusedArgument("filename", name, roots), name).toMatch(/kein Dateiname/);
  });
});

const SIDECAR = resolve(import.meta.dirname, "../../sidecar");
const documentOf = (outputPath: string, logoPath: string | null = null) => ({ invoice: { number: "RE-1" }, company: { companyName: "Firma", logoPath }, outputPath });

describe("the document a sidecar command renders", () => {
  it("is offered to zettel-host only by commands this file knows, and each of them is a host command", () => {
    const withDocument = hostCommands.commands.filter((command) => command.args.includes("payload")).map((command) => command.name);
    const known = [...HOST_WRITING_DOCUMENT_COMMANDS, ...HOST_READING_DOCUMENT_COMMANDS];

    expect(withDocument.sort()).toEqual(known.sort());
  });

  it("goes to a file inside the data set for a command that writes it", () => {
    const output = join(documents, "Rechnungen", "RE-1.pdf");

    for (const command of HOST_WRITING_DOCUMENT_COMMANDS) {
      expect(checkedDocument(command, documentOf(output), roots), command).toMatchObject({ outputPath: output });
    }
  });

  it("is refused where its output file lies outside the data set, is relative, empty or missing", () => {
    const refused = [join(base, "state", "devices.json"), join(base, "zettel.db"), "RE-1.pdf", `${documents}${sep}Rechnungen${sep}..${sep}..${sep}zettel.db`, "", undefined, 7];

    for (const outputPath of refused) {
      for (const command of HOST_WRITING_DOCUMENT_COMMANDS) {
        expect(() => checkedDocument(command, { ...documentOf("x"), outputPath }, roots), `${command}: ${String(outputPath)}`).toThrow(outside);
      }
    }
  });

  it("is refused where its output file would leave the data set through a link", () => {
    symlinkSync(join(base, "state"), join(documents, "Abkürzung"), "junction");

    expect(() => checkedDocument("generate_invoice", documentOf(join(documents, "Abkürzung", "devices.json")), roots)).toThrow(outside);
  });

  it("loses the output file a command that writes nowhere of the caller's choosing was given", () => {
    for (const command of HOST_READING_DOCUMENT_COMMANDS) {
      for (const outputPath of ["", join(base, "zettel.db"), join(documents, "Rechnungen", "x.pdf")]) {
        expect(checkedDocument(command, documentOf(outputPath), roots), command).not.toHaveProperty("outputPath");
      }
    }
  });

  it("keeps a logo inside the data set and leaves out any other, as the sidecar leaves out a logo it cannot read", () => {
    const inside = join(documents, "logo.png");
    const output = join(documents, "Rechnungen", "RE-1.pdf");
    symlinkSync(join(base, "state"), join(documents, "Abkürzung"), "junction");

    const logoOf = (logoPath: string | null) => (checkedDocument("generate_invoice", documentOf(output, logoPath), roots).company as { logoPath: unknown }).logoPath;

    expect(logoOf(inside)).toBe(inside);
    expect(logoOf(null)).toBeNull();
    for (const logoPath of [join(base, "state", "devices.json"), "C:\\Users\\x\\Pictures\\logo.png", "logo.png", "~/logo.png", join(documents, "Abkürzung", "devices.json"), `${documents}${sep}..${sep}zettel.db`]) {
      expect(logoOf(logoPath), logoPath).toBeNull();
    }
    expect(checkedDocument("render_document_html", documentOf("", join(base, "zettel.db")), roots).company).toEqual({ companyName: "Firma", logoPath: null });
  });

  it("is refused with a field named like a path that this file does not know", () => {
    const output = join(documents, "Rechnungen", "RE-1.pdf");
    const strays = [{ invoice: { pdfPath: "/etc/passwd" } }, { customer: { logoUrl: "file:///etc/passwd" } }, { items: [{ attachment_file: "/etc/passwd" }] }, { settings: { fontDir: "/usr" } }, { xmlPath: "x" }];

    for (const stray of strays) {
      expect(() => checkedDocument("generate_invoice", { ...documentOf(output), ...stray }, roots), JSON.stringify(stray)).toThrow(/Unbekanntes Pfadfeld/);
    }
  });

  it("is refused with a path-like field in any spelling", () => {
    const output = join(documents, "Rechnungen", "RE-1.pdf");

    for (const name of ["logoURL", "logo_URL", "LOGO_PATH", "logo-path", "logopath", "logoPathname", "attachmentFileName", "Source-Dir"]) {
      expect(() => checkedDocument("generate_invoice", { ...documentOf(output), customer: { [name]: "file:///etc/passwd" } }, roots), name).toThrow(/Unbekanntes Pfadfeld/);
    }
    expect(() => checkedDocument("generate_invoice", { ...documentOf(output), customer: { profile: "en16931", zugferdProfile: "basic" } }, roots)).not.toThrow();
  });

  it("is refused where the company is not an object, which the sidecar would copy into a dict with a logo of its own", () => {
    const output = join(documents, "Rechnungen", "RE-1.pdf");
    const outsideLogo = join(base, "state", "devices.json");

    for (const company of [[["logoPath", outsideLogo]], [{ logoPath: outsideLogo }], "logoPath", null, 7]) {
      expect(() => checkedDocument("generate_invoice", { invoice: {}, company, outputPath: output }, roots), JSON.stringify(company)).toThrow(/Firmendaten.*müssen ein Objekt sein/);
    }
  });

  it("is refused when it is no object, or when the command takes no document", () => {
    for (const document of [null, "x", [1], undefined]) {
      expect(() => checkedDocument("generate_invoice", document, roots)).toThrow(/müssen ein Objekt sein/);
    }
    expect(() => checkedDocument("list_inbox", { outputPath: join(documents, "x.pdf") }, roots)).toThrow(/kein Befehl mit Dokument-Nutzdaten/);
  });

  it("passes the payloads the app builds and the sidecar's own test payloads", () => {
    const output = join(documents, "Rechnungen", "RE-1.pdf");
    const company = { companyName: "Firma", ownerName: "", email: "", pdfTheme: "classic", logoPath: join(documents, "logo.png") } as never;
    const built = [
      ["generate_invoice", buildInvoicePayload({ invoice: { number: "RE-1", total: 1, issueDate: 0 } as never, items: [], customer: { name: "Kunde" } as never, company, outputPath: output, correctsInvoice: null })],
      ["generate_offer", buildOfferPayload({ offer: { number: "AN-1", total: 1, issueDate: 0 } as never, items: [], customer: { name: "Kunde" } as never, company, outputPath: output })],
      ["generate_reminder", buildReminderPayload({ reminder: { number: "MA-1", level: "reminder" } as never, invoice: {} as never, snapshot: {} as never, company, outputPath: output })],
    ] as const;
    for (const [command, payload] of built) {
      expect(checkedDocument(command, payload, roots), command).toMatchObject({ outputPath: output, company: { logoPath: join(documents, "logo.png") } });
    }

    for (const name of readdirSync(join(SIDECAR, "test-payloads")).filter((file) => file.endsWith(".json"))) {
      const { command, payload } = JSON.parse(readFileSync(join(SIDECAR, "test-payloads", name), "utf8"));
      expect(() => checkedDocument(command, { ...payload, outputPath: output }, roots), name).not.toThrow();
    }
  });

  it("is checked by every path of the sidecar's sources: no field it reads as a file is unknown here", () => {
    const sources = [join(SIDECAR, "main.py"), ...["invoice", "bank"].flatMap((folder) => readdirSync(join(SIDECAR, folder)).filter((file) => file.endsWith(".py")).map((file) => join(SIDECAR, folder, file)))];
    const keys = new Set<string>();
    for (const source of sources) {
      for (const [, key] of readFileSync(source, "utf8").matchAll(/(?:_require\(payload,\s*|\.get\(|\[)\s*["']([a-z][A-Za-z_]*)["']/g)) {
        if (isPathLikeField(key)) keys.add(key);
      }
    }

    // pdfPath, xmlPath and path are host arguments (HOST_PATH_ARGS); outputPath and logoPath are
    // fields of the document; logoDataUri the sidecar sets itself (a caller's is refused as unknown).
    // A new name here needs a decision in core-host.ts first.
    expect([...keys].sort()).toEqual(["logoDataUri", "logoPath", "outputPath", "path", "pdfPath", "xmlPath"]);
  });
});

describe("isPathLikeField", () => {
  it("takes a name that ends in a path word, whatever its case or separator", () => {
    for (const name of ["path", "logoPath", "xml_file", "LOGO_PATH", "logo-path", "logopath", "logoURL", "logo_URL", "logoPathname", "pathName", "fileName", "sourceDir", "outputDirectory", "folder", "logoHref", "imgSrc", "logoDataUri"]) {
      expect(isPathLikeField(name), name).toBe(true);
    }
  });

  it("leaves a name alone that only ends like one", () => {
    for (const name of ["profile", "zugferdProfile", "ZUGFERD_PROFILE", "number", "companyName", "iban"]) {
      expect(isPathLikeField(name), name).toBe(false);
    }
  });
});

describe("isAtOrBelow, for checks that refuse", () => {
  it("counts the root itself, what lies below it and what is still to be written there", () => {
    const backups = rootsOf(join(documents, "Backups"));

    expect([join(documents, "Backups"), join(documents, "Backups", "a.zip"), join(documents, "Backups", "neu", "b.zip")].map((path) => isAtOrBelow(path, backups))).toEqual([true, true, true]);
    expect([documents, join(documents, "Backups-alt", "a.zip"), join(documents, "Rechnungen", "RE-1.pdf")].map((path) => isAtOrBelow(path, backups))).toEqual([false, false, false]);
  });

  it("follows a link into the root, also for a file not yet there", () => {
    mkdirSync(join(documents, "Backups"));
    symlinkSync(join(documents, "Backups"), join(documents, "Alias"), "junction");

    expect(isAtOrBelow(join(documents, "Alias", "neu.zip"), rootsOf(join(documents, "Backups")))).toBe(true);
  });

  it("counts a link whose target is not there yet as inside: a write would follow it", () => {
    mkdirSync(join(documents, "Backups"));
    symlinkSync(join(documents, "Backups", "neu"), join(documents, "Rechnungen", "Link"), "junction");

    expect(isAtOrBelow(join(documents, "Rechnungen", "Link"), rootsOf(join(documents, "Backups")))).toBe(true);
  });
});

describe("layoutProblem", () => {
  const layout = (documents: string, cache = join(base, "cache")) => ({ documents, cache, state: join(base, "state"), database: join(base, "zettel.db") });
  const OVERLAP = /^Die Ordner des Servers überschneiden sich: /;

  it("passes the server's own layout and a documents folder elsewhere", () => {
    expect(layoutProblem(layout(documents))).toBeNull();
    expect(layoutProblem(layout(join(tmpdir(), "anderswo", "Zettel")))).toBeNull();
  });

  it("refuses documents or a cache that hold or lie in the state, or hold the database", () => {
    for (const refused of [layout(base), layout(join(base, "state")), layout(join(base, "state", "documents")), layout(documents, base)]) {
      expect(layoutProblem(refused)).toMatch(OVERLAP);
    }
    expect(layoutProblem({ ...layout(documents), database: join(documents, "zettel.db") })).toMatch(OVERLAP);
  });

  it("names a folder that does not resolve, a link into nowhere, instead of failing on it", () => {
    symlinkSync(join(base, "gibt-es-nicht"), join(base, "Dokumente"), "junction");

    expect(layoutProblem(layout(join(base, "Dokumente")))).toBe(`Der Ordner ${join(base, "Dokumente")} lässt sich nicht auflösen (ein Link ins Leere?).`);
  });

  it("refuses a documents folder linked into the state", () => {
    symlinkSync(join(base, "state"), join(base, "Dokumente"), "junction");

    expect(layoutProblem(layout(join(base, "Dokumente")))).toMatch(OVERLAP);
  });
});

describe("host.call on the server", () => {
  const forwarded = vi.fn(async (_command: string, _payload: object, _caller: string) => ({ success: true }));

  beforeEach(() => {
    forwarded.mockClear();
    useHostProcess({ call: forwarded } as unknown as HostProcess, {
      documents,
      uploads: join(base, "uploads"),
      cache: join(base, "cache"),
      archives: join(base, "cache", "archives"),
      desktopUploads: join(base, "cache", "uploads"),
    });
  });

  afterEach(() => useHostProcess(null));

  it("lets no mark of the server's own reach a device's call queued behind it", async () => {
    const queue = createCallQueue({} as NodeDatabase);
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));

    const own = queue.exclusive(() => asServerCall(async () => (await gate, host.call("list_inbox", {}))));
    const device = queue.exclusive(() => host.call("list_inbox", {}));
    release();
    await Promise.all([own, device]);

    expect(forwarded.mock.calls.map(([, , caller]) => caller)).toEqual(["server", "device"]);
  });

  it("sends a call it is not told is the server's own as a device's, which names no phone upload", async () => {
    const photo = join(base, "uploads", "id", "foto.jpg");

    await expect(host.call("add_to_inbox", { paths: [photo] })).rejects.toThrow(/nicht im Datenbestand/);
    await host.call("list_inbox", {});
    await asServerCall(() => host.call("add_to_inbox", { paths: [photo] }));

    expect(forwarded.mock.calls).toEqual([
      ["list_inbox", {}, "device"],
      ["add_to_inbox", { paths: [photo] }, "server"],
    ]);
  });

  it("keeps the documents of the desktop app's other tenants out of reach, the folder itself included", async () => {
    const other = join(documents, TENANTS_DIR, "abc", "Rechnungen", "RE-1.pdf");
    mkdirSync(join(other, ".."), { recursive: true });
    writeFileSync(other, "%PDF");
    const refused = [
      host.call("list_pdf_versions", { path: other }),
      host.call("list_pdf_versions", { path: join(documents, TENANTS_DIR) }),
      host.call("list_pdf_versions", { path: other }),
    ];

    for (const call of refused) await expect(call).rejects.toThrow(/nicht im Datenbestand/);
    expect(forwarded).not.toHaveBeenCalled();
    await host.call("list_pdf_versions", { path: join(documents, "Rechnungen", "RE-1.pdf") });
    expect(forwarded).toHaveBeenCalledTimes(1);
  });

  it("sends a sidecar command the document without a logo and an output file it did not check", async () => {
    const output = join(documents, "Rechnungen", "RE-1.pdf");

    await host.call("generate_invoice", { payload: documentOf(output, join(base, "zettel.db")) });
    await host.call("render_document_html", { payload: documentOf("", join(documents, "logo.png")) });

    expect(forwarded.mock.calls).toEqual([
      ["generate_invoice", { payload: { invoice: { number: "RE-1" }, company: { companyName: "Firma", logoPath: null }, outputPath: output } }, "device"],
      ["render_document_html", { payload: { invoice: { number: "RE-1" }, company: { companyName: "Firma", logoPath: join(documents, "logo.png") } } }, "device"],
    ]);
  });

  it("never lets a refused sidecar call reach zettel-host", async () => {
    const refused = [
      host.call("generate_invoice", { payload: documentOf(join(base, "zettel.db")) }),
      host.call("generate_xrechnung", { payload: documentOf(join(documents, "..", "zettel.db")) }),
      host.call("generate_offer", { payload: { ...documentOf(join(documents, "Angebote", "AN-1.pdf")), settings: { fontPath: "/usr/share/fonts" } } }),
      host.call("extract_zugferd", { pdfPath: join(base, "zettel.db") }),
      host.call("parse_bank_statement", { path: join(base, "state", "devices.json"), format: "auto" }),
    ];

    for (const call of refused) await expect(call).rejects.toThrow(/nicht im Datenbestand|Unbekanntes Pfadfeld/);
    expect(forwarded).not.toHaveBeenCalled();
  });

  it("checks the files the validator and the Jahresarchiv name before zettel-host sees them", async () => {
    const inside = join(documents, "Rechnungen", "RE-1.xml");
    const state = join(base, "state", "devices.json");
    const refused = [
      host.call("validate_einvoice_xml", { xmlPath: state }),
      host.call("validate_einvoice_pdf", { pdfPath: join(documents, "..", "zettel.db") }),
      host.call("validate_einvoice_xml", { xmlPath: "Rechnungen/RE-1.xml" }),
      host.call("write_year_archive", { target: join(base, "archiv.zip"), texts: [], files: [] }),
      host.call("write_year_archive", { target: join(documents, "archiv.zip"), texts: [], files: [] }),
      host.call("write_year_archive", { target: join(base, "cache", "archives", "archiv.zip"), texts: [], files: ["Steuer/../../state/devices.json"] }),
      host.call("write_year_archive", { target: join(base, "cache", "archiv.zip"), texts: [], files: [] }),
    ];

    for (const call of refused) await expect(call).rejects.toThrow(/nicht im Datenbestand|Archiv-Ordner/);
    expect(forwarded).not.toHaveBeenCalled();

    await host.call("validate_einvoice_xml", { xmlPath: inside });
    expect(forwarded).toHaveBeenCalledWith("validate_einvoice_xml", { xmlPath: inside }, "device");
  });

  it("keeps the work folder of the validator and everything below it out of reach of a device, but not the rest of the cache", async () => {
    const work = join(base, "cache", VALIDATOR_WORK_FOLDER);
    mkdirSync(work, { recursive: true });
    mkdirSync(join(base, "cache", "pdf-preview"));
    symlinkSync(work, join(base, "cache", "Abkürzung"), "junction");
    const refused = [
      host.call("validate_einvoice_xml", { xmlPath: join(work, "run-0123456789abcdef", "rechnung.xml") }),
      host.call("validate_einvoice_xml", { xmlPath: join(base, "cache", "Abkürzung", "rechnung.xml") }),
      host.call("validate_einvoice_pdf", { pdfPath: join(work, "x.pdf") }),
    ];

    for (const call of refused) await expect(call).rejects.toThrow(outside);
    expect(forwarded).not.toHaveBeenCalled();

    const preview = join(base, "cache", "pdf-preview", "Vorschau-Rechnung-1.pdf");
    await host.call("extract_zugferd", { pdfPath: preview });
    expect(forwarded).toHaveBeenCalledWith("extract_zugferd", { pdfPath: preview }, "device");
  });

  it("names the work folder of the validator as the core does", () => {
    const core = readFileSync(resolve(import.meta.dirname, "../../src-tauri/core/src/validator.rs"), "utf8");

    expect(core).toContain(`const WORK_ROOT_DIR: &str = "${VALIDATOR_WORK_FOLDER}";`);
  });

  it("sends the stored paths of a Jahresarchiv as they are, relative and foreign absolute ones included", async () => {
    const archive = { target: join(base, "cache", "archives", "Jahresarchiv.zip"), texts: [{ name: "Inhalt.txt", content: "x" }], files: ["Steuer/UStVA/2025/Protokoll.pdf", join(documents, "Rechnungen", "RE-1.pdf"), join(base, "state", "devices.json")] };

    await host.call("write_year_archive", archive);

    expect(forwarded.mock.calls).toEqual([["write_year_archive", archive, "device"]]);
  });

  describe("a file a desktop app uploaded", () => {
    const uploaded = (...names: string[]) => join(base, "cache", "uploads", "id", ...names);

    it("goes only to the commands that read what the user picked", async () => {
      await host.call("import_expense_pdf", { srcPath: uploaded("a.pdf"), vendorSlug: null });
      await host.call("add_to_inbox", { paths: [uploaded("a.pdf"), join(documents, "Eingang", "b.pdf")] });
      await host.call("validate_einvoice_xml", { xmlPath: uploaded("x.xml") });

      expect(forwarded.mock.calls.map(([command]) => command)).toEqual(["import_expense_pdf", "add_to_inbox", "validate_einvoice_xml"]);
    });

    it("is never the file of a command that restores, archives, deletes or writes: a PDF that is also a ZIP stays out of stage_restore", async () => {
      const refused = [
        host.call("stage_restore", { sourceZip: uploaded("backup.zip"), sections: null, password: null }),
        host.call("bundle_backup", { snapshotPath: uploaded("a.db"), targetZip: join(documents, "Backups", "b.zip"), invoiceCount: null, dbSchemaVersion: 1, password: null }),
        host.call("bundle_backup", { snapshotPath: join(documents, "a.db"), targetZip: uploaded("b.zip"), invoiceCount: null, dbSchemaVersion: 1, password: null }),
        host.call("write_year_archive", { target: uploaded("jahr.zip"), texts: [], files: [] }),
        host.call("remove_inbox_file", { path: uploaded("a.pdf") }),
        host.call("restore_pdf_version", { archived: uploaded("a.pdf"), path: join(documents, "Rechnungen", "RE-1.pdf") }),
        host.call("archive_pdf_version", { path: join(documents, "Rechnungen", "RE-1.pdf"), previous: uploaded("a.pdf") }),
        host.call("list_pdf_versions", { path: join(base, "cache", "uploads") }),
      ];

      for (const call of refused) await expect(call).rejects.toThrow(/hochgeladene Datei/);
      expect(forwarded).not.toHaveBeenCalled();
    });

    describe("however the path is spelled or reached", () => {
      const uploadsFolder = () => join(base, "cache", "uploads");
      const refusedAsUploaded = (path: string) => host.call("stage_restore", { sourceZip: path, sections: null, password: null });

      beforeEach(() => {
        mkdirSync(join(uploadsFolder(), "id"), { recursive: true });
        writeFileSync(join(uploadsFolder(), "id", "a.zip"), "PK");
      });

      it("counts a junction or link from another folder into the uploads, for a file there or not yet", async () => {
        const link = join(documents, "Verweis");
        rmSync(link, { recursive: true, force: true });
        try {
          symlinkSync(join(uploadsFolder(), "id"), link, process.platform === "win32" ? "junction" : "dir");
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "EPERM") return;
          throw e;
        }

        await expect(refusedAsUploaded(join(link, "a.zip"))).rejects.toThrow(/hochgeladene Datei/);
        await expect(refusedAsUploaded(join(link, "neu.zip"))).rejects.toThrow(/hochgeladene Datei/);
        await expect(refusedAsUploaded(link)).rejects.toThrow(/hochgeladene Datei/);
        expect(forwarded).not.toHaveBeenCalled();
      });

      it("counts what it cannot place, such as a path through a link that points nowhere", () => {
        const dangling = join(documents, "Nirgends");
        try {
          symlinkSync(join(base, "gibt-es-nicht"), dangling, process.platform === "win32" ? "junction" : "dir");
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "EPERM") return;
          throw e;
        }

        expect(isAtOrBelow(join(dangling, "a.zip"), rootsOf(uploadsFolder()))).toBe(true);
        expect(isAtOrBelow(join(documents, "Rechnungen", "a.zip"), rootsOf(uploadsFolder()))).toBe(false);
        expect(isAtOrBelow(uploadsFolder(), rootsOf(uploadsFolder()))).toBe(true);
        expect(isAtOrBelow(join(uploadsFolder(), "..", "pdf-preview", "a.pdf"), rootsOf(uploadsFolder()))).toBe(false);
      });

      it("counts the folder itself, with a trailing separator, and a file spelled with ..", async () => {
        await expect(refusedAsUploaded(uploadsFolder())).rejects.toThrow(/hochgeladene Datei/);
        await expect(refusedAsUploaded(`${uploadsFolder()}${sep}`)).rejects.toThrow(/hochgeladene Datei/);
        await expect(refusedAsUploaded(join(uploadsFolder(), "id", "..", "id", "a.zip"))).rejects.toThrow(/nicht im Datenbestand|hochgeladene Datei/);
        expect(forwarded).not.toHaveBeenCalled();
      });

      it.runIf(process.platform === "win32")("counts another spelling of the case on a system that ignores it", async () => {
        await expect(refusedAsUploaded(join(base, "CACHE", "Uploads", "ID", "A.ZIP"))).rejects.toThrow(/hochgeladene Datei/);
        await expect(refusedAsUploaded(join(base, "CACHE", "UPLOADS", "neu.zip"))).rejects.toThrow(/hochgeladene Datei/);
      });
    });

    it("forwards an archive without a previous version, or with one outside the data set (left out), as before", async () => {
      const path = join(documents, "Rechnungen", "RE-1.pdf");

      await host.call("archive_pdf_version", { path, previous: null });
      await host.call("archive_pdf_version", { path, previous: join(base, "anderer-rechner", "RE-1.pdf") });

      expect(forwarded.mock.calls).toEqual([
        ["archive_pdf_version", { path, previous: null }, "device"],
        ["archive_pdf_version", { path, previous: null }, "device"],
      ]);
    });

    it("is not the output of a document, and not its logo: the logo goes to documents/Logo on upload", async () => {
      const output = join(documents, "Rechnungen", "RE-1.pdf");

      await expect(host.call("generate_invoice", { payload: documentOf(uploaded("RE-1.pdf")) })).rejects.toThrow(/nicht im Datenbestand/);
      await host.call("generate_invoice", { payload: documentOf(output, uploaded("logo.png")) });
      await host.call("render_document_html", { payload: documentOf("", uploaded("logo.png")) });

      expect(forwarded.mock.calls).toEqual([
        ["generate_invoice", { payload: { invoice: { number: "RE-1" }, company: { companyName: "Firma", logoPath: null }, outputPath: output } }, "device"],
        ["render_document_html", { payload: { invoice: { number: "RE-1" }, company: { companyName: "Firma", logoPath: null } } }, "device"],
      ]);
    });

    it("leaves the rest of the cache to the commands that use it", async () => {
      await host.call("list_pdf_versions", { path: join(base, "cache", "pdf-preview", "Vorschau-Rechnung-1.pdf") });

      expect(forwarded).toHaveBeenCalledOnce();
    });
  });

  describe("from a device, the backups folder", () => {
    const backups = () => join(documents, "Backups");
    const existing = () => join(backups(), "pre-restore-2026-12-07_12-00-00.zip");
    beforeEach(() => {
      mkdirSync(backups());
      writeFileSync(existing(), "Stand davor");
    });

    it("takes a new backup and is read by a restore, nothing else", async () => {
      const added = { snapshotPath: join(base, "cache", "kopie.db"), targetZip: join(backups(), "pre-wipe-2026-12-07_12-00-00.zip"), invoiceCount: null, dbSchemaVersion: 1, password: null };

      await host.call("bundle_backup", added);
      await host.call("stage_restore", { sourceZip: existing(), sections: null, password: null });

      // zettel-host applies the device's rules again (path_rules.rs).
      expect(forwarded.mock.calls.map(([command, , caller]) => [command, caller])).toEqual([
        ["bundle_backup", "device"],
        ["stage_restore", "device"],
      ]);
    });

    it("is never written over, moved or renamed into by a device", async () => {
      const refused: (() => Promise<unknown>)[] = [
        () => host.call("bundle_backup", { snapshotPath: join(base, "cache", "kopie.db"), targetZip: existing(), invoiceCount: null, dbSchemaVersion: 1, password: null }),
        () => host.call("generate_invoice", { payload: documentOf(join(backups(), "RE-1.pdf")) }),
        () => host.call("restore_pdf_version", { archived: join(documents, "Rechnungen", "Versionen", "RE-1.pdf"), path: existing() }),
        () => host.call("restore_pdf_version", { archived: existing(), path: join(documents, "Rechnungen", "RE-1.pdf") }),
        () => host.call("archive_pdf_version", { path: existing(), previous: null }),
      ];

      for (const call of refused) await expect(call()).rejects.toThrow(/nur neue Backups anlegen/);
      expect(forwarded).not.toHaveBeenCalled();
    });

    it("is left out where a device may only point at it: a previous PDF, a logo", async () => {
      await host.call("archive_pdf_version", { path: join(documents, "Rechnungen", "RE-1.pdf"), previous: existing() });
      await host.call("render_document_html", { payload: documentOf("", existing()) });

      expect(forwarded.mock.calls).toEqual([
        ["archive_pdf_version", { path: join(documents, "Rechnungen", "RE-1.pdf"), previous: null }, "device"],
        ["render_document_html", { payload: { invoice: { number: "RE-1" }, company: { companyName: "Firma", logoPath: null } } }, "device"],
      ]);
    });

    const bundleTo = (targetZip: string) => () =>
      host.call("bundle_backup", { snapshotPath: join(base, "cache", "kopie.db"), targetZip, invoiceCount: null, dbSchemaVersion: 1, password: null });

    it("is not reached through a link into it either", async () => {
      const alias = join(documents, "Alias");
      symlinkSync(backups(), alias, "junction");
      const throughAlias = join(alias, "pre-restore-2026-12-07_12-00-00.zip");

      await expect(bundleTo(throughAlias)()).rejects.toThrow(/nur neue Backups anlegen/);
      await expect(host.call("archive_pdf_version", { path: throughAlias, previous: null })).rejects.toThrow(/nur neue Backups anlegen/);
      expect(forwarded).not.toHaveBeenCalled();
    });

    it("is not reached in another spelling where the file system ignores case", async (context) => {
      if (!existsSync(join(documents, "BACKUPS"))) context.skip();

      await expect(bundleTo(join(documents, "backups", "pre-restore-2026-12-07_12-00-00.zip"))()).rejects.toThrow(/nur neue Backups anlegen/);
      expect(forwarded).not.toHaveBeenCalled();
    });

    it("is not reached in a spelling Windows shortens either", async (context) => {
      if (process.platform !== "win32") context.skip();
      // Win32 drops the trailing dot, so zettel-host opens Backups\… where Node finds nothing.
      const dotted = join(documents, "Backups.", "pre-restore-2026-12-07_12-00-00.zip");

      await expect(bundleTo(dotted)()).rejects.toThrow();
      await expect(host.call("archive_pdf_version", { path: dotted, previous: null })).rejects.toThrow();
      expect(forwarded).not.toHaveBeenCalled();
    });

    it("is itself no target of a device", async () => {
      await expect(bundleTo(backups())()).rejects.toThrow(/nur neue Backups anlegen/);
      await expect(host.call("archive_pdf_version", { path: backups(), previous: null })).rejects.toThrow(/nur neue Backups anlegen/);
      expect(forwarded).not.toHaveBeenCalled();
    });

    it("stays the server's own for the calls it marks as its own", async () => {
      await asServerCall(() => host.call("bundle_backup", { snapshotPath: join(base, "cache", "kopie.db"), targetZip: existing(), invoiceCount: null, dbSchemaVersion: 1, password: null }));

      expect(forwarded.mock.calls.map(([, , caller]) => caller)).toEqual(["server"]);
    });
  });

  it("refuses a document on a command it does not know as one, before anything is sent", () => {
    expect(() => checkedArguments("list_inbox", { payload: { outputPath: join(documents, "x.pdf") } }, roots)).toThrow(/kein Befehl mit Dokument-Nutzdaten/);
  });
});
