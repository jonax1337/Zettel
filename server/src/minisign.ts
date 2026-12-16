import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";

// Verifies the minisign signatures that `tauri signer sign` writes (https://jedisct1.github.io/minisign/#signature-format),
// the same key and format as the app's updater feed. The server checks its own update feed (server.json) with it.
// No relative imports, only erasable TypeScript: server/scripts/server-feed.mjs imports this file as it is.

/** Wraps the 32 raw bytes of an Ed25519 public key into the SubjectPublicKeyInfo that node:crypto reads. */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const ALGORITHM_BYTES = 2;
const KEY_ID_BYTES = 8;
const ED25519_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;
/** Public keys and signatures are about 150 and 400 characters; anything far above is not one. */
const MAX_PUBLIC_KEY_BASE64 = 1024;
const MAX_SIGNATURE_BASE64 = 2048;
const MAX_TRUSTED_COMMENT_BYTES = 1024;

const UNTRUSTED_COMMENT = "untrusted comment:";
const TRUSTED_COMMENT = "trusted comment: ";
/** Comment lines are printable ASCII (tabs separate the fields of the trusted comment), nothing a terminal or a log could misread. */
const COMMENT_CHARACTERS = /^[\x20-\x7e\t]*$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** What the trusted comment says; it is covered by the signature, so it is as reliable as the file itself. */
export interface MinisignTrusted {
  timestamp?: number;
  file?: string;
  version?: string;
}

export type MinisignResult = { ok: true; trusted: MinisignTrusted } | { ok: false; reason: string };

export interface MinisignInput {
  /** The public key as `tauri.conf.json` has it (base64 of the `.pub` file). */
  publicKey: string;
  /** The signature as `tauri signer sign` writes it to the `.sig` file (base64 of the minisign file). */
  signature: string;
  message: Buffer;
  /** The trusted comment has to name this file. */
  expectFile?: string;
  /** The trusted comment has to bind the signature to this version. */
  expectVersion?: string;
}

class Rejected extends Error {}

const reject = (reason: string): never => {
  throw new Rejected(reason);
};

/** Base64 that decodes to exactly one byte string: no stray characters, no wrong padding. */
function strictBase64(text: string, what: string): Buffer {
  const bytes = Buffer.from(text, "base64");
  if (!BASE64.test(text) || bytes.toString("base64") !== text) reject(`${what} ist kein gültiges Base64.`);
  return bytes;
}

/** The lines of a minisign file; the last one may end with a line break. */
function fileLines(base64: string, what: string, maxBase64: number, count: number): string[] {
  const trimmed = base64.trim();
  if (trimmed.length > maxBase64) reject(`${what} ist zu lang.`);
  const lines = strictBase64(trimmed, what).toString("utf8").split("\n");
  if (lines.length === count + 1 && lines[count] === "") lines.pop();
  if (lines.length !== count) reject(`${what} hat nicht den Aufbau einer minisign-Datei.`);
  if (!lines[0].startsWith(UNTRUSTED_COMMENT) || !COMMENT_CHARACTERS.test(lines[0])) reject(`${what} hat keinen gültigen Kommentar.`);
  return lines;
}

export function parsePublicKey(publicKey: string): { keyId: Buffer; key: KeyObject } {
  const [, line] = fileLines(publicKey, "Der öffentliche Schlüssel", MAX_PUBLIC_KEY_BASE64, 2);
  const bytes = strictBase64(line, "Der öffentliche Schlüssel");
  if (bytes.length !== ALGORITHM_BYTES + KEY_ID_BYTES + ED25519_KEY_BYTES || bytes.toString("latin1", 0, ALGORITHM_BYTES) !== "Ed") {
    reject("Der öffentliche Schlüssel ist kein minisign-Ed25519-Schlüssel.");
  }
  const raw = bytes.subarray(ALGORITHM_BYTES + KEY_ID_BYTES);
  return {
    keyId: bytes.subarray(ALGORITHM_BYTES, ALGORITHM_BYTES + KEY_ID_BYTES),
    key: createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: "der", type: "spki" }),
  };
}

