import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { checkedDocument, isWin32Ambiguous, refusedArgument, rootsOf } from "./core-host";
import { startUploadSweep, storedStem, sweepUploads, UPLOAD_MAX_AGE_MS, UPLOAD_SWEEP_INTERVAL_MS, UploadBudget, uploadCost } from "./desktop-upload";
import { MAX_RECEIPT_BYTES } from "./mobile-write";
import { LOOPBACK, startServer, type RunningServer } from "./server";
import { apiClient } from "./testing/api-client";
import { fakeZettelHost } from "./testing/fake-host";

/** One server for the whole file (each start migrates a database); the tests empty its uploads folder. */
const state = {} as { base: string; dataDir: string; server: RunningServer; phone: string; desktop: string };
const client = apiClient(() => state.server, () => join(state.dataDir, "state"));
const start = (dataDir: string, more: Partial<Parameters<typeof startServer>[0]> = {}) =>
  startServer({ dataDir, port: 0, adminPort: 0, transport: { kind: "proxy" }, publicUrl: "https://zettel.example.test", zettelHost: fakeZettelHost(), log: () => {}, ...more });

beforeAll(async () => {
  state.base = mkdtempSync(join(tmpdir(), "zettel-desktop-upload-"));
  state.dataDir = join(state.base, "daten");
  state.server = await start(state.dataDir);
  state.phone = (await client.pairDevice("phone")).token;
  state.desktop = (await client.pairDevice("desktop")).token;
});

afterAll(async () => {
  await state.server.close();
  rmSync(state.base, { recursive: true, force: true });
});

beforeEach(() => {
  rmSync(join(state.dataDir, "cache", "uploads"), { recursive: true, force: true });
  rmSync(join(state.dataDir, "documents", "Logo"), { recursive: true, force: true });
});

const PDF = Buffer.from("%PDF-1.7\n%\u00e2\u00e3\n1 0 obj\n");
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]);
const HEIC = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypheic"), Buffer.alloc(4)]);
const TIFF = Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0, 0, 0, 0, 0]);
const XML = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Invoice/>');
const XML_WITHOUT_DECLARATION = Buffer.from("\uFEFF\n<Document xmlns='urn:iso:std:iso:20022:tech:xsd:camt.053.001.02'/>");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
const MT940 = Buffer.from(":20:STARTUMS\r\n:25:DE02120300000000202051\r\n");

const desktopToken = async () => state.desktop;

/** The upload as the desktop app sends it: the file as body, purpose and file name in the query. */
async function upload(token: string | null, purpose: string, name: string, body: Buffer = PDF, more: Record<string, string> = {}) {
  const query = new URLSearchParams({ purpose, name, ...more });
  const res = await fetch(`http://${LOOPBACK}:${state.server.port}/api/desktop/uploads?${query}`, {
    method: "POST",
    headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), "content-type": "application/octet-stream" },
    body,
  });
  return { status: res.status, body: (await res.json()) as { path?: string; name?: string; error?: { code: string; message: string } } };
}

const uploadsDir = () => join(state.dataDir, "cache", "uploads");
/** The roots a call of the desktop app may use: what `useHostProcess` gives remote calls. */
const remoteRoots = () => rootsOf(join(state.dataDir, "documents"), join(state.dataDir, "cache"));

