import { renderUnicodeCompact } from "uqr";
import { ADMIN_ADDRESS, ADMIN_HEADER, readAdminAccess } from "./admin";
import type { Role } from "./devices";
import type { issueCode } from "./http";

export type IssuedCode = ReturnType<typeof issueCode>;

const ROLE_LABEL: Record<Role, string> = { desktop: "Desktop", phone: "Handy" };

/** Asks the server running on `dataDir` for a pairing code, over its admin listener. */
export async function requestPairingCode(stateDir: string, role: Role): Promise<IssuedCode> {
  const access = readAdminAccess(stateDir);
  let res: Response;
  try {
    res = await fetch(`http://${ADMIN_ADDRESS}:${access.port}/api/codes`, {
      method: "POST",
      headers: { [ADMIN_HEADER]: access.key, "content-type": "application/json" },
      body: JSON.stringify({ role }),
    });
  } catch {
    throw new Error(`Der Server antwortet nicht auf ${ADMIN_ADDRESS}:${access.port}. Läuft er?`);
  }
  const body = (await res.json()) as IssuedCode & { error?: { message: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `Der Server antwortet mit ${res.status}.`);
  return body;
}

/** What `zettel-server pair` prints: the QR code to scan and the same as text to type. */
export function formatPairing(issued: IssuedCode): string {
  const until = new Date(issued.expiresAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  return [
    `Neues Gerät koppeln (Rolle ${ROLE_LABEL[issued.role]}), Code gültig bis ${until} Uhr, nur einmal:`,
    "",
    renderUnicodeCompact(issued.link, { ecc: "M", border: 2 }),
    "",
    `Adresse        ${issued.address}`,
    `Code           ${issued.code}`,
    `Fingerabdruck  ${issued.fingerprint ?? "– (Zertifikat des Proxys)"}`,
  ].join("\n");
}
