import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { error, HttpError } from "./reply";
import { startServer, type RunningServer, type ServerOptions } from "./server";
import { FREE_SPACE_RESERVE_BYTES, MAX_BACKUP_UPLOAD_BYTES, requiredFreeBytes } from "./setup-import";
import { LINK_PREFIX } from "./testing/setup-client";
import { apiClient } from "./testing/api-client";
import { fakeZettelHost } from "./testing/fake-host";
import { setupClient } from "./testing/setup-client";
import { migrateDatabase } from "./zettel-host";

/** The backup upload of the setup page (plan 6.3) with the stand-in for zettel-host; the real one is in setup-import-real-host.test.ts. */

const T0 = Date.UTC(2026, 11, 7, 12);
const ZIP_MAGIC = Buffer.from("PK\x03\x04", "latin1");
const FIRST_NAME = "import-2026-12-07_12-00-00.zip";
const SECOND_NAME = "import-2026-12-07_12-00-00-2.zip";
/** An upload that arrived whole waits under this name until its restore starts. */
const waiting = (name: string) => `${name}.upload`;
/** What the volume has free, for the server under test; the tests that look at the space set it. */
let freeBytes = Number.MAX_SAFE_INTEGER;

let root: string;
let dataDir: string;
let server: RunningServer;
let logged: string[];

const importedFlag = () => JSON.parse(readFileSync(join(dataDir, "state", "setup.json"), "utf8")).imported;
const folder = () => join(dataDir, "documents", "Backups");
const filesInFolder = () => (existsSync(folder()) ? readdirSync(folder()).sort() : []);
const client = setupClient(() => server, () => logged);
const { admin, call, newCode, pairDevice } = apiClient(() => server, () => join(dataDir, "state"));

const start = (options: Partial<ServerOptions> = {}) =>
  startServer({
    dataDir,
    port: 0,
    adminPort: 0,
    transport: { kind: "proxy" },
    publicUrl: "https://zettel.example.test",
    zettelHost: fakeZettelHost(),
    log: (line) => logged.push(line),
    now: () => T0,
    freeBytes: async () => freeBytes,
    ...options,
  });

async function until(condition: () => boolean): Promise<void> {
  for (let waited = 0; !condition(); waited += 20) {
    if (waited > 5000) throw new Error("Die Bedingung trat nicht ein.");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** An empty database at the current schema, made once: migrating takes the stand-in a process of its own. */
let migrated: Promise<Buffer> | undefined;
function migratedDatabase(): Promise<Buffer> {
  migrated ??= (async () => {
    const scratch = mkdtempSync(join(tmpdir(), "zettel-setup-import-template-"));
    try {
      await migrateDatabase(fakeZettelHost(), join(scratch, "zettel.db"));
      return readFileSync(join(scratch, "zettel.db"));
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  })();
  return migrated;
}

/** A backup in the form the stand-in reads: a database with one customer, behind the signature of a ZIP file. */
async function backupWith(customer: string, prefix: Buffer = ZIP_MAGIC): Promise<Buffer> {
  const path = join(root, `backup-${customer}.db`);
  writeFileSync(path, await migratedDatabase());
  const db = new DatabaseSync(path);
  db.prepare("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', ?)").run(customer);
  db.close();
  return Buffer.concat([prefix, readFileSync(path)]);
}

const customerNames = () => {
  const db = new DatabaseSync(join(dataDir, "zettel.db"), { readOnly: true });
  try {
    return (db.prepare("SELECT name FROM customers ORDER BY id").all() as { name: string }[]).map((c) => c.name);
  } finally {
    db.close();
  }
};

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "zettel-setup-import-"));
  dataDir = join(root, "daten");
  logged = [];
  freeBytes = Number.MAX_SAFE_INTEGER;
  server = await start();
  await client.openSession();
});

