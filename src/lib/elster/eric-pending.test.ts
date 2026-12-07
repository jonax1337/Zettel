import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EricFilingRecord, EricReceipt } from "$lib/db/eric-filings";
import type { TenantEntry } from "$lib/device/data-set";
import type { EricClaim, PendingEricFiling, UnreadableEricFiling } from "./eric";

const device = vi.hoisted(() => ({
  pending: [] as PendingEricFiling[],
  unreadable: [] as UnreadableEricFiling[],
  calls: [] as [string, unknown][],
  upload: null as null | ((id: string) => Promise<{ path: string; name: string }>),
  claim: "claimed" as EricClaim,
  forgetFails: false,
}));
const core = vi.hoisted(() => ({
  connected: false,
  gate: null as null | Error,
  recorded: [] as [EricFilingRecord, EricReceipt][],
  fail: null as null | ((receipt: EricReceipt) => Error | null),
  alreadyRecorded: new Set<string>(),
  sandbox: false,
  tenants: [] as TenantEntry[],
}));

vi.mock("$lib/device/commands", () => ({
  device: {
    call: async (command: string, args?: { id: string }) => {
      device.calls.push([command, args]);
      if (command === "eric_pending_filings") return { filings: device.pending, unreadable: device.unreadable };
      if (command === "eric_upload_protocol") return device.upload!(args!.id);
      if (command === "eric_claim_filing") return device.claim;
      if (command === "eric_forget_filing" && device.forgetFails) throw new Error("Zugriff verweigert (os error 5)");
      if (command === "eric_release_filing" || command === "eric_forget_filing") return undefined;
      throw new Error(`Kein Geräte-Befehl im Test: ${command}`);
    },
  },
}));
vi.mock("$lib/device/data-set", () => ({
  dataSetKey: async () => (core.connected ? "server:https://zettel.local:8420/" : "sqlite:D:/OneDrive/zettel.db"),
  readSandboxFlag: async () => core.sandbox,
  listTenants: async () => core.tenants,
}));
vi.mock("$lib/core/transport", () => ({ isConnected: () => core.connected }));
vi.mock("$lib/device/upload", () => ({
  linkUsable: async () => {
    if (core.gate) throw core.gate;
  },
}));
vi.mock("$lib/db/eric-filings", () => ({
  recordEricFiling: async (record: EricFilingRecord, receipt: EricReceipt) => {
    const failure = core.fail?.(receipt);
    if (failure) throw failure;
    if (core.alreadyRecorded.has(receipt.transferTicket)) return false;
    core.recorded.push([record, receipt]);
    core.alreadyRecorded.add(receipt.transferTicket);
    return true;
  },
}));

import {
  dataSetName,
  discardPendingEricFiling,
  pendingEricFilings,
  recordPendingEricFiling,
  recordPendingEricFilings,
  requireLinkForSending,
  sendDataSetKey,
} from "./eric-pending";

const RECORD: EricFilingRecord = { table: "zm", filing: { period: { year: 2025, firstMonth: 7, lastMonth: 9 }, lines: [], isCorrection: false } };

function pending(id: string, overrides: Partial<PendingEricFiling> = {}): PendingEricFiling {
  return {
    id,
    dataSet: "tenant:default",
    record: RECORD,
    transferTicket: `ticket-${id}`,
    acceptedAt: 1_796_000_000,
    protocolPath: `C:/Users/x/AppData/eric-pending/${id}/ZM_Protokoll.pdf`,
    ...overrides,
  };
}

const TENANTS: TenantEntry[] = [
  { id: "default", label: "Standard", path: "", current: true },
  { id: "t1796000000000", label: "Laux IT", path: "D:/OneDrive/zettel.db", current: false },
];

const forgotten = () => device.calls.filter(([command]) => command === "eric_forget_filing").map(([, args]) => (args as { id: string }).id);
const released = () => device.calls.filter(([command]) => command === "eric_release_filing").map(([, args]) => (args as { id: string }).id);
const uploaded = () => device.calls.filter(([command]) => command === "eric_upload_protocol").map(([, args]) => (args as { id: string }).id);

