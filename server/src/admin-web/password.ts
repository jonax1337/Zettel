import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { writeJsonAtomic } from "../atomic-file";
import { readStateFile } from "./state-file";

/** Plan 3.3: one of the OWASP scrypt settings, 32 MiB (128 * N * r) per hash, light enough for a small NAS. */
export type ScryptParams = { N: number; r: number; p: number };
export const SCRYPT_PARAMS: ScryptParams = { N: 2 ** 15, r: 8, p: 3 };
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
/** Node's limit for one derivation; twice the memory the production parameters need. */
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;
/** How many requests may wait for the hash that is running before the next one is turned away. */
export const MAX_WAITING_HASHES = 4;
export const BUSY_RETRY_AFTER_SECONDS = 2;
const FILE_VERSION = 1;

const RESET_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RESET_LENGTH = 20;
const RESET_GROUP = 4;

type PasswordFile = { version: 1; algorithm: "scrypt"; N: number; r: number; p: number; salt: string; hash: string; changedAt: string };

/** The login queue is full; the caller answers 503 `BUSY` with `retry-after`. */
export class BusyError extends Error {
  readonly retryAfterSeconds = BUSY_RETRY_AFTER_SECONDS;
  constructor() {
    super("Der Server prüft gerade andere Anmeldungen. Gleich noch einmal versuchen.");
  }
}

/** The password breaks a rule of the policy; the message is for the person who chose it and never contains the password. */
export class PasswordPolicyError extends Error {}

/** The password file exists but is not usable; the message says what to do. */
export class PasswordFileError extends Error {
  constructor(path: string, reason: string) {
    super(
      `${path} ist beschädigt (${reason}). Die Datei löschen, den Server neu starten und danach mit "zettel-server admin-password" ein neues Passwort setzen.`,
    );
  }
}

type Waiter = { resolve: () => void; priority: boolean };

/**
 * Runs one task at a time. `run` is for logins: at most `MAX_WAITING_HASHES` of them wait, the next one gets a
 * `BusyError`. `runPriority` is for the owner changing the password (setup, change, reset): it never gets a
 * `BusyError` and goes ahead of every waiting login, so a flood of logins cannot keep the owner out.
 */
export class SerialQueue {
  private running = false;
  private readonly waiting: Waiter[] = [];

  run<T>(task: () => Promise<T>): Promise<T> {
    if (this.running && this.waiting.filter((waiter) => !waiter.priority).length >= MAX_WAITING_HASHES) return Promise.reject(new BusyError());
    return this.execute(task, false);
  }

  runPriority<T>(task: () => Promise<T>): Promise<T> {
    return this.execute(task, true);
  }

  private async execute<T>(task: () => Promise<T>, priority: boolean): Promise<T> {
    if (this.running) {
      // The task that finishes hands its slot over, so `running` stays true.
      await new Promise<void>((resolve) => this.enqueue({ resolve, priority }));
    } else {
      this.running = true;
    }
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next.resolve();
      else this.running = false;
    }
  }

  /** Priority waiters keep their own order and stand before every login. */
  private enqueue(waiter: Waiter): void {
    if (!waiter.priority) {
      this.waiting.push(waiter);
      return;
    }
    const firstLogin = this.waiting.findIndex((other) => !other.priority);
    this.waiting.splice(firstLogin < 0 ? this.waiting.length : firstLogin, 0, waiter);
  }
}

/** The one form a password is hashed and compared in, so that the same text typed on another system still fits. */
const normalized = (password: string) => password.normalize("NFC");
const codePointCount = (text: string) => [...text].length;

/** The reason a password may not be used, in German; null when it may. */
export function checkPasswordPolicy(password: string, serverName: string): string | null {
  const given = normalized(password);
  if (/\p{Surrogate}/u.test(given)) return "Das Passwort enthält ungültige Zeichen.";
  const length = codePointCount(given);
  if (length < PASSWORD_MIN_LENGTH) return `Das Passwort braucht mindestens ${PASSWORD_MIN_LENGTH} Zeichen.`;
  if (length > PASSWORD_MAX_LENGTH) return `Das Passwort darf höchstens ${PASSWORD_MAX_LENGTH} Zeichen haben.`;
  if (given.toLowerCase() === normalized(serverName).trim().toLowerCase()) return "Das Passwort darf nicht der Name des Servers sein.";
  return null;
}

/**
 * A password for the reset (plan 3.9): 20 Crockford base32 characters are 100 bits, shown in groups of four.
 * The hyphens are part of the password, so that what is shown is exactly what is typed and hashed.
 */
export function generateResetPassword(): string {
  const bytes = randomBytes(RESET_LENGTH);
  // 32 divides 256, so the low five bits of a byte are uniform.
  const characters = Array.from(bytes, (byte) => RESET_ALPHABET[byte & 31]);
  const groups: string[] = [];
  for (let i = 0; i < characters.length; i += RESET_GROUP) groups.push(characters.slice(i, i + RESET_GROUP).join(""));
  return groups.join("-");
}