afterEach(async () => {
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

describe("the upload", () => {
  it("stores the file as import-<time>.zip and says its name and size, with no .part left", async () => {
    const body = Buffer.concat([ZIP_MAGIC, Buffer.from("ein Backup")]);

    expect(await client.upload(body)).toMatchObject({ status: 201, body: { name: FIRST_NAME, size: body.length } });

    expect(filesInFolder()).toEqual([waiting(FIRST_NAME)]);
    expect(readFileSync(join(folder(), waiting(FIRST_NAME)))).toEqual(body);
  });

  it("takes an encrypted backup by its signature", async () => {
    expect((await client.upload(Buffer.from("ZETTEL-ENC-1 und der Rest"))).status).toBe(201);
  });

  it("is replaced by the next upload, which gives the first one's room back", async () => {
    await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.from("erstes")]));
    const second = Buffer.concat([ZIP_MAGIC, Buffer.from("zweites")]);

    expect((await client.upload(second)).body.name).toBe(FIRST_NAME);

    expect(filesInFolder()).toEqual([waiting(FIRST_NAME)]);
    expect(readFileSync(join(folder(), waiting(FIRST_NAME)))).toEqual(second);
  });

  it("is no backup of the folder while it waits: not listed, and a backup with its name only once the restore starts", async () => {
    await client.upload(await backupWith("Acme GmbH"));
    expect((await admin("GET", "/api/backups")).body.backups).toEqual([]);

    await client.call("POST", "/api/setup/restore", { name: FIRST_NAME });

    expect((await admin("GET", "/api/backups")).body.backups).toMatchObject([{ kind: "pre-restore" }, { name: FIRST_NAME, kind: "import" }]);
  });

  it("takes a file of exactly the limit through the size check, and refuses one byte more", async () => {
    // No free space, so that the answer comes before any byte: 507 says the size check was passed.
    freeBytes = 0;

    for (const [size, status] of [
      [MAX_BACKUP_UPLOAD_BYTES, 507],
      [MAX_BACKUP_UPLOAD_BYTES + 1, 413],
    ] as const) {
      const upload = client.beginUpload({ "content-length": String(size) });
      expect((await upload.answer).status, String(size)).toBe(status);
      upload.req.destroy();
    }
    expect(filesInFolder()).toEqual([]);
  });
});

