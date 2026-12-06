import { afterEach, describe, expect, it, vi } from "vitest";

const countOverdueInvoices = vi.hoisted(() => vi.fn());
vi.mock("$lib/db/reminders", () => ({ countOverdueInvoices }));

import { deliverServerChanges } from "$lib/device/server-changes";
import { followOverdueChanges, overdueInvoices } from "./overdue-count.svelte";

describe("the overdue count", () => {
  afterEach(() => countOverdueInvoices.mockReset());

  it("follows a change of invoices on the server, and no other", async () => {
    countOverdueInvoices.mockResolvedValue(3);
    const stop = followOverdueChanges();

    deliverServerChanges(["time", "customers"]);
    expect(countOverdueInvoices).not.toHaveBeenCalled();

    deliverServerChanges(["invoices"]);
    await vi.waitFor(() => expect(overdueInvoices.count).toBe(3));
    expect(countOverdueInvoices).toHaveBeenCalledTimes(1);

    stop();
    deliverServerChanges(["invoices"]);
    expect(countOverdueInvoices).toHaveBeenCalledTimes(1);
  });
});
