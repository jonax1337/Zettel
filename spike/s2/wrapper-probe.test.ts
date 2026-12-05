// Spike S2: proves the wrapper is in place during the transport run.
import { expect, it } from "vitest";
import * as te from "../../src/lib/db/time-entries";
it("time-entries is the generated wrapper", () => {
  expect(String(te.listTimeEntries)).toContain("coreCall");
});