describe("a refusal from the headers", () => {
  /** Sends the headers only and takes the answer: a server that read the body first would wait for it for good. */
  async function refusedUnread(headers: Record<string, string>) {
    const upload = client.beginUpload(headers);
    const answer = await upload.answer;
    upload.req.destroy();
    return answer;
  }

  it("is 413 for a file over 8 GB, with the connection closed and no byte read", async () => {
    const answer = await refusedUnread({ "content-length": String(MAX_BACKUP_UPLOAD_BYTES + 1) });

    expect(answer).toMatchObject({ status: 413, body: { error: { code: "PAYLOAD_TOO_LARGE" } } });
    expect(answer.headers.connection).toBe("close");
    expect(filesInFolder()).toEqual([]);
  });

  it("is 411 for a body of no announced size", async () => {
    const answer = await refusedUnread({ "transfer-encoding": "chunked" });

    expect(answer).toMatchObject({ status: 411, body: { error: { code: "LENGTH_REQUIRED" } } });
    expect(filesInFolder()).toEqual([]);
  });

  it("is 400 for an empty file", async () => {
    expect((await refusedUnread({ "content-length": "0" })).status).toBe(400);
  });

  describe("for lack of space", () => {
    const SIZE = 100;

    it("is 507 when less than twice the size plus 1 GB is free, with no byte read", async () => {
      freeBytes = requiredFreeBytes(SIZE) - 1;

      const answer = await refusedUnread({ "content-length": String(SIZE) });

      expect(answer).toMatchObject({ status: 507, body: { error: { code: "INSUFFICIENT_STORAGE" } } });
      expect(answer.headers.connection).toBe("close");
      expect(filesInFolder()).toEqual([]);
    });

    it("takes the upload when exactly that much is free", async () => {
      freeBytes = 2 * SIZE + FREE_SPACE_RESERVE_BYTES;

      expect((await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.alloc(SIZE - ZIP_MAGIC.length)]))).status).toBe(201);
    });

    it("deletes the upload that waited before it looks at the space, whose room that gives back", async () => {
      await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.from("wartet")]));
      freeBytes = 0;

      expect((await refusedUnread({ "content-length": String(SIZE) })).status).toBe(507);
      expect(filesInFolder()).toEqual([]);
    });
  });

  it("is 409 once a phone is paired, for the upload and the restore, and writes nothing", async () => {
    await pairDevice("phone");

    const upload = await refusedUnread({ "content-length": "10" });
    const restore = await client.call("POST", "/api/setup/restore", { name: FIRST_NAME });

    expect(upload).toMatchObject({ status: 409, body: { error: { code: "SETUP_LOCKED" } } });
    expect(restore).toMatchObject({ status: 409, body: { error: { code: "SETUP_LOCKED" } } });
    expect(filesInFolder()).toEqual([]);
  });

  it("is 409 for the restore of an upload that waited when a device was paired meanwhile, and deletes it", async () => {
    await client.upload(await backupWith("Acme GmbH"));
    await pairDevice("phone");

    expect(await client.call("POST", "/api/setup/restore", { name: FIRST_NAME })).toMatchObject({ status: 409, body: { error: { code: "SETUP_LOCKED", removed: true } } });

    expect(filesInFolder()).toEqual([]);
    expect(customerNames()).toEqual([]);
  });

  it("makes no pairing code while an upload runs, over the link or in the admin API, and makes them again after it", async () => {
    const upload = client.beginUpload({ "content-length": "20" });
    upload.req.write(Buffer.concat([ZIP_MAGIC, Buffer.from("zehn")]));
    await until(() => filesInFolder().length === 1);

    const overLink = await client.call("POST", "/api/setup/codes", { role: "phone" });
    const inAdmin = await admin("POST", "/api/codes", { role: "phone" });
    upload.req.end(Buffer.alloc(20 - ZIP_MAGIC.length - 4));
    await upload.answer;

    expect(overLink).toMatchObject({ status: 409, body: { error: { code: "IMPORT_BUSY" } } });
    expect(inAdmin).toMatchObject({ status: 409, body: { error: { code: "IMPORT_BUSY" } } });
    expect((await client.call("POST", "/api/setup/codes", { role: "phone" })).status).toBe(201);
  });

  describe("tells the page what fits before it sends", () => {
    const room = async () => (await client.call("GET", "/api/setup")).body;

    it("the free space and the largest upload that fits, which is the limit while there is much room", async () => {
      freeBytes = 50 * 1024 ** 3;

      expect(await room()).toMatchObject({ backupFreeBytes: freeBytes, backupFitsBytes: MAX_BACKUP_UPLOAD_BYTES });
    });

    it("the largest upload that fits, which the server then takes: twice that plus 1 GB is free", async () => {
      freeBytes = requiredFreeBytes(5000);

      expect(await room()).toMatchObject({ backupFreeBytes: freeBytes, backupFitsBytes: 5000 });
      expect((await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.alloc(4996)]))).status).toBe(201);
    });

    it("none when the reserve is not even free", async () => {
      freeBytes = FREE_SPACE_RESERVE_BYTES - 1;

      expect(await room()).toMatchObject({ backupFitsBytes: 0 });
    });

    it("the room an upload that waits gives back, since the next upload deletes it first", async () => {
      await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.alloc(996)]));
      freeBytes = 7;

      expect(await room()).toMatchObject({ backupFreeBytes: 1007 });
    });
  });

  it("pairs no device while an upload runs, for every role, and keeps the code for after it", async () => {
    const codes = { phone: await newCode("phone"), desktop: await newCode("desktop") };
    const upload = client.beginUpload({ "content-length": "20" });
    upload.req.write(Buffer.concat([ZIP_MAGIC, Buffer.from("zehn")]));
    await until(() => filesInFolder().length === 1);

    const during = await Promise.all((["phone", "desktop"] as const).map((role) => call("POST", "/api/v1/pair", { body: { code: codes[role], deviceName: "Gerät", platform: "android" } })));
    upload.req.end(Buffer.alloc(20 - ZIP_MAGIC.length - 4));
    await upload.answer;

    expect(during.map((answer) => [answer.status, answer.body.error?.code])).toEqual([[409, "IMPORT_BUSY"], [409, "IMPORT_BUSY"]]);
    expect((await call("POST", "/api/v1/pair", { body: { code: codes.phone, deviceName: "Gerät", platform: "android" } })).status).toBe(201);
  });

  it("tells the page that the import is locked and what it may send", async () => {
    expect((await client.call("GET", "/api/setup")).body).toMatchObject({ setupLink: { import: true }, backupMaxBytes: MAX_BACKUP_UPLOAD_BYTES });
    await pairDevice("phone");

    expect((await client.call("GET", "/api/setup")).body).toMatchObject({ setupLink: { import: false } });
  });
});

