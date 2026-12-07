/**
 * The hooks of the Windows installer (`src-tauri/installer-hooks.nsh`) are NSIS, which only the installer runs;
 * what can be read from the text is checked here, against the server code it depends on. The behavior is
 * run by `windows-setup.yml` (`tools/test-installer-hooks.nsi`).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const here = import.meta.dirname;
const hooks = readFileSync(resolve(here, "../../src-tauri/installer-hooks.nsh"), "utf8");
const adminClient = readFileSync(resolve(here, "admin-client.ts"), "utf8");

const hookLine = (text: string) => hooks.split("\n").find((line) => line.includes(text));

describe("the stop of the server in the pre-install hook", () => {
  const stopTimeout = Number(/const STOP_TIMEOUT_MS = ([\d_]+)/.exec(adminClient)?.[1].replaceAll("_", ""));
  const hookTimeout = Number(/^!define ZETTEL_STOP_TIMEOUT_MS (\d+)$/m.exec(hooks)?.[1]);

  it("waits at least five seconds longer than `zettel-server stop` waits for the server", () => {
    expect(stopTimeout).toBeGreaterThan(0);
    expect(hookTimeout).toBeGreaterThanOrEqual(stopTimeout + 5_000);
  });

  it("gives the stop command that timeout", () => {
    expect(hookLine("stop --setup-file")).toMatch(/\$\{ZETTEL_STOP_TIMEOUT_MS\}$/);
  });
});
