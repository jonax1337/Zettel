import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

/** The lines of a minisign file as the base64 text the `.sig` and `.pub` files of `tauri signer` hold. */
export const encode = (lines: string[]) => Buffer.from(lines.join("\n") + "\n").toString("base64");

/** A key pair and a signer in the format of `tauri signer`, for the cases the real signature cannot reach (it cannot be re-signed). */
export function testSigner() {
  const { publicKey: key, privateKey } = generateKeyPairSync("ed25519");
  const keyId = randomBytes(8);
  const raw = key.export({ format: "der", type: "spki" }).subarray(-32);
  const signer = {
    publicKey: encode(["untrusted comment: minisign public key: test", Buffer.concat([Buffer.from("Ed"), keyId, raw]).toString("base64")]),
    sign: (body: Buffer, trustedComment: string, algorithm = "ED") => signWith(privateKey, keyId, body, trustedComment, algorithm),
    /** The signature `tauri signer sign --app-version` makes for a release file: the trusted comment names file and version. */
    signFeed: (body: Buffer, { file, version }: { file: string; version: string }) => signer.sign(body, `timestamp:1\tfile:${file}\tversion:${version}`),
  };
  return signer;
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