describe("a file that is no backup", () => {
  it("is 415 when it starts with neither a ZIP signature nor ZETTEL-ENC-1, and leaves no file", async () => {
    const answer = await client.upload(Buffer.from("%PDF-1.7 ein Beleg"));

    expect(answer).toMatchObject({ status: 415, body: { error: { code: "UNSUPPORTED_FILE" } } });
    expect(filesInFolder()).toEqual([]);
  });

  it("is judged by its first bytes only, so a signature that is cut short is no backup either", async () => {
    expect((await client.upload(Buffer.from("PK\x03"))).status).toBe(415);
  });
});

describe("a file that shows it is no backup", () => {
  it("is refused with the first bytes: the answer comes while the rest has not been sent, and nothing of it is kept", async () => {
    const upload = client.beginUpload({ "content-length": "5000000" });
    upload.req.write(Buffer.from("%PDF-1.7 ein Beleg, der noch lange weitergeht"));

    const answer = await upload.answer;
    upload.req.destroy();

    expect(answer).toMatchObject({ status: 415, body: { error: { code: "UNSUPPORTED_FILE" } }, headers: { connection: "close" } });
    expect(filesInFolder()).toEqual([]);
  });
});

describe("an upload that does not arrive whole", () => {
  it("leaves no file when the client breaks it off, and the next upload goes through", async () => {
    const broken = client.beginUpload({ "content-length": "1000" });
    broken.req.write(Buffer.concat([ZIP_MAGIC, Buffer.from("angefangen")]));
    await until(() => filesInFolder().length === 1);
    expect(filesInFolder()[0]).toMatch(/\.zip\.part$/);

    broken.req.destroy();
    await until(() => filesInFolder().length === 0);

    expect((await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.from("ganz")]))).status).toBe(201);
    expect(filesInFolder()).toEqual([waiting(FIRST_NAME)]);
  });

  it("is the only one at a time: a second answers 409 at once and the first still arrives", async () => {
    const first = client.beginUpload({ "content-length": "20" });
    first.req.write(Buffer.concat([ZIP_MAGIC, Buffer.from("zehn")]));
    await until(() => filesInFolder().length === 1);

    const second = await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.from("zweiter")]));
    first.req.end(Buffer.alloc(20 - ZIP_MAGIC.length - 4));

    expect(second).toMatchObject({ status: 409, body: { error: { code: "IMPORT_BUSY" } } });
    expect((await first.answer).status).toBe(201);
    expect(filesInFolder()).toEqual([waiting(FIRST_NAME)]);
  });
});