function parseSignature(signature: string) {
  const [, signatureLine, trustedLine, globalLine] = fileLines(signature, "Die Signatur", MAX_SIGNATURE_BASE64, 4);
  const bytes = strictBase64(signatureLine, "Die Signatur");
  if (bytes.length !== ALGORITHM_BYTES + KEY_ID_BYTES + ED25519_SIGNATURE_BYTES) reject("Die Signatur hat die falsche Länge.");
  const algorithm = bytes.toString("latin1", 0, ALGORITHM_BYTES);
  if (algorithm === "Ed") reject("Die Signatur nutzt das alte Verfahren Ed (ohne Hash); angenommen wird nur ED.");
  if (algorithm !== "ED") reject("Die Signatur nutzt ein unbekanntes Verfahren.");

  if (!trustedLine.startsWith(TRUSTED_COMMENT) || !COMMENT_CHARACTERS.test(trustedLine)) reject("Die Signatur hat keinen gültigen Trusted Comment.");
  const trustedComment = trustedLine.slice(TRUSTED_COMMENT.length);
  if (trustedComment.length > MAX_TRUSTED_COMMENT_BYTES) reject("Der Trusted Comment der Signatur ist zu lang.");
  const globalSignature = strictBase64(globalLine, "Die globale Signatur");
  if (globalSignature.length !== ED25519_SIGNATURE_BYTES) reject("Die globale Signatur hat die falsche Länge.");

  return {
    keyId: bytes.subarray(ALGORITHM_BYTES, ALGORITHM_BYTES + KEY_ID_BYTES),
    fileSignature: bytes.subarray(ALGORITHM_BYTES + KEY_ID_BYTES),
    trustedComment,
    globalSignature,
  };
}

/** `timestamp:…<TAB>file:…<TAB>version:…`, the form `tauri signer sign` writes; other fields are ignored. */
function parseTrustedComment(comment: string): MinisignTrusted {
  const fields = new Map<string, string>();
  for (const field of comment.split("\t")) {
    const separator = field.indexOf(":");
    if (separator < 1) reject("Der Trusted Comment der Signatur hat nicht die Form Name:Wert.");
    const name = field.slice(0, separator);
    if (fields.has(name)) reject(`Der Trusted Comment der Signatur nennt ${name} mehrfach.`);
    fields.set(name, field.slice(separator + 1));
  }
  const timestamp = fields.get("timestamp");
  if (timestamp !== undefined && !/^\d{1,15}$/.test(timestamp)) reject("Der Zeitstempel der Signatur ist keine Zahl.");
  return { timestamp: timestamp === undefined ? undefined : Number(timestamp), file: fields.get("file"), version: fields.get("version") };
}

/** What the caller handed over has the types of `MinisignInput`; it comes from files and the network, so the types are checked at run time. */
function requireInput({ publicKey, signature, message, expectFile, expectVersion }: MinisignInput): void {
  if (typeof publicKey !== "string") reject("Der öffentliche Schlüssel fehlt.");
  if (typeof signature !== "string") reject("Die Signatur fehlt.");
  if (!Buffer.isBuffer(message)) reject("Die Datei zur Signatur fehlt.");
  if (expectFile !== undefined && typeof expectFile !== "string") reject("Der erwartete Dateiname ist kein Text.");
  if (expectVersion !== undefined && typeof expectVersion !== "string") reject("Die erwartete Version ist kein Text.");
}

/**
 * Checks algorithm, key id, the signature of the file and the global signature over signature and trusted comment, then what
 * the trusted comment says. Never throws: bad input and anything unexpected come back as `{ ok: false, reason }`.
 *
 * It does not protect against a rollback. An old feed with its old, valid signature passes just like the current one; whoever
 * acts on a feed has to require its version to be higher than the installed one.
 */
export function verifyMinisign(input: MinisignInput): MinisignResult {
  try {
    requireInput(input);
    const { publicKey, signature, message, expectFile, expectVersion } = input;
    const { keyId, key } = parsePublicKey(publicKey);
    const parsed = parseSignature(signature);
    if (!parsed.keyId.equals(keyId)) reject("Die Signatur stammt von einem anderen Schlüssel.");

    // ED: the signature covers the BLAKE2b-512 hash of the file, not the file itself.
    const hash = createHash("blake2b512").update(message).digest();
    if (!verify(null, hash, key, parsed.fileSignature)) reject("Die Signatur passt nicht zur Datei.");
    const signedComment = Buffer.concat([parsed.fileSignature, Buffer.from(parsed.trustedComment, "latin1")]);
    if (!verify(null, signedComment, key, parsed.globalSignature)) reject("Die Signatur passt nicht zu ihrem Trusted Comment.");

    const trusted = parseTrustedComment(parsed.trustedComment);
    if (expectFile !== undefined && trusted.file !== expectFile) reject(`Die Signatur gilt für die Datei ${trusted.file ?? "(ohne Namen)"}, nicht für ${expectFile}.`);
    if (expectVersion !== undefined && trusted.version !== expectVersion) {
      reject(`Die Signatur bindet die Version ${trusted.version ?? "(ohne Version)"}, nicht ${expectVersion}.`);
    }
    return { ok: true, trusted };
  } catch (error) {
    if (error instanceof Rejected) return { ok: false, reason: error.message };
    return { ok: false, reason: `Die Prüfung der Signatur ist unerwartet fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}` };
  }
}
