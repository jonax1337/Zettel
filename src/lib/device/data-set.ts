import { invoke } from "@tauri-apps/api/core";

// Must match a migration registration in lib.rs byte-for-byte.
export const PRODUCTION_DB_URL = "sqlite:zettel.db";
export const SANDBOX_DB_URL = "sqlite:zettel-sandbox.db";

let sandboxPromise: Promise<boolean> | null = null;

/** Whether this computer works on the sandbox data set. */
export function isSandboxActive(): Promise<boolean> {
  sandboxPromise ??= invoke<boolean>("is_sandbox").catch(() => false);
  return sandboxPromise;
}

/** The database the desktop app opens: the active tenant's URL honors sandbox precedence; the sandbox flag is the fallback. */
export async function activeDbUrl(): Promise<string> {
  try {
    return await invoke<string>("get_active_db_url");
  } catch (e) {
    console.warn("get_active_db_url fehlgeschlagen, falle auf Sandbox-Flag zurück:", e);
    return (await isSandboxActive()) ? SANDBOX_DB_URL : PRODUCTION_DB_URL;
  }
}
