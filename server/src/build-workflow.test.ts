import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// build.yml does not run on pull requests to a release branch, so what it builds is pinned here: the server is in the NSIS
// installer (which has the hooks that stop it before an update) and not in the MSI (plan 6.6).
const workflow = readFileSync(new URL("../../.github/workflows/build.yml", import.meta.url), "utf8");
const steps = workflow.split(/^ {6}- (?=name:|uses:)/m).slice(1);
const tauriBuilds = steps.filter((step) => /pnpm tauri build/.test(step));
const run = (step: string) => /^ {8}run: (.*)$/m.exec(step)?.[1] ?? "";
const bundles = (step: string) => /--bundles (\S+)/.exec(run(step))?.[1];

describe("the Windows bundles of build.yml", () => {
  const overlay = "tauri.bundle-windows.conf.json";
  const nsis = tauriBuilds.filter((step) => bundles(step) === "nsis");
  const msi = tauriBuilds.filter((step) => bundles(step) === "msi");

  it("builds the MSI in a run of its own and without the overlay with the server", () => {
    expect(msi).toHaveLength(1);
    expect(run(msi[0])).not.toMatch(/tauri-overlay|bundle-windows/);
  });

  it("builds every NSIS installer with the overlay with the server", () => {
    expect(nsis).toHaveLength(2); // a release candidate, and a stable release
    for (const step of nsis) expect(run(step)).toContain("${{ matrix.tauri-overlay }}");
    expect(workflow).toMatch(new RegExp(`tauri-overlay: --config src-tauri/${overlay.replaceAll(".", "\\.")}`));
  });

  it("builds no Windows bundle that has both", () => {
    const windows = tauriBuilds.filter((step) => /matrix\.os == 'windows-latest'/.test(step));
    expect(windows).toHaveLength(3);
    for (const step of windows) expect(["nsis", "msi"]).toContain(bundles(step));
  });

  it("leaves a release candidate with the NSIS installer only", () => {
    const release = nsis.filter((step) => /prerelease == 'true'/.test(step));
    expect(release).toHaveLength(1);
    for (const step of msi) expect(step).toMatch(/prerelease != 'true'/);
  });

  it("keeps the frontend on the Node of the job while the server is built with its own", () => {
    const setups = steps.filter((step) => /uses: actions\/setup-node/.test(step));
    const serverNode = setups.filter((step) => /node-version-file: server\/\.node-version/.test(step));
    expect(serverNode).toHaveLength(1);
    const order = steps.map((step) => step.split("\n")[0]);
    const index = (needle: string) => order.findIndex((line) => line.includes(needle));
    const buildServer = index("Build the server for the installer");
    expect(index("Use the Node of the server")).toBeLessThan(buildServer);
    // setup-node again, with the Node of the job, before the first Tauri build
    const back = steps.findIndex((step, i) => i > buildServer && /node-version: 24/.test(step));
    expect(back).toBeGreaterThan(buildServer);
    expect(back).toBeLessThan(steps.indexOf(tauriBuilds[0]));
  });
});
