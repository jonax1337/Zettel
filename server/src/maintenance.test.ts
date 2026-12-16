import { afterEach, describe, expect, it, vi } from "vitest";
import { Maintenance } from "./maintenance";

/** A request of a device that ends when the test says so. */
function openRequest() {
  let finish!: () => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<string>((resolve, reject) => {
    finish = () => resolve("antwort");
    fail = reject;
  });
  return { promise, finish, fail };
}

afterEach(() => vi.useRealTimers());

describe("Maintenance", () => {
  it("is off until it is entered and on until it is left", () => {
    const maintenance = new Maintenance();
    expect(maintenance.active).toBe(false);

    maintenance.enter();
    expect(maintenance.active).toBe(true);

    maintenance.leave();
    expect(maintenance.active).toBe(false);
  });

  it("keeps devices out for the confirmation of a new version without calling the server unready", () => {
    const maintenance = new Maintenance();

    maintenance.holdUntilConfirmed();
    expect(maintenance).toMatchObject({ active: true, preparing: false, awaitsConfirmation: true });

    maintenance.confirm();
    expect(maintenance).toMatchObject({ active: false, preparing: false, awaitsConfirmation: false });
  });

  it("stays on while either reason is left, and leave() does not lift the wait for the confirmation", () => {
    const maintenance = new Maintenance();
    maintenance.enter();
    maintenance.holdUntilConfirmed();

    maintenance.leave();
    expect(maintenance).toMatchObject({ active: true, preparing: false });
    maintenance.confirm();
    expect(maintenance.active).toBe(false);
  });

  describe("track", () => {
    it("returns what the request returns, for a value and for a promise", async () => {
      const maintenance = new Maintenance();

      expect(await maintenance.track(() => 7)).toBe(7);
      expect(await maintenance.track(async () => "später")).toBe("später");
    });

    it("counts a request while it runs and not after", async () => {
      const maintenance = new Maintenance();
      const request = openRequest();

      const tracked = maintenance.track(() => request.promise);
      expect(await maintenance.drained(0)).toBe(false);

      request.finish();
      await tracked;
      expect(await maintenance.drained(0)).toBe(true);
    });

    it("stops counting a request that failed, and passes its error on", async () => {
      const maintenance = new Maintenance();
      const request = openRequest();

      const tracked = maintenance.track(() => request.promise);
      request.fail(new Error("kaputt"));

      await expect(tracked).rejects.toThrow("kaputt");
      expect(await maintenance.drained(0)).toBe(true);
    });

    it("stops counting a request that throws at once", async () => {
      const maintenance = new Maintenance();

      await expect(maintenance.track(() => { throw new Error("sofort"); })).rejects.toThrow("sofort");

      expect(await maintenance.drained(0)).toBe(true);
    });
  });

  describe("drained", () => {
    it("is true at once when no request runs", async () => {
      expect(await new Maintenance().drained(60_000)).toBe(true);
    });

    it("waits for the last request, not for the first", async () => {
      const maintenance = new Maintenance();
      const first = openRequest();
      const second = openRequest();
      void maintenance.track(() => first.promise);
      void maintenance.track(() => second.promise);
      let drained: boolean | undefined;
      void maintenance.drained(60_000).then((value) => (drained = value));

      first.finish();
      await first.promise;
      await Promise.resolve();
      expect(drained).toBeUndefined();

      second.finish();
      await vi.waitFor(() => expect(drained).toBe(true));
    });

    it("is false when requests still run once the time is up, and not a moment before", async () => {
      vi.useFakeTimers();
      const maintenance = new Maintenance();
      void maintenance.track(() => new Promise<never>(() => {}));
      let drained: boolean | undefined;
      void maintenance.drained(30_000).then((value) => (drained = value));

      await vi.advanceTimersByTimeAsync(29_999);
      expect(drained).toBeUndefined();

      await vi.advanceTimersByTimeAsync(1);
      expect(drained).toBe(false);
    });

    it("answers every one that waits", async () => {
      const maintenance = new Maintenance();
      const request = openRequest();
      void maintenance.track(() => request.promise);
      const waiting = [maintenance.drained(60_000), maintenance.drained(60_000)];

      request.finish();

      expect(await Promise.all(waiting)).toEqual([true, true]);
    });

    it("lets a request that ends after the time was up end quietly, and is true for the next wait", async () => {
      vi.useFakeTimers();
      const maintenance = new Maintenance();
      const request = openRequest();
      const tracked = maintenance.track(() => request.promise);
      const late = maintenance.drained(1_000);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await late).toBe(false);

      request.finish();
      await tracked;

      expect(await maintenance.drained(1_000)).toBe(true);
    });
  });
});
