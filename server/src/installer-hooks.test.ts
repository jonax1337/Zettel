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

describe("ending the server in the hooks", () => {
  const encoded = /^!define ZETTEL_KILL_SERVER_SCRIPT "([A-Za-z0-9+/=]+)"$/m.exec(hooks)?.[1] ?? "";
  const script = Buffer.from(encoded, "base64").toString("utf16le");
  const documented = hooks
    .split("\n")
    .filter((line) => line.startsWith(";   "))
    .map((line) => line.slice(4))
    .join("\n");

  it("takes no process by its file name alone", () => {
    expect(hooks).not.toMatch(/taskkill [^\n]*zettel-(server|host)/);
  });

  it("ends only processes that run under the server folder of the installation", () => {
    expect(script).toContain("$env:ZETTEL_SERVER_DIR");
    expect(script).toMatch(/\.ExecutablePath\.StartsWith\(\$dir, \[StringComparison\]::OrdinalIgnoreCase\)/);
    expect(script).toMatch(/Win32_Process/);
  });

  it("documents the encoded script in plain text next to it", () => {
    expect(script.length).toBeGreaterThan(0);
    expect(documented).toBe(script);
  });

  it("does nothing without a server folder and hands the folder over in an environment variable", () => {
    const macro = /!macro ZETTEL_KILL_SERVER\n([\s\S]*?)!macroend/.exec(hooks)?.[1] ?? "";
    expect(macro.split("\n")[0]).toContain('${FileExists} "$INSTDIR\\server"');
    expect(macro).toContain('SetEnvironmentVariable(t "ZETTEL_SERVER_DIR", t "$INSTDIR\\server")');
    expect(macro).toContain("-NoProfile");
  });
});

describe("the check whether the app runs", () => {
  const firstStatement = (macro: string) =>
    (new RegExp(`^!macro ${macro}\\n((?:\\s*;[^\\n]*\\n|\\s*\\n)*)\\s*(\\S[^\\n]*)`, "m").exec(hooks)?.[2] ?? "").trim();

  it.each(["NSIS_HOOK_PREINSTALL", "NSIS_HOOK_PREUNINSTALL"])("is the first statement of %s, so that a cancel leaves nothing half done", (macro) => {
    expect(firstStatement(macro)).toBe('!insertmacro CheckIfAppIsRunning "$INSTDIR\\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"');
  });
});
