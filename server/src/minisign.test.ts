import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePublicKey, verifyMinisign } from "./minisign";

// A real feed and the signature `tauri signer sign --app-version 0.32.0` made for it, with a key made for the fixture only.
const fixture = (name: string) => readFileSync(join(import.meta.dirname, "testing", "minisign-test-only", name));
const publicKey = fixture("test.key.pub").toString("utf8").trim();
const signature = fixture("server.json.sig").toString("utf8").trim();
const message = fixture("server.json");
const real = { publicKey, signature, message };

const encode = (lines: string[]) => Buffer.from(lines.join("\n") + "\n").toString("base64");
const decode = (base64: string) => Buffer.from(base64, "base64").toString("utf8").trimEnd().split("\n");
/** The signature with its four lines changed by `change`. */
const edited = (change: (lines: string[]) => void) => {
  const lines = decode(signature);
  change(lines);
  return encode(lines);
};
/** The bytes of the signature line (algorithm, key id, signature) changed by `change`. */
const withSignatureBytes = (change: (bytes: Buffer) => void) =>
  edited((lines) => {
    const bytes = Buffer.from(lines[1], "base64");
    change(bytes);
    lines[1] = bytes.toString("base64");
  });

const rejected = (input: Partial<Parameters<typeof verifyMinisign>[0]>) => {
  const result = verifyMinisign({ ...real, ...input });
  if (result.ok) throw new Error("accepted");
  return result.reason;
};

/** A key pair and a signer in the format of `tauri signer`, for the cases the real signature cannot reach (it cannot be re-signed). */
function testSigner() {
  const { publicKey: key, privateKey } = generateKeyPairSync("ed25519");
  const keyId = randomBytes(8);
  const raw = key.export({ format: "der", type: "spki" }).subarray(-32);
  return {
    publicKey: encode(["untrusted comment: minisign public key: test", Buffer.concat([Buffer.from("Ed"), keyId, raw]).toString("base64")]),
    sign: (body: Buffer, trustedComment: string, algorithm = "ED") => signWith(privateKey, keyId, body, trustedComment, algorithm),
  };
}
function signWith(privateKey: KeyObject, keyId: Buffer, body: Buffer, trustedComment: string, algorithm: string) {
  const signed = algorithm === "ED" ? createHash("blake2b512").update(body).digest() : body;
  const fileSignature = sign(null, signed, privateKey);
  const globalSignature = sign(null, Buffer.concat([fileSignature, Buffer.from(trustedComment)]), privateKey);
  return encode([
    "untrusted comment: signature from test key",
    Buffer.concat([Buffer.from(algorithm), keyId, fileSignature]).toString("base64"),
    `trusted comment: ${trustedComment}`,
    globalSignature.toString("base64"),
  ]);
}

