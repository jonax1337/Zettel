import { scryptSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AdminPassword,
  BUSY_RETRY_AFTER_SECONDS,
  BusyError,
  checkPasswordPolicy,
  generateResetPassword,
  MAX_WAITING_HASHES,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PasswordFileError,
  PasswordPolicyError,
  SCRYPT_PARAMS,
  SerialQueue,
  type ScryptParams,
} from "./password";
import { StateFileReadError } from "./state-file";

const T0 = Date.UTC(2026, 11, 8, 12);
/** Tests hash with these; the production parameters have a test of their own. */
const FAST: ScryptParams = { N: 16, r: 1, p: 1 };
const OTHER_FAST: ScryptParams = { N: 32, r: 1, p: 2 };
const GOOD = "correct horse battery";
const SERVER = "Zettel Server";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-admin-password-"));
  file = join(dir, "admin-password.json");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const stored = () => JSON.parse(readFileSync(file, "utf8"));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

describe("checkPasswordPolicy", () => {
  it("accepts 12 characters and refuses 11", () => {
    expect(PASSWORD_MIN_LENGTH).toBe(12);
    expect(checkPasswordPolicy("a".repeat(12), SERVER)).toBeNull();
    expect(checkPasswordPolicy("a".repeat(11), SERVER)).toContain("mindestens 12");
  });

  it("accepts 256 characters and refuses 257", () => {
    expect(PASSWORD_MAX_LENGTH).toBe(256);
    expect(checkPasswordPolicy("a".repeat(256), SERVER)).toBeNull();
    expect(checkPasswordPolicy("a".repeat(257), SERVER)).toContain("höchstens 256");
  });

  it("counts code points after NFC, not UTF-16 units or combining marks", () => {
    // Twelve emoji are 24 UTF-16 units but 12 code points; six are 12 units and 6 code points.
    expect(checkPasswordPolicy("😀".repeat(12), SERVER)).toBeNull();
    expect(checkPasswordPolicy("😀".repeat(6), SERVER)).not.toBeNull();
    // Twelve code points that compose to six.
    expect(checkPasswordPolicy("e\u0301".repeat(6), SERVER)).not.toBeNull();
    expect("e\u0301".repeat(6).length).toBe(12);
  });

  it("refuses the server name in any case and with surrounding space, and accepts a different one", () => {
    expect(checkPasswordPolicy("Zettel Server", SERVER)).toContain("Name des Servers");
    expect(checkPasswordPolicy("zettel server", SERVER)).toContain("Name des Servers");
    expect(checkPasswordPolicy("Zettel Server", "  Zettel Server ")).toContain("Name des Servers");
    expect(checkPasswordPolicy("Zettel Server 2", SERVER)).toBeNull();
  });

  it("refuses a lone surrogate, which would hash like a different text", () => {
    expect(checkPasswordPolicy(`${"a".repeat(12)}\ud800`, SERVER)).toContain("ungültige Zeichen");
  });

  it("never repeats the password in a message", () => {
    for (const password of ["short", "Zettel Server", "x".repeat(300)]) {
      expect(checkPasswordPolicy(password, SERVER) ?? "").not.toContain(password);
    }
  });
});

