import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listInbox = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("$lib/inbox", () => ({ listInbox }));
vi.mock("$lib/ui/toast.svelte", () => ({ toast: { error: toastError } }));

import { deliverServerChanges } from "$lib/device/server-changes";
import { createInboxReceipts } from "./inbox-receipts.svelte";

const receipt = (name: string) => ({ path: `/Eingang/${name}`, name, size: 1, modifiedUnix: 0 });

describe("the receipts to record", () => {
  beforeEach(() => vi.stubGlobal("window", new EventTarget()));
  afterEach(() => {
    vi.unstubAllGlobals();
    listInbox.mockReset();
    toastError.mockReset();
  });

  it("show a receipt from the phone once the server reports a change of the inbox", async () => {
    listInbox.mockResolvedValue([]);
    const inbox = createInboxReceipts();
    const stop = inbox.follow();
    await vi.waitFor(() => expect(listInbox).toHaveBeenCalledTimes(1));
    listInbox.mockResolvedValue([receipt("Handy 2026-12-06 14-32-05.jpg")]);

    deliverServerChanges(["invoices"]);
    expect(listInbox).toHaveBeenCalledTimes(1);
    deliverServerChanges(["inbox"]);

    await vi.waitFor(() => expect(inbox.files.map((f) => f.name)).toEqual(["Handy 2026-12-06 14-32-05.jpg"]));
    stop();
  });

  it("are read again on return to the window, until the page is gone", async () => {
    listInbox.mockResolvedValue([]);
    const stop = createInboxReceipts().follow();
    window.dispatchEvent(new Event("focus"));
    expect(listInbox).toHaveBeenCalledTimes(2);

    stop();
    window.dispatchEvent(new Event("focus"));
    deliverServerChanges(["inbox"]);

    expect(listInbox).toHaveBeenCalledTimes(2);
  });

  it("show the newest listing when an older one answers last", async () => {
    let answerOld!: (files: unknown[]) => void;
    listInbox.mockReturnValueOnce(new Promise((resolve) => (answerOld = resolve)));
    listInbox.mockResolvedValueOnce([receipt("neu.pdf")]);
    const inbox = createInboxReceipts();

    const old = inbox.reload();
    await inbox.reload();
    answerOld([]);
    await old;

    expect(inbox.files.map((f) => f.name)).toEqual(["neu.pdf"]);
  });

  it("report an unreadable folder once per outage", async () => {
    listInbox.mockRejectedValue(new Error("Ordner fehlt"));
    const inbox = createInboxReceipts();

    await inbox.reload();
    await inbox.reload();
    listInbox.mockResolvedValue([]);
    await inbox.reload();
    listInbox.mockRejectedValue(new Error("Ordner fehlt"));
    await inbox.reload();

    expect(toastError).toHaveBeenCalledTimes(2);
    expect(toastError).toHaveBeenCalledWith("Eingangsordner konnte nicht gelesen werden", "Ordner fehlt");
  });
});