describe("the restore", () => {
  it("replaces the data with the backup's and leaves the setup open for the codes", async () => {
    await client.upload(await backupWith("Acme GmbH"));

    const restored = await client.call("POST", "/api/setup/restore", { name: FIRST_NAME });

    expect(restored).toMatchObject({
      status: 200,
      body: { restored: FIRST_NAME, kept: FIRST_NAME, warnings: [], integrity: { problems: [] }, text: expect.stringContaining(`Wiederhergestellt: ${FIRST_NAME}`) },
    });
    expect(customerNames()).toEqual(["Acme GmbH"]);
    expect(filesInFolder()).toEqual([FIRST_NAME, expect.stringMatching(/^pre-restore-/)]);
    expect(await client.call("GET", "/api/setup")).toMatchObject({ status: 200, body: { state: "open", setupLink: { import: true } } });
    expect((await client.call("POST", "/api/setup/codes", { role: "phone" })).status).toBe(201);
  });

  it("keeps an earlier import where it lies and names the next one apart from it", async () => {
    await client.upload(await backupWith("Acme GmbH"));
    await client.call("POST", "/api/setup/restore", { name: FIRST_NAME });

    expect((await client.upload(await backupWith("Beta KG"))).body.name).toBe(SECOND_NAME);

    expect(filesInFolder()).toEqual([waiting(SECOND_NAME), FIRST_NAME, expect.stringMatching(/^pre-restore-/)]);
  });

  it("is 422 for a backup the host refuses, and the file is gone", async () => {
    await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.from("kein Backup, nur der Anfang")]));

    const restored = await client.call("POST", "/api/setup/restore", { name: FIRST_NAME });

    expect(restored).toMatchObject({ status: 422, body: { error: { code: "BACKUP_REJECTED", removed: true } } });
    expect(filesInFolder()).toEqual([]);
    expect(customerNames()).toEqual([]);
  });

  it("is 422 for the wrong password of an encrypted backup, and the file is gone", async () => {
    await client.upload(await backupWith("Acme GmbH", Buffer.concat([ZIP_MAGIC, Buffer.from("FAKE-ENC:richtig\n")])));

    const restored = await client.call("POST", "/api/setup/restore", { name: FIRST_NAME, password: "falsch" });

    expect(restored).toMatchObject({ status: 422, body: { error: { code: "BACKUP_REJECTED" } } });
    expect(filesInFolder()).toEqual([]);
    expect(customerNames()).toEqual([]);
  });

  it("keeps its file once the data came from it, whatever fails afterwards, so that no later upload deletes the source of the data", async () => {
    await client.upload(await backupWith("Acme GmbH"));
    const backups = server.backups!;
    const restore = backups.restore.bind(backups);
    backups.restore = async (...args) => {
      await restore(...args);
      throw new HttpError(error(500, "RESTORE_FAILED", "Danach ist etwas gescheitert."));
    };

    expect(await client.call("POST", "/api/setup/restore", { name: FIRST_NAME })).toMatchObject({ status: 500, body: { error: { removed: false } } });
    await client.upload(await backupWith("Beta KG"));

    expect(filesInFolder()).toEqual([waiting(SECOND_NAME), FIRST_NAME, expect.stringMatching(/^pre-restore-/)]);
    expect(customerNames()).toEqual(["Acme GmbH"]);
    expect((await client.call("POST", "/api/setup/restore", { name: FIRST_NAME })).status).toBe(409);
  });

  it("takes another name for the backup when a file of the upload's name appeared meanwhile, and never replaces that file", async () => {
    await client.upload(await backupWith("Acme GmbH"));
    writeFileSync(join(folder(), FIRST_NAME), "von Hand");

    const restored = await client.call("POST", "/api/setup/restore", { name: FIRST_NAME });

    expect(restored).toMatchObject({ status: 200, body: { restored: SECOND_NAME, kept: SECOND_NAME } });
    expect(readFileSync(join(folder(), FIRST_NAME), "utf8")).toBe("von Hand");
    expect(customerNames()).toEqual(["Acme GmbH"]);
  });

  it("is 409 for a name nobody uploaded, also for a backup that lies in the folder, and removes nothing", async () => {
    mkdirSync(folder(), { recursive: true });
    writeFileSync(join(folder(), "manual-2026-01-01_00-00-00.zip"), await backupWith("Acme GmbH"));

    for (const name of ["manual-2026-01-01_00-00-00.zip", FIRST_NAME, "../zettel.db", join(folder(), "manual-2026-01-01_00-00-00.zip")]) {
      expect(await client.call("POST", "/api/setup/restore", { name }), name).toMatchObject({ status: 409, body: { error: { code: "NOT_UPLOADED" } } });
    }
    expect(filesInFolder()).toEqual(["manual-2026-01-01_00-00-00.zip"]);
  });

  it("asks for a name, and takes a password that is text or none", async () => {
    expect((await client.call("POST", "/api/setup/restore", {})).status).toBe(400);
    expect((await client.call("POST", "/api/setup/restore", { name: FIRST_NAME, password: 5 })).status).toBe(400);
  });

  it("is also 409 once the file was restored: the name is good for one restore", async () => {
    await client.upload(await backupWith("Acme GmbH"));
    await client.call("POST", "/api/setup/restore", { name: FIRST_NAME });

    expect((await client.call("POST", "/api/setup/restore", { name: FIRST_NAME })).status).toBe(409);
  });
});

