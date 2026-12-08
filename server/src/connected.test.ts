/**
 * The desktop app connected to a Zettel Server (plan 5.2), end to end. This file imports the core
 * as the app does, through the wrappers of `core/wrappers.ts` (Vitest project "connected"), and sends
 * the calls over HTTP to a server bundle in its own process, on its own database file. This process
 * has no database: whatever the wrappers do not send fails instead of reaching one.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { CallResult, WireCall } from "$lib/core/codec";
import { LOCAL_ONLY_MESSAGE, useCoreTransport, type CoreSend } from "$lib/core/transport";
import { guardCoreSend, NOTHING_SENT, requireUsableLink, type ConnectionView } from "$lib/device/connection-state";
import { writeDatabaseCopy } from "$lib/db/database-copy";
import { DatabaseSync } from "node:sqlite";
import { listYears } from "$lib/db/doc-queries";
import { cancelInvoice, createInvoice, getInvoiceYears } from "$lib/db/invoices";
import { pathForCore, pickFiles, useUploadGate, type PickedFile, type UploadPurpose } from "$lib/device/upload";
import { HOST_PATH_ORIGINS } from "$lib/host-path-origins";
import { addToInbox, inboxContains } from "$lib/inbox";
import { importFilingProtocol } from "$lib/documents";
import { recordPendingEricFiling } from "$lib/elster/eric-pending";
import { recognizeDocumentText } from "$lib/device/text-recognition";
import { euerSubmission, ustSubmission, ustvaSubmission, zmSubmission, type EricSubmission, type PendingEricFiling } from "$lib/elster/eric";
import { euerXmlProblems } from "$lib/elster/euer-xml";
import { buildEuerReport } from "$lib/reports/euer-load";
import { loadUstvaPeriod } from "$lib/reports/ustva";
import { loadVatAnnualReturn } from "$lib/reports/vat-annual";
import { buildZmReport, loadIntraEuInvoicesForYears } from "$lib/reports/zm";
import { parseBankStatement } from "$lib/sidecar/bank";
import { extractEinvoiceXml, extractTextPdf, extractZugferd, importExpensePdf, importTransactionDocument } from "$lib/sidecar/extract";
import { writeYearArchive } from "$lib/reports/year-archive";
import { previewInvoicePdf } from "$lib/sidecar/invoice";
import { validatePdf, validateXml } from "$lib/validator";
import { loadProjectTimeFigures } from "$lib/db/project-overview";
import { createCustomer, listCustomers, loadSettings } from "$lib/db/queries";
import { exportPath } from "$lib/documents";
import { runDangerAction } from "../../src/routes/settings/danger-run";
import { version } from "../package.json";
import { pendingHostCommands } from "./testing/pending-commands.mjs";
import { BUNDLE_NAME, serverBuildConfig } from "../vite.config.ts";

/**
 * Stand-ins in JavaScript for the Rust commands of the device part, so that the webview's code runs against a real
 * server (set up in `beforeAll`): the dialog returns what the test lets the user choose, each file gets a handle, and a
 * handle sends its file once; a path is never taken. They copy what Rust does without testing it: Rust's own tests do
 * that (`picked_files.rs`, `core_upload.rs`, `eric/pending.rs` for keeping, claiming and forgetting sends,
 * `upload_protocol` in `eric/mod.rs` for the protocol going only to its own server, `recognize_from_server` in
 * `ocr.rs` for original or download, `local_reads.rs` for the rule of a paired app). What this file tests is the
 * webview and the server.
 */
const rust = vi.hoisted(() => ({
  chosen: [] as string[],
  pick: null as null | (() => Promise<unknown>),
  upload: null as null | ((args: { handle: string; purpose: string }) => Promise<unknown>),
  /** The ERiC protocols this computer keeps (`eric/pending.rs`), by the send's id; sent by id, never by a path of the webview. */
  keptProtocols: new Map<string, string>(),
  sendFile: null as null | ((path: string, purpose: string) => Promise<unknown>),
  forgotten: [] as string[],
  /** What `ocr::recognize_server_file` does: the original of a file sent from here, or a download it removes again. */
  recognize: null as null | ((path: string) => Promise<unknown>),
  originals: new Map<string, string>(),
  downloads: [] as string[],
  /** What the connection watch knows of the link (5.9), for the requests that are not core calls. */
  link: { state: "connected", info: {} } as Record<string, unknown>,
}));
vi.mock("$lib/device/connection-watch.svelte", () => ({ connectionWatch: { known: async () => rust.link, requestFailed: () => undefined } }));
vi.mock("$lib/device/commands", () => ({
  device: {
    call: (command: string, args: { handle: string; purpose: string } & { id: string }) => {
      if (command === "pick_files") return rust.pick!();
      if (command === "upload_to_server") return rust.upload!(args);
      if (command === "eric_upload_protocol") return rust.sendFile!(rust.keptProtocols.get(args.id)!, "protocol");
      if (command === "eric_claim_filing") return Promise.resolve("claimed");
      if (command === "eric_release_filing") return Promise.resolve();
      if (command === "eric_forget_filing") return Promise.resolve(void rust.forgotten.push(args.id));
      if (command === "recognize_server_file") return rust.recognize!((args as unknown as { path: string }).path);
      return Promise.reject(new Error(`Kein Geräte-Befehl im Test: ${command}`));
    },
  },
}));

