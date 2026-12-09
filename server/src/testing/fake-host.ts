import { resolve } from "node:path";
import type { HostLauncher } from "../zettel-host";

const script = resolve(import.meta.dirname, "fake-zettel-host.mjs");

/** `zettel-host` as `fake-zettel-host.mjs` in the given mode (see there). */
export function fakeZettelHost(mode: "ok" | "stale" | "fail" | "slow-restore" | "slow-migrate" | "fail-restore" = "ok"): HostLauncher {
  return { command: process.execPath, args: [script, "--mode", mode] };
}