describe("the upload route of the desktop app", () => {
  it("keeps the file under a path of the server that a call of the desktop app may use", async () => {
    const { status, body } = await upload(await desktopToken(), "document", "Rechnung Telekom.pdf");

    expect(status).toBe(201);
    expect(body.name).toBe("Rechnung Telekom.pdf");
    expect(body.path!.startsWith(uploadsDir())).toBe(true);
    expect(readFileSync(body.path!)).toEqual(PDF);
    expect(refusedArgument("srcPath", body.path, remoteRoots())).toBeNull();
  });

  it("is for desktop apps only", async () => {
    expect((await upload(null, "document", "a.pdf")).status).toBe(401);
    expect(await upload(state.phone, "document", "a.pdf")).toMatchObject({ status: 403, body: { error: { code: "FORBIDDEN" } } });
    expect(existsSync(uploadsDir())).toBe(false);
  });

  it("knows no path of the client: only the name decides, and it goes through the stored name rules", async () => {
    const token = await desktopToken();

    const traversal = await upload(token, "document", "..\\..\\state\\devices.json.pdf");
    const aimed = await upload(token, "document", "a.pdf", PDF, { path: join(state.dataDir, "state", "x.pdf"), target: "/etc/x.pdf", dir: ".." });

    for (const reply of [traversal, aimed]) {
      expect(dirname(dirname(reply.body.path!))).toBe(uploadsDir());
    }
    expect(traversal.body.name).toBe("devices.json.pdf");
    expect(existsSync(join(state.dataDir, "state", "x.pdf"))).toBe(false);
  });

  it.each([
    ["document", "a.pdf", PDF, "pdf"],
    ["document", "foto.jpeg", JPEG, "jpg"],
    ["document", "scan.png", PNG, "png"],
    ["document", "bild.webp", WEBP, "webp"],
    ["document", "iphone.heif", HEIC, "heic"],
    ["document", "scan.tiff", TIFF, "tif"],
    ["document", "xrechnung.xml", XML, "xml"],
    ["document", "ohne-deklaration.xml", XML_WITHOUT_DECLARATION, "xml"],
    ["statement", "umsatz.xml", XML_WITHOUT_DECLARATION, "xml"],
    ["statement", "umsatz.sta", MT940, "sta"],
    ["statement", "umsatz.txt", MT940, "txt"],
    ["statement", "umsatz", MT940, "txt"],
    ["protocol", "ustva.pdf", PDF, "pdf"],
  ])("takes %s %s, whatever the name says, as %s", async (purpose, name, body, ext) => {
    const reply = await upload(await desktopToken(), purpose, name, body);

    expect(reply.status).toBe(201);
    expect(reply.body.path!.endsWith(`.${ext}`)).toBe(true);
    expect(readFileSync(reply.body.path!)).toEqual(body);
  });

  it.each([
    ["document", "notiz.pdf", Buffer.from("Hallo, kein PDF")],
    ["document", "programm.pdf", Buffer.from("MZ\u0090\u0000\u0003\u0000\u0000\u0000\u0004")],
    ["protocol", "foto.pdf", JPEG],
    ["logo", "logo.png", PDF],
    ["statement", "umsatz.sta", Buffer.from("MZ\u0090\u0000\u0003\u0000")],
  ])("refuses what is no %s, whatever the name says (%s)", async (purpose, name, body) => {
    const reply = await upload(await desktopToken(), purpose, name, body);

    expect(reply).toMatchObject({ status: 415, body: { error: { code: "UNSUPPORTED_FILE" } } });
    expect(readdirSync(uploadsDir())).toEqual([]);
  });

  it("refuses an empty file, an unknown purpose and a missing or overlong name", async () => {
    const token = await desktopToken();

    expect(await upload(token, "document", "a.pdf", Buffer.alloc(0))).toMatchObject({ status: 400, body: { error: { message: "Die Datei ist leer." } } });
    expect((await upload(token, "weg", "a.pdf")).status).toBe(400);
    expect((await upload(token, "document", "")).status).toBe(400);
    expect((await upload(token, "document", `${"a".repeat(256)}.pdf`)).status).toBe(400);
  });

  it("refuses a file announced as larger than a receipt may be, without reading it", async () => {
    const token = await desktopToken();

    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        { host: LOOPBACK, port: state.server.port, method: "POST", path: "/api/desktop/uploads?purpose=document&name=gross.pdf", headers: { authorization: `Bearer ${token}`, "content-length": MAX_RECEIPT_BYTES + 1 } },
        (res) => {
          res.resume();
          resolve(res.statusCode!);
        },
      );
      req.on("error", reject);
      req.flushHeaders();
    });

    expect(status).toBe(413);
    expect(readdirSync(uploadsDir())).toEqual([]);
  });

  it("keeps the logo below the documents, under a name made from its content, and keeps no copy in the uploads", async () => {
    const token = await desktopToken();

    const first = await upload(token, "logo", "Mein Firmenlogo.svg", SVG);
    const again = await upload(token, "logo", "anders.svg", SVG);

    expect(first.body.path).toMatch(/Logo-[0-9a-f]{16}\.svg$/);
    expect(first.body.path!.startsWith(join(state.dataDir, "documents", "Logo"))).toBe(true);
    expect(again.body.path).toBe(first.body.path);
    expect(readFileSync(first.body.path!)).toEqual(SVG);
    expect(readdirSync(uploadsDir())).toEqual([]);
    // The sidecar reads it at every PDF: a remote call's document keeps it (a logo outside the data set is dropped).
    const document = checkedDocument("generate_invoice", { outputPath: join(state.dataDir, "documents", "Rechnungen", "RE-1.pdf"), company: { logoPath: first.body.path } }, remoteRoots());
    expect((document.company as { logoPath: string }).logoPath).toBe(first.body.path);
    expect((await upload(token, "logo", "logo.png", PNG)).body.path).not.toBe(first.body.path);
  });
});