describe("a client that waits for 100 Continue", () => {
  const expecting = (headers: Record<string, string>) => {
    const upload = client.beginUpload({ expect: "100-continue", ...headers });
    let continued = false;
    upload.req.on("continue", () => (continued = true));
    return { ...upload, continued: () => continued };
  };

  it("gets the real status of a refusal from the headers and never the go-ahead, so it sends no body", async () => {
    const upload = expecting({ "content-length": String(MAX_BACKUP_UPLOAD_BYTES + 1) });

    expect((await upload.answer).status).toBe(413);
    expect(upload.continued()).toBe(false);
    upload.req.destroy();
  });

  it("gets the go-ahead of an upload that is accepted, and the answer after its body", async () => {
    const body = Buffer.concat([ZIP_MAGIC, Buffer.from("ein Backup")]);
    const upload = expecting({ "content-length": String(body.length) });
    await new Promise((resolve) => upload.req.once("continue", resolve));

    upload.req.end(body);

    expect((await upload.answer).status).toBe(201);
  });

  it("gets the go-ahead at once on any other route", async () => {
    const text = JSON.stringify({ name: "Büro" });
    const put = client.begin("PUT", "/api/setup", { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)), expect: "100-continue", "x-zettel-setup-session": client.sessionKey() });
    await new Promise((resolve) => put.req.once("continue", resolve));

    put.req.end(text);

    expect((await put.answer).status).toBe(200);
  });
});

describe("the time a request may take", () => {
  /** A fresh server with short times; the upload's body goes in pieces, so that the time can pass between them. */
  async function startWith(options: Partial<ServerOptions>) {
    await server.close();
    server = await start(options);
    await client.openSession();
  }
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("cuts an upload that moves no byte for the idle time, deletes its part and gives the upload back", async () => {
    await startWith({ uploadIdleMs: 300 });
    const stalled = client.beginUpload({ "content-length": "100" });
    stalled.req.write(Buffer.concat([ZIP_MAGIC, Buffer.from("angefangen")]));
    await until(() => filesInFolder().length === 1);

    await expect(stalled.answer).rejects.toThrow();

    await until(() => filesInFolder().length === 0);
    expect((await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.from("ganz")]))).status).toBe(201);
  });

  it("lets an upload take longer than any other request may, as long as it keeps moving bytes", async () => {
    await startWith({ requestTimeoutMs: 300, uploadIdleMs: 1000 });
    const slow = client.beginUpload({ "content-length": "40" });
    slow.req.write(Buffer.concat([ZIP_MAGIC, Buffer.alloc(6)]));
    for (let piece = 0; piece < 3; piece++) {
      await pause(150);
      slow.req.write(Buffer.alloc(10));
    }
    slow.req.end();

    expect((await slow.answer).status).toBe(201);
  });

  it("cuts a body of another route that has not arrived whole in the short time, however steadily it comes", async () => {
    await startWith({ requestTimeoutMs: 300, uploadIdleMs: 5000 });
    const slow = client.begin("PUT", "/api/setup", { "content-type": "application/json", "content-length": "1000", "x-zettel-setup-session": client.sessionKey() });
    const steady = setInterval(() => slow.req.write(" "), 50);

    try {
      await expect(slow.answer).rejects.toThrow();
    } finally {
      clearInterval(steady);
    }
  });
});

