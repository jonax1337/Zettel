import { describe, expect, it } from "vitest";
import hooksSource from "../../src-tauri/installer-hooks.nsh?raw";
import tauriConfig from "../../src-tauri/tauri.conf.json?raw";

/** The pre-install macro without its comment lines, so that a rule only counts when it is code. */
const preInstall = (hooksSource.match(/!macro NSIS_HOOK_PREINSTALL([\s\S]*?)!macroend/)?.[1] ?? "")
  .split(/\r?\n/)
  .filter((line) => !line.trim().startsWith(";"))
  .join("\n");

describe("the NSIS pre-install hook", () => {
  it("is the hook the Windows installer runs", () => {
    const config = JSON.parse(tauriConfig) as { bundle: { windows: { nsis: { installerHooks: string } } } };
    expect(config.bundle.windows.nsis.installerHooks).toBe("installer-hooks.nsh");
  });

  it.each(["sidecar", "cli", "jre", "kosit-validator"])(
    "wipes the bundled folder %s, because NSIS skips files it takes for unchanged",
    (folder) => {
      expect(preInstall).toContain(`RMDir /r "$INSTDIR\\${folder}"`);
    },
  );

  it("leaves the server folder, the remove-server step and the post-install and uninstall hooks out, because the desktop no longer installs a server", () => {
    expect(hooksSource).not.toMatch(/RMDir[^\n]*\bserver\b/i);
    expect(hooksSource).not.toContain("remove-server");
    expect(hooksSource).not.toContain("NSIS_HOOK_POSTINSTALL");
    expect(hooksSource).not.toContain("NSIS_HOOK_PREUNINSTALL");
  });

  it.each(["zettel-sidecar.exe", "zettel-cli.exe"])("ends a running %s first, because Windows cannot delete it", (exe) => {
    const kill = preInstall.indexOf(`taskkill /F /IM ${exe}`);
    expect(kill).toBeGreaterThanOrEqual(0);
    expect(kill).toBeLessThan(preInstall.indexOf("RMDir"));
  });
});
