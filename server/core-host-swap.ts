import { resolve } from "node:path";
import type { Plugin } from "vite";

const slashes = (path: string) => path.replaceAll("\\", "/");

/**
 * Replaces `src/lib/host.ts` (`host.call` as a Tauri command) with `server/src/core-host.ts`
 * (`host.call` to `zettel-host`) for every importer, so the server bundle holds one host and no
 * Tauri code. Ids are compared with forward slashes: on Windows Vite reports the same file with `\`
 * and `/`, and a plain comparison let the original slip into the bundle a second time (spike S4).
 */
export function coreHostSwap(repoRoot: string): Plugin {
  const original = slashes(resolve(repoRoot, "src/lib/host.ts"));
  const replacement = slashes(resolve(repoRoot, "server/src/core-host.ts"));
  return {
    name: "zettel-core-host",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!importer || !/(^|\/)host(\.ts)?$/.test(source)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved && slashes(resolved.id) === original ? replacement : null;
    },
  };
}