describe("AdminPassword", () => {
  it("round-trips a password through the file and a reopened store", async () => {
    const password = AdminPassword.open(file, FAST);
    expect(password.isSet).toBe(false);
    expect(await password.verify(GOOD, T0)).toBe(false);

    await password.set(GOOD, SERVER, T0);

    expect(password.isSet).toBe(true);
    expect(await password.verify(GOOD, T0)).toBe(true);
    expect(await password.verify("correct horse batterx", T0)).toBe(false);
    const reopened = AdminPassword.open(file, FAST);
    expect(reopened.isSet).toBe(true);
    expect(await reopened.verify(GOOD, T0)).toBe(true);
    expect(await reopened.verify("", T0)).toBe(false);
  });

  it("writes the format of plan 3.3 and never the password", async () => {
    await AdminPassword.open(file, FAST).set(GOOD, SERVER, T0);

    expect(stored()).toEqual({
      version: 1,
      algorithm: "scrypt",
      N: 16,
      r: 1,
      p: 1,
      salt: expect.stringMatching(/^[A-Za-z0-9+/]{22}==$/),
      hash: expect.stringMatching(/^[A-Za-z0-9+/]{43}=$/),
      changedAt: new Date(T0).toISOString(),
    });
    expect(readFileSync(file, "utf8")).not.toContain(GOOD);
  });

  it.skipIf(process.platform === "win32")("keeps the file readable by the server's user only", async () => {
    await AdminPassword.open(file, FAST).set(GOOD, SERVER, T0);

    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("uses a new salt for every password", async () => {
    const password = AdminPassword.open(file, FAST);
    await password.set(GOOD, SERVER, T0);
    const first = stored();
    await password.set(GOOD, SERVER, T0);

    expect(stored().salt).not.toBe(first.salt);
    expect(stored().hash).not.toBe(first.hash);
  });

  it("refuses a password against the policy and writes nothing", async () => {
    const password = AdminPassword.open(file, FAST);

    await expect(password.set("a".repeat(11), SERVER, T0)).rejects.toThrow(PasswordPolicyError);
    await expect(password.set(SERVER, SERVER, T0)).rejects.toThrow(PasswordPolicyError);

    expect(password.isSet).toBe(false);
    expect(() => readFileSync(file)).toThrow();
  });

  it("treats a password in decomposed Unicode like the composed one", async () => {
    const password = AdminPassword.open(file, FAST);
    await password.set("Gr\u00fc\u00dfe aus Berlin", SERVER, T0);

    expect(await password.verify("Gru\u0308\u00dfe aus Berlin", T0)).toBe(true);
  });

  it("turns a password longer than the limit away without hashing it", async () => {
    const password = AdminPassword.open(file, FAST);
    await password.set(GOOD, SERVER, T0);
    const queue = password["queue"] as SerialQueue;
    let hashes = 0;
    const run = queue.run.bind(queue);
    queue.run = (task) => (hashes++, run(task));

    expect(await password.verify("a".repeat(PASSWORD_MAX_LENGTH + 1), T0)).toBe(false);
    expect(hashes).toBe(0);
  });

  it("verifies with the parameters and hash length stored in the file, not the current ones", async () => {
    const salt = Buffer.from("0123456789abcdef");
    const hash = scryptSync(GOOD, salt, 64, OTHER_FAST);
    writeFileSync(
      file,
      JSON.stringify({ version: 1, algorithm: "scrypt", ...OTHER_FAST, salt: salt.toString("base64"), hash: hash.toString("base64"), changedAt: new Date(T0).toISOString() }),
    );

    // The current parameters differ from the stored ones: a hash made with them could not match.
    const password = AdminPassword.open(file, FAST);

    expect(await password.verify("wrong password!", T0)).toBe(false);
    expect(stored()).toMatchObject({ N: 32, r: 1, p: 2 });
    expect(await password.verify(GOOD, T0)).toBe(true);
  });

  describe("rehash", () => {
    async function oldFile() {
      await AdminPassword.open(file, FAST).set(GOOD, SERVER, T0);
      return stored();
    }

    it("hashes again with the current parameters after a right password on old ones", async () => {
      const before = await oldFile();
      const upgraded = AdminPassword.open(file, OTHER_FAST);

      expect(await upgraded.verify(GOOD, T0 + 1000)).toBe(true);

      expect(stored()).toMatchObject({ N: 32, r: 1, p: 2, changedAt: new Date(T0 + 1000).toISOString() });
      expect(stored().hash).not.toBe(before.hash);
      expect(await AdminPassword.open(file, OTHER_FAST).verify(GOOD, T0)).toBe(true);
    });

    it("leaves the file alone after a wrong password", async () => {
      const before = await oldFile();

      expect(await AdminPassword.open(file, OTHER_FAST).verify("not the password!", T0 + 1000)).toBe(false);

      expect(stored()).toEqual(before);
    });

    it("leaves a file on the current parameters alone", async () => {
      const before = await oldFile();

      expect(await AdminPassword.open(file, FAST).verify(GOOD, T0 + 1000)).toBe(true);

      expect(stored()).toEqual(before);
    });
  });

  describe("a file that cannot be read", () => {
    it("is not a broken one: the error names the code and does not say to delete the file", () => {
      mkdirSync(file);

      const open = () => AdminPassword.open(file, FAST);

      expect(open).toThrow(StateFileReadError);
      expect(open).toThrow("EISDIR");
      expect(open).not.toThrow(PasswordFileError);
      expect(open).not.toThrow(/löschen/);
    });
  });

  describe("a broken file", () => {
    const valid = () => ({ version: 1, algorithm: "scrypt", ...FAST, salt: Buffer.alloc(16, 1).toString("base64"), hash: Buffer.alloc(32, 2).toString("base64"), changedAt: "2026-12-08T12:00:00.000Z" });

    it.each([
      ["not JSON", "{nope"],
      ["not an object", "[]"],
      ["an unknown version", { ...valid(), version: 2 }],
      ["an unknown algorithm", { ...valid(), algorithm: "argon2id" }],
      ["N that is no power of two", { ...valid(), N: 1000 }],
      ["a cost that exceeds the memory limit", { ...valid(), N: 2 ** 20 }],
      ["p out of range", { ...valid(), p: 1000 }],
      ["a salt that is no base64", { ...valid(), salt: "%%%" }],
      ["a salt that is too short", { ...valid(), salt: Buffer.alloc(4).toString("base64") }],
      ["a hash that is missing", { ...valid(), hash: undefined }],
      ["a hash that is too short", { ...valid(), hash: Buffer.alloc(8).toString("base64") }],
    ])("fails the start for %s and names the way out", (_name, content) => {
      writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));

      const open = () => AdminPassword.open(file, FAST);

      expect(open).toThrow(PasswordFileError);
      expect(open).toThrow(file);
      expect(open).toThrow("zettel-server admin-password");
    });

    it("accepts the valid control file", () => {
      writeFileSync(file, JSON.stringify(valid()));

      expect(AdminPassword.open(file, FAST).isSet).toBe(true);
    });
  });

  it("hashes with the production parameters of plan 3.3 within Node's memory limit", async () => {
    expect(SCRYPT_PARAMS).toEqual({ N: 32768, r: 8, p: 3 });

    const password = AdminPassword.open(file);
    await password.set(GOOD, SERVER, T0);

    expect(stored()).toMatchObject({ N: 32768, r: 8, p: 3 });
    expect(Buffer.from(stored().hash, "base64")).toHaveLength(32);
    expect(Buffer.from(stored().salt, "base64")).toHaveLength(16);
    expect(await AdminPassword.open(file).verify(GOOD, T0)).toBe(true);
    expect(await AdminPassword.open(file).verify("another password", T0)).toBe(false);
  });

  it("sets a password even when a flood of logins fills the queue, and ahead of the waiting ones", async () => {
    const password = AdminPassword.open(file, FAST);
    await password.set(GOOD, SERVER, T0);
    const finished: string[] = [];
    const track = <T>(name: string, promise: Promise<T>) => promise.finally(() => finished.push(name));

    // One login runs, four wait; a fifth would be BUSY.
    const logins = Array.from({ length: 5 }, (_, i) => track(`login ${i}`, password.verify(GOOD, T0)));
    const set = track("set", password.set("another good password", SERVER, T0));
    const results = await Promise.allSettled(logins);

    await set;
    expect(finished.indexOf("set")).toBe(1);
    expect(results.map((result) => (result.status === "fulfilled" ? result.value : "rejected"))).toEqual([true, ...Array(4).fill(false)]);
    expect(await password.verify("another good password", T0)).toBe(true);
  });

  it("lets many password changes in a row through, one at a time", async () => {
    const password = AdminPassword.open(file, FAST);

    await Promise.all(Array.from({ length: 8 }, (_, i) => password.set(`password number ${i}`, SERVER, T0)));

    expect(await password.verify("password number 7", T0)).toBe(true);
  });

  it("still turns a login away when the queue is full of logins, set or not", async () => {
    const password = AdminPassword.open(file, FAST);
    await password.set(GOOD, SERVER, T0);
    const logins = Array.from({ length: 5 }, () => password.verify(GOOD, T0));
    const changes = Array.from({ length: 3 }, (_, i) => password.set(`password number ${i}`, SERVER, T0));

    await expect(password.verify(GOOD, T0)).rejects.toThrow(BusyError);

    await Promise.all([...logins, ...changes]);
  });

  it("answers BUSY when five hashes wait for the one that runs", async () => {
    const password = AdminPassword.open(file, FAST);
    await password.set(GOOD, SERVER, T0);

    // The first verify runs, four wait, the sixth finds the queue full.
    const attempts = await Promise.allSettled(Array.from({ length: 6 }, () => password.verify(GOOD, T0)));

    expect(attempts.slice(0, 5).map((a) => a.status)).toEqual(Array(5).fill("fulfilled"));
    expect(attempts[5]).toMatchObject({ status: "rejected", reason: expect.any(BusyError) });
    expect((attempts[5] as PromiseRejectedResult).reason.retryAfterSeconds).toBe(2);
  });
});