describe("verifyMinisign with a signature of the tauri CLI", () => {
  it("accepts the feed and tells what the trusted comment says", () => {
    expect(verifyMinisign({ ...real, expectFile: "server.json", expectVersion: "0.32.0" })).toEqual({
      ok: true,
      trusted: { timestamp: 1796832260, file: "server.json", version: "0.32.0" },
    });
  });

  it("accepts a signature without the line break at its end", () => {
    expect(verifyMinisign({ ...real, signature: encode(decode(signature)).trimEnd() }).ok).toBe(true);
  });

  it("rejects a feed that has a byte more", () => {
    expect(rejected({ message: Buffer.concat([message, Buffer.from(" ")]) })).toBe("Die Signatur passt nicht zur Datei.");
  });

  it("rejects a feed that has a byte changed", () => {
    const changed = Buffer.from(message);
    changed[10] ^= 1;
    expect(rejected({ message: changed })).toBe("Die Signatur passt nicht zur Datei.");
  });

  it("rejects the feed of another version, signed or not, by the version in the trusted comment", () => {
    expect(rejected({ expectVersion: "0.32.1" })).toBe("Die Signatur bindet die Version 0.32.0, nicht 0.32.1.");
  });

  it("rejects the signature of another file", () => {
    expect(rejected({ expectFile: "latest.json" })).toBe("Die Signatur gilt für die Datei server.json, nicht für latest.json.");
  });

  it("rejects a signature of another key", () => {
    const reason = rejected({ signature: withSignatureBytes((bytes) => (bytes[2] ^= 1)) });
    expect(reason).toBe("Die Signatur stammt von einem anderen Schlüssel.");
  });

  it("rejects a signature that was changed", () => {
    expect(rejected({ signature: withSignatureBytes((bytes) => (bytes[40] ^= 1)) })).toBe("Die Signatur passt nicht zur Datei.");
  });

  it("rejects a trusted comment that was changed, because the global signature covers it", () => {
    const signature = edited((lines) => (lines[2] = lines[2].replace("version:0.32.0", "version:0.32.1")));
    expect(rejected({ signature, expectVersion: "0.32.1" })).toBe("Die Signatur passt nicht zu ihrem Trusted Comment.");
  });

  it("rejects the legacy algorithm Ed, which signs the file itself, and an unknown one", () => {
    expect(rejected({ signature: withSignatureBytes((bytes) => (bytes[1] = "d".charCodeAt(0))) })).toContain("alte Verfahren Ed");
    expect(rejected({ signature: withSignatureBytes((bytes) => (bytes[0] = "X".charCodeAt(0))) })).toBe("Die Signatur nutzt ein unbekanntes Verfahren.");
  });

  it("rejects a truncated signature", () => {
    expect(rejected({ signature: signature.slice(0, -4) })).toBe("Die globale Signatur ist kein gültiges Base64.");
    expect(rejected({ signature: signature.slice(0, -1) })).toBe("Die Signatur ist kein gültiges Base64.");
    expect(rejected({ signature: edited((lines) => (lines[1] = lines[1].slice(0, -8))) })).toBe("Die Signatur hat die falsche Länge.");
    expect(rejected({ signature: "" })).toBe("Die Signatur ist kein gültiges Base64.");
  });

  it("rejects a signature that is not strict base64", () => {
    expect(rejected({ signature: signature.slice(0, 20) + "!" + signature.slice(21) })).toBe("Die Signatur ist kein gültiges Base64.");
    expect(rejected({ signature: signature.slice(0, 20) + "\n" + signature.slice(20) })).toBe("Die Signatur ist kein gültiges Base64.");
  });

  it("rejects a signature file with another structure", () => {
    expect(rejected({ signature: edited((lines) => lines.push("extra")) })).toBe("Die Signatur hat nicht den Aufbau einer minisign-Datei.");
    expect(rejected({ signature: edited((lines) => (lines[2] = lines[2].replace("trusted comment: ", "trusted comment:"))) })).toBe(
      "Die Signatur hat keinen gültigen Trusted Comment.",
    );
    expect(rejected({ signature: edited((lines) => (lines[0] = "comment")) })).toBe("Die Signatur hat keinen gültigen Kommentar.");
    expect(rejected({ signature: edited((lines) => (lines[2] += "\r")) })).toBe("Die Signatur hat keinen gültigen Trusted Comment.");
    expect(rejected({ signature: "A".repeat(4096) })).toBe("Die Signatur ist zu lang.");
  });

  it("rejects a public key that is not a minisign Ed25519 key", () => {
    const body = decode(publicKey);
    expect(rejected({ publicKey: encode([body[0], Buffer.from(body[1], "base64").subarray(0, 41).toString("base64")]) })).toBe(
      "Der öffentliche Schlüssel ist kein minisign-Ed25519-Schlüssel.",
    );
    const bytes = Buffer.from(body[1], "base64");
    bytes[1] = "D".charCodeAt(0);
    expect(rejected({ publicKey: encode([body[0], bytes.toString("base64")]) })).toBe("Der öffentliche Schlüssel ist kein minisign-Ed25519-Schlüssel.");
    expect(rejected({ publicKey: "A".repeat(2048) })).toBe("Der öffentliche Schlüssel ist zu lang.");
  });
});