describe("the logo", () => {
  const SVG_OTHER = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2"/>');
  const SVG_THIRD = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="3"/>');
  const settingsLogo = (path: string | null) => {
    const db = new DatabaseSync(join(state.dataDir, "zettel.db"));
    db.prepare("UPDATE settings SET logo_path = ?").run(path);
    db.close();
  };
  const logos = () => readdirSync(join(state.dataDir, "documents", "Logo")).sort();
  /** Makes the logos made so far older than the time a young one is spared. */
  const ageLogos = () => {
    const folder = join(state.dataDir, "documents", "Logo");
    if (!existsSync(folder)) return;
    for (const name of readdirSync(folder)) utimesSync(join(folder, name), 1, 1);
  };

  it("is only the current one: the one before goes, unless the settings use it", async () => {
    const token = await desktopToken();
    const first = (await upload(token, "logo", "a.svg", SVG)).body.path!;
    ageLogos();

    const second = (await upload(token, "logo", "b.svg", SVG_OTHER)).body.path!;
    expect(logos()).toEqual([basename(second)]);

    settingsLogo(second);
    ageLogos();
    const third = (await upload(token, "logo", "c.svg", SVG_THIRD)).body.path!;
    expect(logos().sort()).toEqual([basename(second), basename(third)].sort());

    settingsLogo(third);
    ageLogos();
    await upload(token, "logo", "a.svg", SVG);
    expect(logos().sort()).toEqual([basename(first), basename(third)].sort());
    settingsLogo(null);
  });

  it("spares a logo younger than an hour: another device may be about to save its settings with it", async () => {
    const token = await desktopToken();
    ageLogos();
    const first = (await upload(token, "logo", "a.svg", SVG)).body.path!;

    const second = (await upload(token, "logo", "b.svg", SVG_OTHER)).body.path!;
    expect(logos().sort()).toEqual([basename(first), basename(second)].sort());

    ageLogos();
    await upload(token, "logo", "c.svg", SVG_THIRD);
    expect(logos()).toHaveLength(1);
  });

  it("leaves what is not a logo of this route in its folder alone", async () => {
    mkdirSync(join(state.dataDir, "documents", "Logo"), { recursive: true });
    writeFileSync(join(state.dataDir, "documents", "Logo", "Eigenes.png"), PNG);

    await upload(await desktopToken(), "logo", "a.svg", SVG);

    expect(logos()).toContain("Eigenes.png");
  });
});