const here = import.meta.dirname;
let tempDir: string;
/** The file the fake host notes what it read in (outside the data directory). */
const HOST_READS = () => join(tempDir, "host-reads.jsonl");
let server: ChildProcess;
let send: CoreSend;
let access: { port: number; token: string };
const requests: WireCall[][] = [];

/** Builds `testing/connected-server.ts` like the server bundle and starts it; resolves its port and a desktop token. */
async function startServerProcess(): Promise<{ port: number; token: string }> {
  const config = serverBuildConfig(join(tempDir, "bundle"), { web: "empty" });
  await build({ ...config, build: { ...config.build, ssr: resolve(here, "testing/connected-server.ts") } });
  server = spawn(process.execPath, [join(tempDir, "bundle", BUNDLE_NAME), join(tempDir, "daten"), resolve(here, "testing/fake-zettel-host.mjs")], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, FAKE_HOST_READS: HOST_READS() },
  });
  const [line] = await Promise.race([
    createInterface({ input: server.stdout! })[Symbol.asyncIterator]().next().then((r) => [r.value as string]),
    new Promise<never>((_, reject) => server.once("exit", (code) => reject(new Error(`Server beendet (${code})`)))),
  ]);
  return JSON.parse(line);
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "zettel-connected-"));
  const { port, token } = (access = await startServerProcess());
  const handles = new Map<string, string>();
  rust.pick = async () =>
    rust.chosen.map((path) => {
      const handle = randomBytes(16).toString("hex");
      handles.set(handle, path);
      return { handle, path, name: basename(path) };
    });
  rust.upload = async ({ handle, purpose }) => {
    const path = handles.get(handle);
    if (!path) throw new Error("Diese Auswahl gibt es nicht mehr; bitte die Datei noch einmal wählen.");
    handles.delete(handle);
    const uploaded = (await rust.sendFile!(path, purpose)) as { path: string };
    rust.originals.set(uploaded.path, path);
    return uploaded;
  };
  rust.recognize = async (path) => {
    const original = rust.originals.get(path);
    if (original) return { supported: true, text: readFileSync(original, "latin1") };
    rust.downloads.push(path);
    const file = await download(path);
    if (file.status !== 200) throw new Error((JSON.parse(file.bytes.toString()) as { error: { message: string } }).error.message);
    const folder = mkdtempSync(join(tempDir, "server-files-"));
    try {
      writeFileSync(join(folder, basename(path)), file.bytes);
      return { supported: true, text: readFileSync(join(folder, basename(path)), "latin1") };
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  };
  rust.sendFile = async (path, purpose) => {
    const query = new URLSearchParams({ purpose, name: basename(path) });
    const res = await fetch(`http://127.0.0.1:${port}/api/desktop/uploads?${query}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" },
      body: readFileSync(path),
    });
    const body = (await res.json()) as { error?: { message: string } };
    if (!res.ok) throw new Error(body.error!.message);
    return body;
  };
  send = async (calls) => {
    requests.push(calls);
    const res = await fetch(`http://127.0.0.1:${port}/api/core/calls`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ version, calls }),
    });
    const body = (await res.json()) as { results: CallResult[]; error: { message: string } };
    if (!res.ok) throw new Error(body.error.message);
    return body.results;
  };
});

afterAll(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    server.stdin!.end();
    await exited;
  }
  rmSync(tempDir, { recursive: true, force: true });
});

afterEach(() => {
  useCoreTransport(null);
  useUploadGate(null);
  requests.length = 0;
});

const customer = (name: string) => ({
  name,
  street: "Hauptstr. 1",
  postalCode: "10115",
  city: "Berlin",
  country: "DE",
  contactPerson: null,
  email: null,
  phone: null,
  vatId: null,
  notes: null,
});