describe("verifyMinisign with input of the wrong type", () => {
  const wrong = (input: Record<string, unknown>) => verifyMinisign({ ...real, ...input } as Parameters<typeof verifyMinisign>[0]);

  it.each([
    ["publicKey", undefined, "Der öffentliche Schlüssel fehlt."],
    ["publicKey", null, "Der öffentliche Schlüssel fehlt."],
    ["publicKey", 42, "Der öffentliche Schlüssel fehlt."],
    ["signature", undefined, "Die Signatur fehlt."],
    ["signature", null, "Die Signatur fehlt."],
    ["signature", {}, "Die Signatur fehlt."],
    ["message", undefined, "Die Datei zur Signatur fehlt."],
    ["message", "{}", "Die Datei zur Signatur fehlt."],
    ["message", null, "Die Datei zur Signatur fehlt."],
    ["expectFile", 1, "Der erwartete Dateiname ist kein Text."],
    ["expectVersion", null, "Die erwartete Version ist kein Text."],
  ])("answers %s = %j with a reason instead of throwing", (name, value, reason) => {
    expect(wrong({ [name]: value })).toEqual({ ok: false, reason });
  });

  it("answers an unexpected exception with a reason", () => {
    const hostile = { toString: () => "x" };
    Object.defineProperty(hostile, "trim", { get: () => { throw new Error("boom"); } });

    expect(wrong({ publicKey: hostile }).ok).toBe(false);
    expect(wrong({ publicKey: undefined, message: undefined })).toMatchObject({ ok: false });
  });
});

describe("verifyMinisign with signatures made here", () => {
  const body = Buffer.from("{}");

  it("accepts what the signer of the test signs, so the cases below fail for their reason", () => {
    const signer = testSigner();
    const result = verifyMinisign({ publicKey: signer.publicKey, signature: signer.sign(body, "timestamp:5\tfile:server.json\tversion:1.0.0"), message: body });
    expect(result).toEqual({ ok: true, trusted: { timestamp: 5, file: "server.json", version: "1.0.0" } });
  });

  it("does not know a file or version a trusted comment does not name", () => {
    const signer = testSigner();
    const signature = signer.sign(body, "timestamp:5");
    expect(verifyMinisign({ publicKey: signer.publicKey, signature, message: body })).toEqual({ ok: true, trusted: { timestamp: 5 } });
    expect(verifyMinisign({ publicKey: signer.publicKey, signature, message: body, expectVersion: "1.0.0" })).toEqual({
      ok: false,
      reason: "Die Signatur bindet die Version (ohne Version), nicht 1.0.0.",
    });
  });

  it("rejects a validly signed legacy Ed signature", () => {
    const signer = testSigner();
    const reason = verifyMinisign({ publicKey: signer.publicKey, signature: signer.sign(body, "timestamp:5", "Ed"), message: body });
    expect(reason).toEqual({ ok: false, reason: "Die Signatur nutzt das alte Verfahren Ed (ohne Hash); angenommen wird nur ED." });
  });

  it("rejects a trusted comment that names a field twice, so the version cannot be read two ways", () => {
    const signer = testSigner();
    const signature = signer.sign(body, "file:server.json\tversion:1.0.0\tversion:2.0.0");
    expect(verifyMinisign({ publicKey: signer.publicKey, signature, message: body })).toEqual({
      ok: false,
      reason: "Der Trusted Comment der Signatur nennt version mehrfach.",
    });
  });

  it("rejects a trusted comment that is not a list of fields and a time that is not a number", () => {
    const signer = testSigner();
    for (const [comment, reason] of [
      ["just words", "Der Trusted Comment der Signatur hat nicht die Form Name:Wert."],
      ["timestamp:soon", "Der Zeitstempel der Signatur ist keine Zahl."],
    ]) {
      expect(verifyMinisign({ publicKey: signer.publicKey, signature: signer.sign(body, comment), message: body })).toEqual({ ok: false, reason });
    }
  });
});

describe("parsePublicKey", () => {
  it("reads the public key of the updater in tauri.conf.json", () => {
    const config = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "src-tauri", "tauri.conf.json"), "utf8"));

    const { keyId, key } = parsePublicKey(config.plugins.updater.pubkey);

    expect(keyId).toHaveLength(8);
    expect(key.asymmetricKeyType).toBe("ed25519");
  });
});