describe("a request that is refused while its body still comes", () => {
  /** Sends the headers, then a byte every 50 ms; resolves with how the connection ended and what was answered. */
  function dribble(path: string, headers: Record<string, string>) {
    const slow = client.begin("POST", path, { "content-length": "100000", ...headers });
    const steady = setInterval(() => slow.req.write(" "), 50);
    let closed = false;
    slow.req.on("close", () => (closed = true));
    return { ...slow, closed: () => closed, stop: () => clearInterval(steady) };
  }

  it("without a session on the upload route is cut at the short time, not exempt as a path", async () => {
    await server.close();
    server = await start({ requestTimeoutMs: 300, uploadIdleMs: 60_000 });
    const slow = dribble("/api/setup/backup", {});

    try {
      await until(slow.closed);
    } finally {
      slow.stop();
    }
  });

  it("ends the connection with its 401 instead of reading on, however long the short time is", async () => {
    await server.close();
    server = await start({ requestTimeoutMs: 600_000, uploadIdleMs: 60_000 });
    const slow = dribble("/api/setup/restore", {});

    try {
      await until(slow.closed);
    } finally {
      slow.stop();
    }
    await slow.answer.then((answer) => expect(answer).toMatchObject({ status: 401, headers: { connection: "close" } }), () => undefined);
  });
});