describe("a connected desktop app", () => {
  it("runs the core's calls on the server and gets back what the core returned", async () => {
    useCoreTransport(send);

    const id = await createCustomer(customer("Acme GmbH"));

    expect(typeof id).toBe("number");
    expect((await listCustomers()).map((c) => c.name)).toContain("Acme GmbH");
    expect(await loadProjectTimeFigures()).toBeInstanceOf(Map);
  });

  it("sends the calls of one tick in one request", async () => {
    useCoreTransport(send);

    await Promise.all([listCustomers(), getInvoiceYears(), loadProjectTimeFigures()]);

    expect(requests.map((r) => r.map((c) => c.name))).toEqual([["listCustomers", "getInvoiceYears", "loadProjectTimeFigures"]]);
  });

  it("gets the core's message for a call it rejects", async () => {
    useCoreTransport(send);

    await expect(cancelInvoice(999)).rejects.toThrow("Rechnung 999 nicht gefunden.");
  });

  it("reaches no database with a call the wrappers do not send", async () => {
    useCoreTransport(send);

    await expect(listYears("invoices")).rejects.toThrow("Keine Datenbank verbunden.");
    expect(requests).toEqual([]);
  });

  it("keeps a call that needs this device's database off the server", async () => {
    useCoreTransport(send);

    await expect(writeDatabaseCopy(join(tempDir, "kopie.db"))).rejects.toThrow(LOCAL_ONLY_MESSAGE);
    expect(requests).toEqual([]);
  });

  it("calls locally again without the transport, where this process has no database", async () => {
    await expect(listCustomers()).rejects.toThrow("Keine Datenbank verbunden.");
    expect(requests).toEqual([]);
  });
});

type Place = { purpose: UploadPurpose; file: string; content: Buffer; run: (corePath: string) => Promise<unknown>; copy?: (result: unknown) => string };
const PDF = (tag: string) => Buffer.from(`%PDF-1.7\n${tag}\n`);
const XML = (tag: string) => Buffer.from(`<?xml version="1.0"?><Invoice><!-- ${tag} --></Invoice>`);
const documents = () => join(tempDir, "daten", "documents");

/** Every host command that takes a file the user picks on this computer, as the place that calls it does. */
const PLACES: Record<string, Place> = {
  extract_zugferd: { purpose: "document", file: "Rechnung.pdf", content: PDF("zugferd"), run: (path) => extractZugferd(path) },
  extract_text_pdf: { purpose: "document", file: "Rechnung.pdf", content: PDF("text"), run: (path) => extractTextPdf(path) },
  extract_einvoice_xml: { purpose: "document", file: "xrechnung.xml", content: XML("einvoice"), run: (path) => extractEinvoiceXml(path) },
  parse_bank_statement: { purpose: "statement", file: "umsatz.sta", content: Buffer.from(":20:STARTUMS\r\n"), run: (path) => parseBankStatement(path, "auto") },
  inbox_contains: { purpose: "document", file: "Rechnung.pdf", content: PDF("contains"), run: (path) => inboxContains(path) },
  add_to_inbox: { purpose: "document", file: "Eingang-neu.pdf", content: PDF("inbox"), run: (path) => addToInbox([path]), copy: (result) => (result as string[])[0] },
  import_expense_pdf: { purpose: "document", file: "Telekom Dezember.pdf", content: PDF("expense"), run: (path) => importExpensePdf(path, "telekom"), copy: (result) => result as string },
  import_transaction_document: { purpose: "document", file: "Kassenbon.pdf", content: PDF("transaction"), run: (path) => importTransactionDocument(path, 2026), copy: (result) => result as string },
  import_filing_protocol: { purpose: "protocol", file: "ustva-protokoll.pdf", content: PDF("protocol"), run: (path) => importFilingProtocol(path, "ustva", 2026), copy: (result) => join(documents(), result as string) },
  validate_einvoice_xml: { purpose: "document", file: "xrechnung.xml", content: XML("validate"), run: (path) => validateXml(path) },
  validate_einvoice_pdf: { purpose: "document", file: "factur-x.pdf", content: PDF("validate"), run: (path) => validatePdf(path) },
};

/** The commands the real zettel-host still refuses (`PENDING`); the stand-in refuses them alike. */
const PENDING = new Set(pendingHostCommands().map(({ name }) => name));

const sha256 = (content: Buffer) => createHash("sha256").update(content).digest("hex");
const hostReads = () =>
  (existsSync(HOST_READS()) ? readFileSync(HOST_READS(), "utf8") : "")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { command: string; path: string; size: number; sha256: string } & { payload?: Record<string, unknown>; refused?: string });