describe("the sweep of the uploads", () => {
  afterEach(() => vi.useRealTimers());

  it("runs on the interval with the clock it is given, does not keep the process alive and stops when asked", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const spy = vi.spyOn(globalThis, "setInterval");
    const dir = join(state.base, "sweep");
    let clock = 0;
    const seen: number[] = [];
    const log = vi.fn();
    mkdirSync(join(dir, "alt"), { recursive: true });
    utimesSync(join(dir, "alt"), 1, 1);

    const stop = startUploadSweep(dir, () => (seen.push(clock), clock), log, 1000);

    expect((spy.mock.results[0].value as NodeJS.Timeout).hasRef()).toBe(false);
    vi.advanceTimersByTime(999);
    expect(seen).toEqual([]);
    clock = UPLOAD_MAX_AGE_MS + 5000;
    vi.advanceTimersByTime(1);
    expect(seen).toEqual([clock]);
    expect(existsSync(join(dir, "alt"))).toBe(false);
    stop();
    vi.advanceTimersByTime(5000);
    expect(seen).toHaveLength(1);
    spy.mockRestore();
  });

  it("says what went wrong and goes on, as a thrown error would end the server", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const notAFolder = join(state.base, "datei");
    writeFileSync(notAFolder, "x");
    const log = vi.fn();

    const stop = startUploadSweep(notAFolder, () => 0, log, 1000);
    vi.advanceTimersByTime(2000);
    stop();

    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0][0]).toContain("konnten nicht aufgeräumt werden");
  });
});

describe("how much the uploads may take together", () => {
  const body = Buffer.concat([PDF, Buffer.alloc(40)]);

  it("is kept by requests arriving together: only as many as fit are taken, the others are refused", async () => {
    const dataDir = join(state.base, "gleichzeitig");
    const each = 400;
    const small = await start(dataDir, { uploadsMaxBytes: uploadCost(each) * 2 + 100 });
    try {
      const { token } = await apiClient(() => small, () => join(dataDir, "state")).pairDevice("desktop");
      const send = async () =>
        (await fetch(`http://${LOOPBACK}:${small.port}/api/desktop/uploads?purpose=document&name=a.pdf`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: Buffer.concat([PDF, Buffer.alloc(each - PDF.length)]) })).status;

      const statuses = await Promise.all(Array.from({ length: 6 }, send));

      expect(statuses.filter((status) => status === 201)).toHaveLength(2);
      expect(statuses.filter((status) => status === 507)).toHaveLength(4);
      expect(readdirSync(join(dataDir, "cache", "uploads"))).toHaveLength(2);
    } finally {
      await small.close();
    }
  });

  afterEach(() => vi.useRealTimers());

  it("is limited: above it the next upload is refused with 507 and nothing of it is kept, until the hourly sweep has cleared a day-old one", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let clock = Date.now();
    const dataDir = join(state.base, "kleiner-speicher");
    const small = await start(dataDir, { uploadsMaxBytes: uploadCost(body.length) * 2, now: () => clock });
    try {
      const { token } = await apiClient(() => small, () => join(dataDir, "state")).pairDevice("desktop");
      const send = async () => {
        const res = await fetch(`http://${LOOPBACK}:${small.port}/api/desktop/uploads?purpose=document&name=a.pdf`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body });
        return { status: res.status, body: (await res.json()) as { error?: { code: string } } };
      };
      const uploads = join(dataDir, "cache", "uploads");

      const accepted = [(await send()).status, (await send()).status];
      const full = await send();
      const kept = readdirSync(uploads).length;
      clock += UPLOAD_MAX_AGE_MS + 60_000;
      const stillFull = (await send()).status;
      vi.advanceTimersByTime(UPLOAD_SWEEP_INTERVAL_MS);
      const afterADay = (await send()).status;

      expect(accepted).toEqual([201, 201]);
      expect(full).toMatchObject({ status: 507, body: { error: { code: "UPLOADS_FULL" } } });
      expect(kept).toBe(2);
      expect(stillFull).toBe(507);
      expect(afterADay).toBe(201);
    } finally {
      await small.close();
    }
  });
});