describe("a server that took a backup over the link", () => {
  const restoreAcme = async () => {
    await client.upload(await backupWith("Acme GmbH"));
    return client.call("POST", "/api/setup/restore", { name: FIRST_NAME });
  };

  it("gives no link after a restart without a device, answers 404 for the page, and says how to pair", async () => {
    expect((await restoreAcme()).status).toBe(200);
    expect(importedFlag()).toBe(true);
    await server.close();
    logged = [];

    server = await start();

    expect(logged.filter((line) => line.startsWith(LINK_PREFIX))).toEqual([]);
    expect(logged).toContain(`Backup eingespielt, kein Einrichtungslink mehr; erstes Gerät mit „zettel-server pair --data ${dataDir} --role desktop“ koppeln.`);
    for (const path of ["/setup", "/api/setup"]) expect((await client.call("GET", path)).status, path).toBe(404);
    expect(customerNames()).toEqual(["Acme GmbH"]);
  });

  it("keeps the session of this run: the owner pairs the first device on the same page", async () => {
    await restoreAcme();

    const code = await client.call("POST", "/api/setup/codes", { role: "desktop" });

    expect(code.status).toBe(201);
    expect(importedFlag()).toBe(true);
  });

  it("gives the link back after a restart when the import was refused", async () => {
    await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.from("kein Backup, nur der Anfang")]));

    expect((await client.call("POST", "/api/setup/restore", { name: FIRST_NAME })).status).toBe(422);

    expect(importedFlag()).toBe(false);
    await server.close();
    logged = [];
    server = await start();
    expect(logged.some((line) => line.startsWith(LINK_PREFIX))).toBe(true);
  });

  it("stays imported when a later restore is refused: the data of the first one is still there", async () => {
    await restoreAcme();
    await client.upload(Buffer.concat([ZIP_MAGIC, Buffer.from("kein Backup, nur der Anfang")]));

    const refused = await client.call("POST", "/api/setup/restore", { name: SECOND_NAME });

    expect(refused.status).toBe(422);
    expect(importedFlag()).toBe(true);
    expect(customerNames()).toEqual(["Acme GmbH"]);
  });

  it("puts a file the restore never started on back to waiting, so that it can be restored once the refusal is gone", async () => {
    await client.upload(await backupWith("Acme GmbH"));
    const backups = server.backups!;
    const restore = backups.restore.bind(backups);
    backups.restore = async () => {
      throw new HttpError(error(409, "RESTORING", "Es läuft schon eine Wiederherstellung."));
    };

    expect(await client.call("POST", "/api/setup/restore", { name: FIRST_NAME })).toMatchObject({ status: 409, body: { error: { code: "RESTORING", removed: false } } });
    expect(filesInFolder()).toEqual([waiting(FIRST_NAME)]);
    backups.restore = restore;

    expect((await client.call("POST", "/api/setup/restore", { name: FIRST_NAME })).status).toBe(200);
    expect(customerNames()).toEqual(["Acme GmbH"]);
  });

  it("restores nothing when setup.json cannot be written: 500, the data and the upload unchanged, and a retry goes through", async () => {
    await client.upload(await backupWith("Acme GmbH"));
    // The file is written through a temporary one beside it: a directory of that name fails the write.
    mkdirSync(join(dataDir, "state", "setup.json.tmp"));

    const failed = await client.call("POST", "/api/setup/restore", { name: FIRST_NAME });

    expect(failed).toMatchObject({ status: 500, body: { error: { code: "SETUP_WRITE_FAILED" } } });
    expect(customerNames()).toEqual([]);
    expect(filesInFolder()).toEqual([waiting(FIRST_NAME)]);
    expect(importedFlag()).toBe(false);
    rmSync(join(dataDir, "state", "setup.json.tmp"), { recursive: true });
    expect((await client.call("POST", "/api/setup/restore", { name: FIRST_NAME })).status).toBe(200);
    expect(customerNames()).toEqual(["Acme GmbH"]);
  });
});

describe("at the start", () => {
  it("deletes the import files that were left half received or never restored, and nothing else", async () => {
    await server.close();
    mkdirSync(folder(), { recursive: true });
    const kept = ["manual-2026-01-01_00-00-00.zip", "import-2026-01-01_00-00-00.zip", "andere.zip.part", "import-notizen.txt"];
    for (const name of [...kept, "import-2026-12-06_10-00-00.zip.part", "import-2026-12-06_10-00-00-2.zip.part", "import-2026-12-06_11-00-00.zip.upload"]) writeFileSync(join(folder(), name), "x");

    server = await start();

    expect(filesInFolder()).toEqual([...kept].sort());
    expect(logged).toContain(
      "Nicht eingespielte hochgeladene Backups gelöscht: import-2026-12-06_10-00-00-2.zip.part, import-2026-12-06_10-00-00.zip.part, import-2026-12-06_11-00-00.zip.upload",
    );
  });

  it("does not touch the folder of a companion's desktop app", async () => {
    await server.close();
    const desktop = { database: join(root, "app", "zettel.db"), documents: join(root, "app", "documents") };
    mkdirSync(join(desktop.documents, "Backups"), { recursive: true });
    await migrateDatabase(fakeZettelHost(), desktop.database);
    writeFileSync(join(desktop.documents, "Backups", "import-2026-12-06_10-00-00.zip.part"), "x");

    server = await start({ desktop });

    expect(readdirSync(join(desktop.documents, "Backups"))).toEqual(["import-2026-12-06_10-00-00.zip.part"]);
  });
});
