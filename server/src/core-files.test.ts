import { closeSync, existsSync, mkdirSync, openSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DOWNLOAD_EXTENSIONS, MAX_DOWNLOAD_BYTES } from "./core-files";
import { LOOPBACK } from "./server";
import { useServerWithPhone } from "./testing/server-fixture";

const api = useServerWithPhone();

const PDF = Buffer.from("%PDF-1.7\n\u0000\u00ff binary \r\n tail");

const documents = () => join(api.state.dataDir, "documents");
const cache = () => join(api.state.dataDir, "cache");

function put(path: string, content: Buffer | string = PDF): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
  return path;
}

/** The raw answer: the files route sends bytes, which the JSON helper of the fixture cannot read. */
async function download(path: unknown, token?: string) {
  const res = await fetch(`http://${LOOPBACK}:${api.state.server.port}/api/core/files`, {
    method: "POST",
    headers: { authorization: `Bearer ${token ?? (await api.pairDevice("desktop")).token}`, "content-type": "application/json" },
    body: JSON.stringify({ path }),
  });
  return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
}

const errorOf = ({ bytes }: { bytes: Buffer }) => JSON.parse(bytes.toString("utf8")).error as { code: string; message: string };

describe("downloading a file of the data set", () => {
  it("sends a file of the documents unchanged, with its size", async () => {
    const reply = await download(put(join(documents(), "Rechnungen", "RE-2026-0001.pdf")));

    expect(reply.status).toBe(200);
    expect(reply.bytes.equals(PDF)).toBe(true);
    expect(reply.headers.get("content-length")).toBe(String(PDF.length));
    expect(reply.headers.get("content-type")).toBe("application/octet-stream");
    expect(reply.headers.get("cache-control")).toBe("no-store");
  });

  it("sends an empty file and a file of the cache, where the host leaves previews and exports (`archives/`)", async () => {
    const empty = await download(put(join(documents(), "leer.pdf"), ""));
    const preview = await download(put(join(cache(), "pdf-preview", "Vorschau-Rechnung-1.pdf")));

    expect([empty.status, empty.bytes.length]).toEqual([200, 0]);
    expect([preview.status, preview.bytes.equals(PDF)]).toEqual([200, true]);
  });

  it("deletes an export, with the folder the host made for it, once it was sent", async () => {
    const zip = put(join(cache(), "archives", "1a-2b", "Jahresarchiv_2025.zip"));
    const other = put(join(cache(), "archives", "3c-4d", "Betriebspruefung_2025.zip"));

    const reply = await download(zip);

    expect([reply.status, reply.bytes.equals(PDF)]).toEqual([200, true]);
    await vi.waitFor(() => expect(existsSync(join(cache(), "archives", "1a-2b"))).toBe(false));
    expect(existsSync(other), "the export of another app stays").toBe(true);
    expect((await download(zip)).status).toBe(404);
  });

  it("keeps every file that is not the file of an export", async () => {
    const files = [
      put(join(documents(), "Rechnungen", "RE-2026-0001.pdf")),
      put(join(cache(), "pdf-preview", "Vorschau-Rechnung-1.pdf")),
      put(join(cache(), "archives", "lose.zip")),
      put(join(cache(), "archives", "a", "b", "tief.zip")),
    ];

    for (const path of files) expect((await download(path)).status).toBe(200);

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(files.map((path) => existsSync(path))).toEqual([true, true, true, true]);
  });

  it("refuses what lies outside the documents and the cache, whatever the path looks like", async () => {
    const outside = [
      join(api.state.dataDir, "state", "devices.json"),
      join(api.state.dataDir, "zettel.db"),
      put(join(api.state.dataDir, "state", "uploads", "offen", "beleg.pdf")),
      process.execPath,
      "Rechnungen/RE-1.pdf",
      join(documents(), "..", "zettel.db"),
      documents(),
    ];

    for (const path of outside) {
      const reply = await download(path);
      expect([path, reply.status]).toEqual([path, 403]);
      expect(errorOf(reply)).toMatchObject({ code: "FORBIDDEN", message: expect.stringMatching(/liegt nicht im Datenbestand des Servers/) });
    }
  });

  it("refuses a file reached through a link that leaves the data set", async () => {
    symlinkSync(join(api.state.dataDir, "state"), join(documents(), "Abkürzung"), "junction");

    const reply = await download(join(documents(), "Abkürzung", "devices.json"));

    expect(reply.status).toBe(403);
  });

  it("answers 404 for a file that is not there and for a folder", async () => {
    mkdirSync(join(documents(), "Rechnungen.pdf"), { recursive: true });

    const missing = await download(join(documents(), "Rechnungen.pdf", "gibt-es-nicht.pdf"));
    const folder = await download(join(documents(), "Rechnungen.pdf"));

    expect([missing.status, errorOf(missing).code]).toEqual([404, "NOT_FOUND"]);
    expect([folder.status, errorOf(folder).code]).toEqual([404, "NOT_FOUND"]);
  });

  it("sends only the kinds of file the app takes: a copy of the database in the cache stays where it is", async () => {
    const refused = [
      put(join(cache(), "zettel-kopie.db")),
      put(join(cache(), "pdf-preview", "Vorschau.pdf.lnk")),
      put(join(documents(), "Rechnungen", "RE-1.exe")),
      put(join(documents(), "Rechnungen", "ohne-endung")),
      put(join(documents(), "notiz.txt")),
    ];
    const sent = DOWNLOAD_EXTENSIONS.map((extension, i) => put(join(documents(), `Beleg-${i}.${i % 2 ? extension.toUpperCase() : extension}`)));

    for (const path of refused) expect([path, (await download(path)).status], path).toEqual([path, 403]);
    for (const path of sent) expect([path, (await download(path)).status], path).toEqual([path, 200]);
    expect(errorOf(await download(refused[0]))).toMatchObject({ code: "FORBIDDEN" });
  });

  it("names the same kinds of file as the app does", () => {
    const rust = readFileSync(join(import.meta.dirname, "..", "..", "src-tauri", "src", "core_download.rs"), "utf8");
    const list = /const DOWNLOAD_EXTENSIONS: &\[&str\] = &\[([^\]]*)\];/.exec(rust)?.[1];

    expect(list, "DOWNLOAD_EXTENSIONS in core_download.rs").toBeDefined();
    const inApp = [...list!.matchAll(/"([a-z0-9]+)"/g)].map(([, extension]) => extension);
    expect([...DOWNLOAD_EXTENSIONS].sort()).toEqual(inApp.sort());
  });

  it("refuses a file above the limit without sending any of it", async () => {
    const path = join(documents(), "gross.zip");
    mkdirSync(documents(), { recursive: true });
    const fd = openSync(path, "w");
    closeSync(fd);
    truncateSync(path, MAX_DOWNLOAD_BYTES + 1);

    const reply = await download(path);

    expect(reply.status).toBe(413);
    expect(errorOf(reply).code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("wants the path of a file", async () => {
    for (const path of [undefined, "", 42, ["a"]]) expect([path, (await download(path)).status]).toEqual([path, 400]);
  });

  it("is for the desktop app only", async () => {
    const path = put(join(documents(), "a.pdf"));

    expect((await download(path, api.state.token)).status).toBe(403);
    const anonymous = await fetch(`http://${LOOPBACK}:${api.state.server.port}/api/core/files`, { method: "POST", body: "{}" });
    expect(anonymous.status).toBe(401);
  });

  it("is not offered as a GET, whose URL the server would log with the path", async () => {
    const res = await api.call("GET", "/api/core/files?path=x", { token: (await api.pairDevice("desktop")).token });

    expect(res.status).toBe(405);
  });
});