describe("SerialQueue", () => {
  it("lets priority work wait without limit and go ahead of every waiting login", async () => {
    const queue = new SerialQueue();
    const gate = deferred();
    const finished: string[] = [];
    const named = (name: string) => queue.run(async () => void finished.push(name));
    const running = queue.run(() => gate.promise);
    const logins = ["login 1", "login 2", "login 3", "login 4"].map(named);

    const urgent = ["urgent 1", "urgent 2", "urgent 3", "urgent 4", "urgent 5", "urgent 6"].map((name) =>
      queue.runPriority(async () => void finished.push(name)),
    );
    await expect(queue.run(async () => 0)).rejects.toThrow(BusyError);

    gate.resolve();
    await Promise.all([running, ...logins, ...urgent]);
    expect(finished).toEqual(["urgent 1", "urgent 2", "urgent 3", "urgent 4", "urgent 5", "urgent 6", "login 1", "login 2", "login 3", "login 4"]);
  });

  it("does not count priority work against the logins that may wait", async () => {
    const queue = new SerialQueue();
    const gate = deferred();
    const running = queue.run(() => gate.promise);
    const urgent = Array.from({ length: 6 }, () => queue.runPriority(async () => 1));

    const logins = Array.from({ length: 4 }, () => queue.run(async () => 2));
    await expect(queue.run(async () => 3)).rejects.toThrow(BusyError);

    gate.resolve();
    await Promise.all([running, ...urgent, ...logins]);
  });

  it("lets one run and four wait, and turns the sixth away with retry-after 2", async () => {
    const queue = new SerialQueue();
    const gates = Array.from({ length: 5 }, deferred);
    const started: number[] = [];
    const runs = gates.map((gate, i) =>
      queue.run(async () => {
        started.push(i);
        await gate.promise;
        return i;
      }),
    );
    await Promise.resolve();

    const sixth = queue.run(async () => 5);

    expect(MAX_WAITING_HASHES).toBe(4);
    await expect(sixth).rejects.toMatchObject({ name: "Error", retryAfterSeconds: BUSY_RETRY_AFTER_SECONDS });
    await expect(sixth).rejects.toThrow(BusyError);
    expect(BUSY_RETRY_AFTER_SECONDS).toBe(2);
    expect(started).toEqual([0]);

    gates.forEach((gate) => gate.resolve());
    expect(await Promise.all(runs)).toEqual([0, 1, 2, 3, 4]);
    expect(started).toEqual([0, 1, 2, 3, 4]);
  });

  it("runs one task at a time", async () => {
    const queue = new SerialQueue();
    let active = 0;
    let most = 0;
    const task = async () => {
      active++;
      most = Math.max(most, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
    };

    await Promise.all(Array.from({ length: 5 }, () => queue.run(task)));

    expect(most).toBe(1);
  });

  it("accepts new work after the queue drained, and after a task that threw", async () => {
    const queue = new SerialQueue();
    await expect(queue.run(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");

    expect(await queue.run(async () => "next")).toBe("next");
    const gates = Array.from({ length: 5 }, deferred);
    const runs = gates.map((gate) => queue.run(() => gate.promise));
    gates.forEach((gate) => gate.resolve());
    await Promise.all(runs);
    expect(await queue.run(async () => "after a full queue")).toBe("after a full queue");
  });
});

describe("generateResetPassword", () => {
  it("is 20 Crockford base32 characters in five groups of four", () => {
    const password = generateResetPassword();

    expect(password).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){4}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(password.replaceAll("-", "")).toHaveLength(20);
  });

  it("differs every time and uses the whole alphabet over many draws", () => {
    const draws = Array.from({ length: 200 }, generateResetPassword);

    expect(new Set(draws).size).toBe(200);
    expect(new Set(draws.join("").replaceAll("-", "")).size).toBe(32);
  });

  it("passes the policy and is what logs in, exactly as shown", async () => {
    const generated = generateResetPassword();
    expect(checkPasswordPolicy(generated, SERVER)).toBeNull();

    const password = AdminPassword.open(file, FAST);
    await password.set(generated, SERVER, T0);

    expect(await password.verify(generated, T0)).toBe(true);
    expect(await password.verify(generated.replaceAll("-", ""), T0)).toBe(false);
  });
});
