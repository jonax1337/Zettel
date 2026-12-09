import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

/**
 * A throw-away minisign key for tests: signs the way `tauri signer sign` does (algorithm ED, the hash of the file, a trusted
 * comment with file and version, the global signature), so that the tests of the update feed run with real signatures and no
 * secret key in the repository. Never a key anybody trusts.
 */
export type TestSigner = { publicKey: string; sign(message: Buffer, trusted: { file: string; version: string }): string };

const text = (lines: string[]) => Buffer.from(lines.join("\n") + "\n").toString("base64");

export function testSigner(): TestSigner {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const keyId = randomBytes(8);
  const key = privateKey;
  return {
    publicKey: text(["untrusted comment: minisign public key (test only)", Buffer.concat([Buffer.from("Ed"), keyId, raw]).toString("base64")]),
    sign(message, { file, version }) {
      const fileSignature = sign(null, createHash("blake2b512").update(message).digest(), key);
      const trustedComment = `timestamp:1\tfile:${file}\tversion:${version}`;
      const global = sign(null, Buffer.concat([fileSignature, Buffer.from(trustedComment, "latin1")]), key);
      return text([
        "untrusted comment: signature from tauri secret key",
        Buffer.concat([Buffer.from("ED"), keyId, fileSignature]).toString("base64"),
        `trusted comment: ${trustedComment}`,
        global.toString("base64"),
      ]);
    },
  };
}