/** The user chooses a file in the dialog of Rust. */
async function pick(path: string): Promise<PickedFile> {
  rust.chosen = [path];
  const [file] = await pickFiles({});
  return file;
}

/** A file on "this computer": outside everything the server holds. */
function fileOnThisComputer(name: string, content: Buffer): string {
  const dir = join(tempDir, "computer");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

describe("a connected desktop app with files of its own computer", () => {
  it("has a place for every host command that takes a file picked here", () => {
    const uploads = Object.entries(HOST_PATH_ORIGINS)
      .filter(([, args]) => Object.values(args).includes("upload"))
      .map(([command]) => command);

    expect(Object.keys(PLACES).sort()).toEqual(uploads.sort());
  });

  it.each(Object.entries(PLACES))("%s reads the copy the server keeps, byte for byte", async (command, place) => {
    useCoreTransport(send);
    const local = fileOnThisComputer(place.file, place.content);

    const corePath = await pathForCore(await pick(local), place.purpose);
    expect(corePath).not.toBe(local);
    expect(corePath.startsWith(join(tempDir, "daten", "cache", "uploads"))).toBe(true);

    if (PENDING.has(command)) {
      // The server path got through the server's checks to the host, which does not offer the command yet.
      await expect(place.run(corePath)).rejects.toThrow("noch nicht verfügbar");
      expect(hostReads().some((entry) => entry.command === command && entry.refused === "NOT_AVAILABLE" && Object.values(entry.payload ?? {}).includes(corePath))).toBe(true);
      return;
    }
    const result = await place.run(corePath);

    expect(hostReads()).toContainEqual({ command, path: corePath, size: place.content.length, sha256: sha256(place.content) });
    if (place.copy) expect(readFileSync(place.copy(result))).toEqual(place.content);
  });

  it("lets the change feed hear a file put into the Eingang from here, as it hears one from a phone", async () => {
    useCoreTransport(send);
    const poll = async (after?: string) => {
      const query = after === undefined ? "" : `?after=${encodeURIComponent(after)}`;
      const res = await fetch(`http://127.0.0.1:${access.port}/api/core/events${query}`, { headers: { authorization: `Bearer ${access.token}` } });
      return (await res.json()) as { cursor: string; topics: string[] };
    };
    const { cursor } = await poll();
    const place = PLACES.add_to_inbox;

    await place.run(await pathForCore(await pick(fileOnThisComputer(place.file, place.content)), place.purpose));

    expect((await poll(cursor)).topics).toContain("inbox");
  });

  it("does not let the path of a file of this computer reach the host", async () => {
    useCoreTransport(send);
    const local = fileOnThisComputer("Rechnung.pdf", PDF("lokal"));
    const before = hostReads().length;

    await expect(importExpensePdf(local, "telekom")).rejects.toThrow("liegt nicht im Datenbestand des Servers");
    await expect(addToInbox([local])).rejects.toThrow("liegt nicht im Datenbestand des Servers");

    expect(hostReads()).toHaveLength(before);
  });

  it("sends only what was picked, and a picked file once", async () => {
    useCoreTransport(send);
    const local = fileOnThisComputer("Rechnung.pdf", PDF("einmal"));
    const uploads = () => (existsSync(join(tempDir, "daten", "cache", "uploads")) ? readdirSync(join(tempDir, "daten", "cache", "uploads")).length : 0);
    const before = uploads();

    const forged: PickedFile = { path: local, handle: "0123456789abcdef0123456789abcdef" };
    await expect(pathForCore(forged, "document")).rejects.toThrow("Diese Auswahl gibt es nicht mehr");
    expect(uploads()).toBe(before);

    const file = await pick(local);
    await pathForCore(file, "document");
    await expect(pathForCore(file, "document")).rejects.toThrow("Diese Auswahl gibt es nicht mehr");
    expect(uploads()).toBe(before + 1);
  });

  it("keeps the logo below the documents, where the sidecar reads it for every PDF", async () => {
    useCoreTransport(send);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

    const corePath = await pathForCore(await pick(fileOnThisComputer("firmenlogo.png", png)), "logo");

    expect(corePath.startsWith(join(documents(), "Logo"))).toBe(true);
    expect(readFileSync(corePath)).toEqual(png);
  });
});

describe("the Gefahrenbereich of a connected desktop app", () => {
  const backups = () => join(tempDir, "daten", "documents", "Backups");

  it("deletes nothing when the server cannot take the safety backup", async () => {
    useCoreTransport(send);
    await createCustomer(customer("Bleibt GmbH"));
    // A file where the folder belongs: the server cannot create it.
    rmSync(backups(), { recursive: true, force: true });
    writeFileSync(backups(), "kein Ordner");
    const backedUp: string[] = [];

    try {
      await expect(runDangerAction({ kind: "wipeAll" }, (path) => backedUp.push(path))).rejects.toThrow();
    } finally {
      rmSync(backups(), { force: true });
    }

    expect(backedUp).toEqual([]);
    expect(requests.flat().map((call) => call.module)).not.toContain("db/danger");
    expect((await listCustomers()).map((c) => c.name)).toContain("Bleibt GmbH");
  });

  it("takes the safety backup into the server's backups folder, then deletes", async () => {
    useCoreTransport(send);
    await createCustomer(customer("Weg GmbH"));
    const backedUp: string[] = [];

    await runDangerAction({ kind: "wipeAll" }, (path) => backedUp.push(path));

    expect(backedUp.map((path) => resolve(dirname(path)))).toEqual([resolve(backups())]);
    expect(existsSync(backedUp[0])).toBe(true);
    expect(await listCustomers()).toEqual([]);
  });
});

describe("a connected desktop app whose link to the server is not usable", () => {
  const statusOf = (view: ConnectionView) => ({ known: async () => view, requestFailed: () => undefined });
  const PROBLEMS: ConnectionView[] = [
    { state: "unreachable", message: "Der Zettel Server ist nicht erreichbar." },
    { state: "locked", message: "Diese Desktop-App ist am Zettel Server gesperrt." },
    { state: "unpaired", message: "Der Zettel Server kennt diese Desktop-App nicht mehr. Bitte neu koppeln." },
  ];

  it.each(PROBLEMS)("writes nothing while the link is $state: the action fails with the reason and no request leaves", async (problem) => {
    const name = `Nie gespeichert (${problem.state})`;
    useCoreTransport(guardCoreSend(send, statusOf(problem)));

    await expect(createCustomer(customer(name))).rejects.toThrow(`${NOTHING_SENT} ${"message" in problem ? problem.message : ""}`);
    await expect(cancelInvoice(1)).rejects.toThrow(NOTHING_SENT);

    expect(requests).toEqual([]);
    useCoreTransport(send);
    expect((await listCustomers()).map((c) => c.name)).not.toContain(name);
  });

  it.each(PROBLEMS)("uploads no file while the link is $state: nothing leaves, and the pick is still there afterwards", async (problem) => {
    useCoreTransport(send);
    const uploadsDir = join(tempDir, "daten", "cache", "uploads");
    const uploads = () => (existsSync(uploadsDir) ? readdirSync(uploadsDir).length : 0);
    const file = await pick(fileOnThisComputer("Rechnung.pdf", PDF(`Verbindung ${problem.state}`)));
    const before = uploads();
    useUploadGate(() => requireUsableLink(statusOf(problem)));

    await expect(pathForCore(file, "document")).rejects.toThrow(`${NOTHING_SENT} ${"message" in problem ? problem.message : ""}`);

    expect(uploads()).toBe(before);
    useUploadGate(null);
    expect((await pathForCore(file, "document")).startsWith(uploadsDir)).toBe(true);
  });

  it("writes as before once the link is usable again", async () => {
    useCoreTransport(guardCoreSend(send, statusOf({ state: "connected", info: { address: "https://zettel.example.test", name: null, version: null, timeZone: null, deviceId: null } })));

    await createCustomer(customer("Wieder da GmbH"));

    expect((await listCustomers()).map((c) => c.name)).toContain("Wieder da GmbH");
  });
});

describe("an ERiC send of a connected app that ELSTER accepted", () => {
  const ID = "0123456789abcdef0123456789abcdef";
  const TICKET = "eh33connected";
  const NOVEMBER = { year: 2026, kind: "month", index: 11 } as const;
  const keptSend = (): PendingEricFiling => {
    const protocol = fileOnThisComputer("UStVA_2026-11_Protokoll.pdf", PDF("eric-protokoll"));
    rust.keptProtocols.set(ID, protocol);
    return {
      id: ID,
      dataSet: `server:https://127.0.0.1:${access.port}/`,
      record: { table: "vat", filing: { period: NOVEMBER, kennzahlen: { "81": 1_000_000 }, payableCent: 190_000, isCorrection: false } },
      transferTicket: TICKET,
      acceptedAt: 1_796_000_000,
      protocolPath: protocol,
    };
  };
  const filingsOnServer = () => {
    const db = new DatabaseSync(join(tempDir, "daten", "zettel.db"), { readOnly: true });
    try {
      return db.prepare("SELECT channel, transfer_ticket, protocol_path, is_correction FROM vat_filings WHERE transfer_ticket = ?").all(TICKET);
    } finally {
      db.close();
    }
  };
  const protocolsOnServer = () => {
    const dir = join(documents(), "Steuer", "USTVA", "2026");
    return existsSync(dir) ? readdirSync(dir) : [];
  };
  const uploads = () => {
    const dir = join(tempDir, "daten", "cache", "uploads");
    return existsSync(dir) ? readdirSync(dir).length : 0;
  };

  afterEach(() => {
    rust.forgotten.length = 0;
  });

  it("is recorded once on the server when the answer to the record got lost, and its protocol lies there once", async () => {
    const pending = keptSend();
    let lost = false;
    useCoreTransport(async (calls) => {
      const results = await send(calls);
      if (!lost && calls.some((call) => call.module === "db/eric-filings")) {
        lost = true;
        throw new Error("Der Zettel Server hat nicht geantwortet.");
      }
      return results;
    });
    const uploadsBefore = uploads();
    const importsBefore = hostReads().filter((entry) => entry.command === "import_filing_protocol").length;
    const protocolsBefore = protocolsOnServer().length;

    await expect(recordPendingEricFiling(pending)).rejects.toThrow("nicht geantwortet");
    expect(rust.forgotten).toEqual([]);
    expect(await recordPendingEricFiling(pending)).toBe(false);

    expect(filingsOnServer()).toEqual([{ channel: "eric", transfer_ticket: TICKET, protocol_path: expect.stringMatching(/^Steuer\/USTVA\/2026\//), is_correction: 0 }]);
    expect(protocolsOnServer()).toHaveLength(protocolsBefore + 1);
    // The retry sends the protocol again (the server clears its uploads at every start), but the core copies it only once.
    expect(uploads()).toBe(uploadsBefore + 2);
    expect(hostReads().filter((entry) => entry.command === "import_filing_protocol")).toHaveLength(importsBefore + 1);
    expect(rust.forgotten).toEqual([ID]);
  });

  it("stays on this computer while the link is not usable: no protocol leaves, nothing is recorded or forgotten", async () => {
    useCoreTransport(send);
    const pending = { ...keptSend(), transferTicket: "eh33blocked" };
    const before = uploads();
    useUploadGate(() => requireUsableLink({ known: async () => ({ state: "unreachable", message: "Der Zettel Server ist nicht erreichbar." }), requestFailed: () => undefined }));

    await expect(recordPendingEricFiling(pending)).rejects.toThrow(NOTHING_SENT);

    expect(uploads()).toBe(before);
    expect(rust.forgotten).toEqual([]);
    useUploadGate(null);
    expect(await recordPendingEricFiling(pending)).toBe(true);
    expect(rust.forgotten).toEqual([ID]);
  });
});

describe("the text recognition of a connected app", () => {
  const leftDownloads = () => readdirSync(tempDir).filter((name) => name.startsWith("server-files-"));

  afterEach(() => {
    rust.downloads.length = 0;
    rust.link = { state: "connected", info: {} };
  });

  it("reads a receipt the server holds in its Eingang by its path there, from a download that is gone afterwards", async () => {
    useCoreTransport(send);
    const onServer = join(documents(), "Eingang", "Beleg vom Telefon.png");
    mkdirSync(dirname(onServer), { recursive: true });
    writeFileSync(onServer, "Gesamtbetrag 119,00 EUR");

    const recognized = await recognizeDocumentText(onServer);

    expect(recognized).toEqual({ supported: true, text: "Gesamtbetrag 119,00 EUR" });
    expect(rust.downloads).toEqual([onServer]);
    expect(leftDownloads()).toEqual([]);
  });

  it("reads a file picked here from the original, without fetching the copy it just sent", async () => {
    useCoreTransport(send);
    const local = fileOnThisComputer("Scan.pdf", PDF("Gesamtbetrag 42,00 EUR"));
    const corePath = await pathForCore(await pick(local), "document");

    const recognized = await recognizeDocumentText(corePath);

    expect(recognized.text).toBe(PDF("Gesamtbetrag 42,00 EUR").toString("latin1"));
    expect(rust.downloads).toEqual([]);
  });

  it("gets no file of this computer through the server's path, and the server sends nothing outside its data set", async () => {
    useCoreTransport(send);
    const local = fileOnThisComputer("geheim.png", Buffer.from("geheim"));

    await expect(recognizeDocumentText(local)).rejects.toThrow("liegt nicht im Datenbestand des Servers");
    expect(leftDownloads()).toEqual([]);
  });

  it("asks the server for nothing while the link is not usable", async () => {
    useCoreTransport(send);
    rust.link = { state: "unreachable", message: "Der Zettel Server ist nicht erreichbar." };

    await expect(recognizeDocumentText(join(documents(), "Eingang", "Beleg vom Telefon.png"))).rejects.toThrow("Der Zettel Server ist nicht erreichbar.");
    expect(rust.downloads).toEqual([]);
  });
});

/**
 * The ERiC acceptance test with returns built from what a connected app gets from the server: the data lies in the
 * server's database, the reports come through the core calls of this app, and the submissions are written as cases
 * for `cargo test eric_accepts -- --ignored` (docs/elster-eric.md). Runs only with ZETTEL_ERIC_CASES set.
 */
const ERIC_ENV = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
describe.skipIf(!ERIC_ENV.ZETTEL_ERIC_CASES)("ERiC acceptance cases from the server's data", () => {
  const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime() / 1000;
  const write = (name: string, submission: EricSubmission, expectValid = true) =>
    writeFileSync(join(ERIC_ENV.ZETTEL_ERIC_CASES!, `connected-${name}.json`), JSON.stringify({ expectValid, submission }));

  it("writes the Voranmeldung, the Umsatzsteuererklärung, the Anlage EÜR and the ZM of a year the server holds", async () => {
    const seed = new DatabaseSync(join(tempDir, "daten", "zettel.db"));
    seed.exec(`
      INSERT OR IGNORE INTO settings (id) VALUES (1);
      UPDATE settings SET company_name = 'Müller IT-Services', owner_name = 'Jana Müller', street = 'Testgasse 13', postal_code = '10115',
        city = 'Berlin', phone = '030 1234567', email = 'jana@example.de', tax_number = '97/815/08154', tax_office_state = 'BE',
        vat_accounting = 'accrual', vat_filing_period = 'quarter', economic_id = 'DE123456788-00001', business_activity = 'Softwareentwicklung',
        legal_form = 'freelancer', is_kleinunternehmer = 0, country = 'DE', vat_id = 'DE123456788' WHERE id = 1;
      UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0;
    `);
    seed.close();
    useCoreTransport(send);
    const issue = async (customerId: number, issueDate: number, reverseChargeType: "none" | "intra_eu", supplyKind: "services" | "goods", unitPrice: number) => {
      const id = await createInvoice({
        customerId,
        issueDate,
        deliveryDate: issueDate,
        dueDate: issueDate,
        notes: null,
        paymentTerms: null,
        reverseChargeType,
        supplyKind,
        items: [{ description: "Leistung", quantity: 1, unit: "Stk", unitPrice, vatRate: reverseChargeType === "none" ? 19 : 0 }],
      });
      // Issuing writes the PDF through the sidecar, which the stand-in host does not render: the server's database says it is sent.
      const db = new DatabaseSync(join(tempDir, "daten", "zettel.db"));
      db.prepare("UPDATE invoices SET status = 'sent', number = ? WHERE id = ?").run(`RE-2025-${String(id).padStart(4, "0")}`, id);
      db.close();
    };
    const domestic = await createCustomer(customer("Inland GmbH"));
    const polish = await createCustomer({ ...customer("Polska Sp. z o.o."), country: "PL", vatId: "PL5630292567", city: "Warszawa", postalCode: "00-001" });
    await issue(domestic, day(2025, 2, 10), "none", "services", 1_000_000);
    await issue(polish, day(2025, 2, 20), "intra_eu", "goods", 1_234_500);
    requests.length = 0;

    const quarter = { year: 2025, kind: "quarter", index: 1 } as const;
    const [settings, ustva, vatReturn, euer, zm] = await Promise.all([
      loadSettings(),
      loadUstvaPeriod(quarter),
      loadVatAnnualReturn(2025),
      buildEuerReport(2025),
      loadIntraEuInvoicesForYears(2025, 2026),
    ]).then(([settings, ustva, vatReturn, euer, invoices]) => [settings, ustva, vatReturn, euer, buildZmReport({ year: 2025, firstMonth: 1, lastMonth: 3 }, invoices)] as const);

    // Everything came from the server: this process has no database.
    expect(new Set(requests.flat().map((call) => call.module))).toEqual(
      new Set(["db/queries", "reports/ustva", "reports/vat-annual", "reports/euer-load", "reports/zm"]),
    );
    expect(ustva.report.rows.find((row) => row.kz === "81")?.amount).toBe(1_000_000);
    expect(zm.lines).toEqual([{ countryCode: "PL", vatNumber: "5630292567", kind: "L", amountCent: 1_234_500 }]);
    expect(vatReturn.kind).toBe("return");
    if (vatReturn.kind !== "return") return;
    expect(euerXmlProblems({ report: euer, settings })).toEqual([]);

    const ustvaCase = ustvaSubmission({ ...ustva, settings, isCorrection: false, createdOn: new Date(2025, 3, 5) }, ERIC_ENV.ERIC_HERSTELLER_ID ?? "00000");
    write("ustva-2025-q1", ustvaCase);
    write("ust-2025", ustSubmission({ vatReturn, settings, isCorrection: false }));
    write("euer-2025", euerSubmission({ report: euer, settings }));
    write("zm-2025-q1", zmSubmission({ report: zm, filedLines: null, settings }));
    const broken = { ...ustvaCase, payload: ustvaCase.payload.replace(/ *<Kz81>[^<]*<\/Kz81>\n/, " <Kz81>abc</Kz81>\n") };
    expect(broken.payload).not.toBe(ustvaCase.payload);
    write("negative-ustva-kz81-not-a-number", broken, false);
  });
});

/** What the server holds: every row of every table of its database, and the files below its data directory. */
function serverContent(): string {
  const db = new DatabaseSync(join(tempDir, "daten", "zettel.db"), { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[];
    const rows = tables.map(({ name }) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()]);
    const files = (readdirSync(join(tempDir, "daten", "documents"), { recursive: true }) as string[]).sort();
    return JSON.stringify([rows, files], (_key, value) => (typeof value === "bigint" ? value.toString() : value));
  } finally {
    db.close();
  }
}

/** What the app's Rust command does: asks for the file by the path the core returned. */
async function download(path: string): Promise<{ status: number; bytes: Buffer }> {
  const res = await fetch(`http://127.0.0.1:${access.port}/api/core/files`, {
    method: "POST",
    headers: { authorization: `Bearer ${access.token}`, "content-type": "application/json" },
    body: JSON.stringify({ path }),
  });
  return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) };
}

describe("the PDF preview of a connected app", () => {
  const ISSUE_DATE = 1_750_000_000;

  it("comes down from the server by the path the core returned, and the preview changes nothing there", async () => {
    const seed = new DatabaseSync(join(tempDir, "daten", "zettel.db"));
    seed.exec(`
      INSERT OR IGNORE INTO settings (id) VALUES (1);
      UPDATE settings SET company_name = 'Muster GmbH', street = 'Hauptstr. 1', postal_code = '10115', city = 'Berlin', tax_number = '12/345/67890', is_kleinunternehmer = 0 WHERE id = 1;
    `);
    seed.close();
    useCoreTransport(send);
    const customerId = await createCustomer(customer("Vorschau GmbH"));
    const id = await createInvoice({
      customerId,
      issueDate: ISSUE_DATE,
      deliveryDate: null,
      dueDate: ISSUE_DATE,
      notes: null,
      paymentTerms: null,
      reverseChargeType: "none",
      supplyKind: "services",
      items: [{ description: "Beratung", quantity: 1, unit: "h", unitPrice: 10_000, vatRate: 19 }],
    });
    const before = serverContent();

    const response = await previewInvoicePdf(id);

    expect(response).toMatchObject({ success: true, pdfPath: expect.stringMatching(/Vorschau-Rechnung-\d+\.pdf$/) });
    const { pdfPath } = response as { pdfPath: string };
    const file = await download(pdfPath);
    expect(file.status).toBe(200);
    expect(file.bytes.toString("latin1")).toBe("%PDF-1.7\n\u0000\u00ff Vorschau\n");
    expect(serverContent()).toBe(before);

    // Not a check that cannot fail: discarding the same draft does change what the server holds.
    await cancelInvoice(id);
    expect(serverContent()).not.toBe(before);
  });

  it("fetches a Jahresarchiv from where the host was told to write it, and the server then deletes it", async () => {
    useCoreTransport(send);

    const target = await exportPath("Jahresarchiv_2025.zip");
    await writeYearArchive(target, 2025, new Date(), false);
    const file = await download(target);

    expect(target).toContain(join(tempDir, "daten", "cache", "archives"));
    expect([file.status, file.bytes.toString("latin1")]).toEqual([200, "ZIP"]);
    await vi.waitFor(() => expect(existsSync(dirname(target))).toBe(false));
  });

  it("is the only kind of file the app gets by a path: the server's database stays where it is", async () => {
    const refused = await download(join(tempDir, "daten", "zettel.db"));

    expect(refused.status).toBe(403);
  });
});