describe("how many uploads there may be", () => {
  afterEach(() => vi.useRealTimers());

  it("is limited as well, so that thousands of tiny files cannot make every sweep a long walk: the next one gets 507", async () => {
    const dataDir = join(state.base, "wenige-uploads");
    const few = await start(dataDir, { uploadsMaxCount: 3 });
    try {
      const { token } = await apiClient(() => few, () => join(dataDir, "state")).pairDevice("desktop");
      const send = async () =>
        (await fetch(`http://${LOOPBACK}:${few.port}/api/desktop/uploads?purpose=document&name=a.pdf`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: PDF })).status;

      const statuses = [await send(), await send(), await send(), await send()];

      expect(statuses).toEqual([201, 201, 201, 507]);
      expect(readdirSync(join(dataDir, "cache", "uploads"))).toHaveLength(3);
    } finally {
      await few.close();
    }
  });

  it("counts a tiny file as a block of the disk, with its folder", () => {
    // A 5-byte file and its folder are one block each: 8192 bytes an upload.
    const budget = new UploadBudget(16_384, 100);

    expect([budget.reserve("a", 5), budget.reserve("b", 5), budget.reserve("c", 5)]).toEqual([true, true, false]);
  });
});

describe("the budget of the uploads", () => {
  const dir = () => join(state.base, "budget");
  const entry = (name: string, bytes: number) => {
    mkdirSync(join(dir(), name), { recursive: true });
    writeFileSync(join(dir(), name, "a.pdf"), Buffer.alloc(bytes));
  };
  beforeEach(() => rmSync(dir(), { recursive: true, force: true }));

  it("gives the room of an upload back when it fails, and keeps its real size when it is stored", () => {
    const budget = new UploadBudget(uploadCost(10_000) * 2, 100);
    budget.reserve("failed", 10_000);
    budget.reserve("stored", 10_000);

    budget.settle("failed", null);
    budget.settle("stored", 10);

    expect(budget.reserve("next", 10_000)).toBe(true);
    expect(budget.reserve("one more", 10_000)).toBe(false);
  });

  it("is brought in line with the disk by a sweep: what was deleted is dropped, what nobody reserved is counted", () => {
    const budget = new UploadBudget(uploadCost(100) * 2, 100);
    entry("lying-here", 100);
    entry("also", 100);
    budget.sync(dir());
    expect(budget.reserve("x", 100)).toBe(false);

    rmSync(join(dir(), "also"), { recursive: true });
    budget.sync(dir());

    expect(budget.reserve("x", 100)).toBe(true);
  });

  it("does not count the folder of an upload that is still being received twice", () => {
    const budget = new UploadBudget(uploadCost(100) * 2, 100);
    budget.reserve("busy", 100);
    entry("busy", 100);

    budget.sync(dir());

    expect(budget.reserve("x", 100)).toBe(true);
  });
});

