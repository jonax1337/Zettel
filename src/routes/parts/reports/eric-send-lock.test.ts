import { describe, expect, it } from "vitest";
import type { PendingEricFiling } from "$lib/elster/eric";
import { closable, sendDialogStep, type SendDialogState } from "./eric-send-lock";

const READY: SendDialogState = { busy: null, unrecorded: null, earlier: null, consented: true };
const KEPT: PendingEricFiling = {
  id: "0123456789abcdef0123456789abcdef",
  dataSet: "tenant:default",
  record: { table: "zm", filing: { period: { year: 2025, firstMonth: 7, lastMonth: 9 }, lines: [], isCorrection: false } },
  transferTicket: "et9z8y7x",
  acceptedAt: 1_796_000_000,
  protocolPath: null,
};

describe("the ERiC send dialog", () => {
  it("offers sending once consent is given and no accepted send waits to be recorded", () => {
    expect(sendDialogStep(READY)).toBe("send");
    expect(sendDialogStep({ ...READY, consented: false })).toBe("consent");
  });

  it("offers no send while an earlier accepted send of the data set is not recorded, only recording it", () => {
    expect(sendDialogStep({ ...READY, earlier: "ELSTER hat eine Abgabe angenommen, die Zettel noch nicht vermerkt hat." })).toBe(
      "earlier",
    );
  });

  it("offers no send while its own accepted send is not recorded", () => {
    expect(sendDialogStep({ ...READY, unrecorded: KEPT })).toBe("record");
    expect(sendDialogStep({ ...READY, unrecorded: { ...KEPT, id: null }, earlier: "x" })).toBe("record");
  });

  it("closes freely while nothing runs and every accepted send is kept on this computer", () => {
    expect(closable(READY)).toBe(true);
    expect(closable({ ...READY, unrecorded: KEPT })).toBe(true);
  });

  it("cannot be dismissed while it runs or holds the only trace of an accepted send", () => {
    expect(closable({ ...READY, busy: "send" })).toBe(false);
    expect(closable({ ...READY, busy: "record", unrecorded: KEPT })).toBe(false);
    expect(closable({ ...READY, unrecorded: { ...KEPT, id: null } })).toBe(false);
  });
});