const derive = (password: string, salt: Buffer, { N, r, p }: ScryptParams, keyLength: number) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, keyLength, { N, r, p, maxmem: SCRYPT_MAXMEM }, (error, key) => (error ? reject(error) : resolve(key)));
  });

/** Base64 that decodes to `min` to `max` bytes and is written the way Buffer writes it back. */
function decodeBase64(value: unknown, min: number, max: number): Buffer | null {
  if (typeof value !== "string") return null;
  const bytes = Buffer.from(value, "base64");
  return bytes.length >= min && bytes.length <= max && bytes.toString("base64") === value ? bytes : null;
}

const isPowerOfTwo = (n: number) => Number.isInteger(n) && n >= 2 && (n & (n - 1)) === 0;

/** The reason the parameters are not acceptable for scrypt here, or null: the cost a file may demand is bounded. */
function paramsProblem({ N, r, p }: ScryptParams): string | null {
  if (!isPowerOfTwo(N) || !Number.isInteger(r) || !Number.isInteger(p)) return "ungültige scrypt-Parameter";
  if (r < 1 || r > 32 || p < 1 || p > 16) return "scrypt-Parameter außerhalb des erlaubten Bereichs";
  if (128 * N * r > SCRYPT_MAXMEM / 2) return "scrypt-Parameter brauchen zu viel Speicher";
  return null;
}

function parsePasswordFile(path: string, text: string): PasswordFile {
  let file: Partial<PasswordFile>;
  try {
    file = JSON.parse(text);
  } catch {
    throw new PasswordFileError(path, "keine gültige JSON-Datei");
  }
  if (file === null || typeof file !== "object" || Array.isArray(file)) throw new PasswordFileError(path, "kein JSON-Objekt");
  if (file.version !== FILE_VERSION) throw new PasswordFileError(path, `unbekannte Version ${file.version}`);
  if (file.algorithm !== "scrypt") throw new PasswordFileError(path, `unbekanntes Verfahren ${file.algorithm}`);
  const problem = paramsProblem(file as ScryptParams);
  if (problem) throw new PasswordFileError(path, problem);
  if (!decodeBase64(file.salt, 8, 64)) throw new PasswordFileError(path, "ungültiges Salz");
  if (!decodeBase64(file.hash, 16, 64)) throw new PasswordFileError(path, "ungültiger Hash");
  return file as PasswordFile;
}

const sameParams = (a: ScryptParams, b: ScryptParams) => a.N === b.N && a.r === b.r && a.p === b.p;

/**
 * The password of the web administration in `state/admin-password.json` (plan 3.3), outside the database so it
 * never reaches a backup. Hashing runs one at a time in this object's queue; `params` is for tests only, the
 * server always uses `SCRYPT_PARAMS`.
 */
export class AdminPassword {
  private readonly queue = new SerialQueue();

  private constructor(
    private readonly path: string,
    private file: PasswordFile | null,
    private readonly params: ScryptParams,
  ) {}

  /**
   * Throws `PasswordFileError` when the file exists but is broken, and `StateFileReadError` when it cannot be read:
   * the server does not start with half a password, and does not mistake an unreadable file for none.
   */
  static open(path: string, params: ScryptParams = SCRYPT_PARAMS): AdminPassword {
    const text = readStateFile(path);
    return new AdminPassword(path, text === null ? null : parsePasswordFile(path, text), params);
  }

  get isSet(): boolean {
    return this.file !== null;
  }

  /** Stores `password` as the new one, ahead of waiting logins and without a wait limit. Throws `PasswordPolicyError`. */
  async set(password: string, serverName: string, now: number): Promise<void> {
    const problem = checkPasswordPolicy(password, serverName);
    if (problem) throw new PasswordPolicyError(problem);
    await this.queue.runPriority(() => this.store(normalized(password), now));
  }

  /**
   * Whether `password` is the stored one. A right password on older parameters is hashed again with the current
   * ones in the same turn of the queue. Throws `BusyError` when too many hashes wait.
   */
  async verify(password: string, now: number): Promise<boolean> {
    if (!this.file) return false;
    const given = normalized(password);
    // Longer than any allowed password: cannot be the right one, and not worth a hash.
    if (codePointCount(given) > PASSWORD_MAX_LENGTH) return false;
    return this.queue.run(async () => {
      const file = this.file;
      if (!file) return false;
      const stored = Buffer.from(file.hash, "base64");
      const actual = await derive(given, Buffer.from(file.salt, "base64"), file, stored.length);
      if (!timingSafeEqual(actual, stored)) return false;
      if (!sameParams(file, this.params)) await this.store(given, now);
      return true;
    });
  }

  private async store(password: string, now: number): Promise<void> {
    const salt = randomBytes(SALT_LENGTH);
    const hash = await derive(password, salt, this.params, KEY_LENGTH);
    const file: PasswordFile = {
      version: FILE_VERSION,
      algorithm: "scrypt",
      ...this.params,
      salt: salt.toString("base64"),
      hash: hash.toString("base64"),
      changedAt: new Date(now).toISOString(),
    };
    writeJsonAtomic(this.path, file);
    this.file = file;
  }
}