describe("the stored file name", () => {
  it.each([
    ["Rechnung Telekom.pdf", "Rechnung Telekom"],
    ["Müller & Söhne – März.pdf", "Müller & Söhne – März"],
    ["C:\\Users\\jonas\\Downloads\\beleg.pdf", "beleg"],
    ["/home/jonas/beleg.pdf", "beleg"],
    ["..", "datei"],
    ["...pdf", "datei"],
    [".hidden.pdf", "hidden"],
    ["~$Rechnung.pdf", "$Rechnung"],
    ["beleg. .pdf", "beleg"],
    ["beleg:stream.pdf", "beleg_stream"],
    ["a<b>c|d?e*f\"g.pdf", "a_b_c_d_e_f_g"],
    ["tab\there\u0000.pdf", "tab_here_"],
    ["nul.pdf", "_nul"],
    ["COM1.pdf", "_COM1"],
    ["aux.backup.pdf", "_aux.backup"],
    [`${"ä".repeat(150)}.pdf`, "ä".repeat(100)],
    [`${"字".repeat(150)}.pdf`, "字".repeat(66)],
    ["", "datei"],
  ])("%j becomes %j", (name, stem) => {
    expect(storedStem(name)).toBe(stem);
  });

  it("is at most 200 bytes, so that it stays a name the file system takes, whatever the script", async () => {
    const stem = storedStem(`${"字".repeat(150)}.pdf`);
    const reply = await upload(await desktopToken(), "document", `${"字".repeat(150)}.pdf`);

    expect(Buffer.byteLength(stem)).toBeLessThanOrEqual(200);
    expect(reply.status).toBe(201);
    expect(Buffer.byteLength(basename(reply.body.path!))).toBeLessThanOrEqual(255);
    expect(storedStem(`${"😀".repeat(150)}.pdf`)).toBe("😀".repeat(50));
  });

  it("is a name no host path check or the Eingang folder passes over, on every system", () => {
    for (const name of ["nul.pdf", "beleg .pdf", "beleg..pdf", ".pdf", "~$x.pdf", "a:b.pdf", "con", "lpt1.xml"]) {
      const stored = `${storedStem(name)}.pdf`;
      expect(stored.startsWith(".") || stored.startsWith("~$")).toBe(false);
      expect(isWin32Ambiguous(`C:\\cache\\uploads\\id\\${stored}`)).toBe(false);
    }
  });
});

describe("how long an upload stays", () => {
  afterEach(() => vi.useRealTimers());

  const folder = (name: string, ageMs: number, now: number, dir = uploadsDir()) => {
    const path = join(dir, name);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "a.pdf"), PDF);
    utimesSync(path, (now - ageMs) / 1000, (now - ageMs) / 1000);
    return path;
  };

  it("ends after a day, not before", () => {
    const now = Date.now();
    const old = folder("old", UPLOAD_MAX_AGE_MS + 1000, now);
    const young = folder("young", UPLOAD_MAX_AGE_MS - 60_000, now);

    sweepUploads(uploadsDir(), now);

    expect(existsSync(old)).toBe(false);
    expect(existsSync(young)).toBe(true);
  });

  it("is left to the sweep: an upload does not read the folder, so it clears nothing", async () => {
    const token = await desktopToken();
    const old = folder("old", UPLOAD_MAX_AGE_MS + 1000, Date.now());

    const fresh = await upload(token, "document", "neu.pdf");

    expect(existsSync(old)).toBe(true);
    expect(existsSync(fresh.body.path!)).toBe(true);
  });

  it("is cleared every hour as well, by the server and with its clock, so that it ends although nobody uploads", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const other = join(state.base, "dritter-server");
    let clock = Date.now();
    const running = await start(other, { now: () => clock });
    try {
      const old = folder("alt", 0, clock, join(other, "cache", "uploads"));
      clock += UPLOAD_MAX_AGE_MS + 1000;

      vi.advanceTimersByTime(UPLOAD_SWEEP_INTERVAL_MS);

      expect(existsSync(old)).toBe(false);
    } finally {
      await running.close();
      vi.useRealTimers();
    }
  });

  it("is cleared when the server starts, the logo stays", async () => {
    const other = join(state.base, "zweiter-server");
    const first = await start(other);
    const logo = join(other, "documents", "Logo", "Logo-1.png");
    mkdirSync(dirname(logo), { recursive: true });
    writeFileSync(logo, PNG);
    mkdirSync(join(other, "cache", "uploads", "uebrig"), { recursive: true });
    writeFileSync(join(other, "cache", "uploads", "uebrig", "a.pdf"), PDF);
    await first.close();

    const second = await start(other);
    await second.close();

    expect(readdirSync(join(other, "cache", "uploads"))).toEqual([]);
    expect(existsSync(logo)).toBe(true);
  });
});
