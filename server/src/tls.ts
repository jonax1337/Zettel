import { createHash, X509Certificate } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createCertificate, type HostLauncher } from "./zettel-host";

/** File names `zettel-host tls-cert` writes (`src-tauri/host/src/tls.rs`). */
const CERT_FILE = "cert.pem";
const KEY_FILE = "key.pem";

export type Certificate = { cert: string; key: string; fingerprint: string };

/**
 * SHA-256 over the certificate's DER, as 64 lowercase hex digits: the `f` of the pairing link, which
 * the apps compare instead of checking a chain (plan, "Koppeln").
 */
export function certificateFingerprint(certPem: string): string {
  return createHash("sha256").update(new X509Certificate(certPem).raw).digest("hex");
}

/**
 * The server's certificate from `dir`. Only when neither file exists does zettel-host create one:
 * every paired device trusts exactly this fingerprint, so a lone file is an error, never a reason
 * to start over.
 */
export async function loadCertificate(launcher: HostLauncher, dir: string): Promise<{ certificate: Certificate; created: boolean }> {
  const certPath = join(dir, CERT_FILE);
  const keyPath = join(dir, KEY_FILE);
  const missing = [certPath, keyPath].filter((path) => !existsSync(path));
  if (missing.length === 1) {
    throw new Error(
      `Zertifikat unvollständig: ${missing[0]} fehlt. Gekoppelte Geräte vertrauen nur dem bisherigen Zertifikat; ` +
        "die Datei aus einer Sicherung zurückholen oder beide Dateien löschen und alle Geräte neu koppeln.",
    );
  }
  const created = missing.length === 2;
  if (created) await createCertificate(launcher, dir);
  const cert = readFileSync(certPath, "utf8");
  return { certificate: { cert, key: readFileSync(keyPath, "utf8"), fingerprint: certificateFingerprint(cert) }, created };
}