beforeEach(() => {
  device.pending = [];
  device.unreadable = [];
  device.calls = [];
  device.upload = null;
  device.claim = "claimed";
  device.forgetFails = false;
  core.connected = false;
  core.gate = null;
  core.recorded = [];
  core.fail = null;
  core.alreadyRecorded = new Set();
  core.sandbox = false;
  core.tenants = [TENANTS[0]];
});

describe("pending ERiC filings", () => {
  it("records only the sends of the open data set", async () => {
    device.pending = [pending("a"), pending("b", { dataSet: "sandbox" })];

    expect((await pendingEricFilings()).mine.map((p) => p.id)).toEqual(["a"]);
    expect(await recordPendingEricFilings()).toEqual({ recorded: 1, failed: [], elsewhere: [device.pending[1]], unreadable: [] });
    expect(forgotten()).toEqual(["a"]);
  });

  it("names a send Rust cannot read and records the others", async () => {
    device.pending = [pending("a")];
    device.unreadable = [{ folder: "C:/Users/x/AppData/eric-pending/b", error: "filing.json: EOF while parsing" }];

    expect(await recordPendingEricFilings()).toEqual({ recorded: 1, failed: [], elsewhere: [], unreadable: device.unreadable });
    expect(forgotten()).toEqual(["a"]);
  });

  it("records a local send with the kept protocol, at the time ELSTER accepted it", async () => {
    await recordPendingEricFiling(pending("a"));

    expect(core.recorded).toEqual([
      [RECORD, { transferTicket: "ticket-a", acceptedAt: 1_796_000_000, protocolSource: "C:/Users/x/AppData/eric-pending/a/ZM_Protokoll.pdf" }],
    ]);
    expect(uploaded()).toEqual([]);
  });

  it("sends the protocol of a connected app to the server by the send's id and records the server's copy", async () => {
    core.connected = true;
    device.upload = async (id) => ({ path: `/srv/cache/uploads/${id}/ZM_Protokoll.pdf`, name: "ZM_Protokoll.pdf" });

    await recordPendingEricFiling(pending("a"));

    expect(uploaded()).toEqual(["a"]);
    expect(core.recorded[0][1].protocolSource).toBe("/srv/cache/uploads/a/ZM_Protokoll.pdf");
    expect(forgotten()).toEqual(["a"]);
  });

  it("keeps a send while the link is not usable: nothing is uploaded, recorded or forgotten", async () => {
    core.connected = true;
    core.gate = new Error("Es wurde nichts an den Zettel Server gesendet. Der Zettel Server ist nicht erreichbar.");
    device.pending = [pending("a", { dataSet: "server:https://zettel.local:8420/" })];

    const { recorded, failed } = await recordPendingEricFilings();

    expect(recorded).toBe(0);
    expect(failed.map(({ pending, error }) => [pending.id, (error as Error).message])).toEqual([["a", core.gate.message]]);
    expect([uploaded(), core.recorded, forgotten()]).toEqual([[], [], []]);
  });

  it("keeps a send whose record failed and goes on with the next", async () => {
    core.fail = (receipt) => (receipt.transferTicket === "ticket-a" ? new Error("Der Zettel Server hat nicht geantwortet.") : null);
    device.pending = [pending("a"), pending("b")];

    const { recorded, failed } = await recordPendingEricFilings();

    expect([recorded, failed.map(({ pending }) => pending.id)]).toEqual([1, ["a"]]);
    expect(forgotten()).toEqual(["b"]);
  });

  it("leaves a send another window records right now alone: nothing is uploaded, recorded, released or forgotten", async () => {
    core.connected = true;
    device.claim = "held";

    await expect(recordPendingEricFiling(pending("a"))).rejects.toThrow("anderes Fenster");

    expect([uploaded(), core.recorded, released(), forgotten()]).toEqual([[], [], [], []]);
  });

  it("does not record a send that was forgotten since it was listed", async () => {
    device.claim = "gone";

    expect(await recordPendingEricFiling(pending("a"))).toBe(false);

    expect([core.recorded, forgotten()]).toEqual([[], []]);
  });

  it("releases the claim of a send whose record failed, so the next round can record it", async () => {
    core.fail = () => new Error("Der Zettel Server hat nicht geantwortet.");

    await expect(recordPendingEricFiling(pending("a"))).rejects.toThrow("nicht geantwortet");

    expect([released(), forgotten()]).toEqual([["a"], []]);
  });

  it("counts a send as recorded when only forgetting it failed, and leaves it to the next round", async () => {
    device.forgetFails = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    device.pending = [pending("a")];

    expect(await recordPendingEricFilings()).toEqual({ recorded: 1, failed: [], elsewhere: [], unreadable: [] });
    expect(released()).toEqual(["a"]);
    warn.mockRestore();
  });

  it("forgets a send whose filing is recorded already, without counting it again", async () => {
    core.alreadyRecorded.add("ticket-a");
    device.pending = [pending("a")];

    expect(await recordPendingEricFilings()).toEqual({ recorded: 0, failed: [], elsewhere: [], unreadable: [] });
    expect(forgotten()).toEqual(["a"]);
  });

  it("records a send this computer could not keep without protocol and has nothing to forget", async () => {
    core.connected = true;

    await recordPendingEricFiling(pending("a", { id: null, protocolPath: null }));

    expect(core.recorded[0][1].protocolSource).toBeNull();
    expect([uploaded(), forgotten()]).toEqual([[], []]);
  });

  it("runs one round at a time, so two triggers never send a protocol twice", async () => {
    device.pending = [pending("a")];

    const [first, second] = await Promise.all([recordPendingEricFilings(), recordPendingEricFilings()]);

    expect(second).toBe(first);
    expect(device.calls.filter(([command]) => command === "eric_pending_filings")).toHaveLength(1);
    expect(core.recorded).toHaveLength(1);
  });
});

