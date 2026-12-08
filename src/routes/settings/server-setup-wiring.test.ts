import { describe, expect, it } from "vitest";

/**
 * What the components of the assistant must not do, pinned on their source: the unit tests run without a DOM, so a
 * component is not mounted here. The decisions themselves are tested in `server-setup-state.test.ts` and
 * `server-setup-run.test.ts`.
 */
const sources = import.meta.glob(["./ServerSetup.svelte", "./server-setup/*.svelte"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("the assistant's components", () => {
  it("find the sandbox through readSetupFacts, not through isSandboxActive, which takes a failed read for \"no sandbox\"", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    for (const [path, source] of Object.entries(sources)) {
      expect(source, path).not.toContain("isSandboxActive");
    }
    expect(sources["./ServerSetup.svelte"]).toContain("readSetupFacts");
  });

  it("show a pairing as made only once the server confirmed it, not by its address", () => {
    const pairing = sources["./server-setup/PairingStep.svelte"];

    expect(pairing).toContain("pairThisAppWithLocalServer");
    expect(pairing).toContain("confirmed");
    // Both the check mark and the way on wait for the confirmation.
    expect(pairing.match(/status\.kind === "this" && confirmed/g)).toHaveLength(2);
  });
});