describe("the data set of a send", () => {
  it("names a tenant by its id, so moving its database keeps its sends", async () => {
    expect(await sendDataSetKey()).toBe("tenant:default");

    core.tenants = [{ ...TENANTS[0], current: false }, { ...TENANTS[1], current: true }];
    expect(await sendDataSetKey()).toBe("tenant:t1796000000000");

    core.sandbox = true;
    expect(await sendDataSetKey()).toBe("sandbox");

    core.connected = true;
    expect(await sendDataSetKey()).toBe("server:https://zettel.local:8420/");
  });

  it("is named for the user by the tenant's label, and says when the tenant is gone", () => {
    expect(dataSetName("tenant:t1796000000000", TENANTS)).toBe("Datenbestand „Laux IT“");
    expect(dataSetName("tenant:t1", TENANTS)).toBe("ein Datenbestand, den es auf diesem Rechner nicht mehr gibt");
    expect(dataSetName("sandbox", TENANTS)).toBe("Sandbox");
    expect(dataSetName("server:https://zettel.local:8420/", TENANTS)).toBe("Zettel Server https://zettel.local:8420/");
  });

  it("forgets a discarded send of another data set without recording it", async () => {
    await discardPendingEricFiling({ ...pending("b"), id: "b", dataSet: "tenant:t1" });

    expect([forgotten(), core.recorded]).toEqual([["b"], []]);
  });
});

describe("requireLinkForSending", () => {
  it("lets a local app send whatever the link", async () => {
    core.gate = new Error("nicht erreichbar");

    await expect(requireLinkForSending()).resolves.toBeUndefined();
  });

  it("stops a connected app from sending while the link is not usable", async () => {
    core.connected = true;
    core.gate = new Error("Es wurde nichts an den Zettel Server gesendet. Diese Desktop-App ist am Zettel Server gesperrt.");

    await expect(requireLinkForSending()).rejects.toThrow(core.gate.message);
  });
});
