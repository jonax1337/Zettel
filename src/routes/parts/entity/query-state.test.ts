import { describe, expect, it, vi } from "vitest";
import { createQueryState } from "./query-state.svelte";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createQueryState", () => {
  it("exposes the fetched data and clears loading", async () => {
    const state = createQueryState<string[]>([], async () => ["a"]);
    expect(state.loading).toBe(true);
    await state.reload();
    expect(state.data).toEqual(["a"]);
    expect(state.loading).toBe(false);
    expect(state.error).toBeNull();
  });

  it("reports a failed fetch and keeps the previous data", async () => {
    let fail = false;
    const state = createQueryState<string[]>([], async () => {
      if (fail) throw new Error("kaputt");
      return ["a"];
    });
    await state.reload();
    fail = true;
    await state.reload();
    expect(state.error).toBe("kaputt");
    expect(state.data).toEqual(["a"]);
    expect(state.loading).toBe(false);
  });

  it("ignores the outcome of a request that was superseded by a newer one", async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const pending = [first, second];
    const state = createQueryState<string>("", () => pending.shift()!.promise);

    const firstReload = state.reload();
    const secondReload = state.reload();
    second.resolve("neu");
    await secondReload;
    first.resolve("alt");
    await firstReload;

    expect(state.data).toBe("neu");
    expect(state.loading).toBe(false);
  });

  it("refreshes without showing it is loading, and keeps the data until the new data is there", async () => {
    const next = deferred<string[]>();
    let fetchNext = false;
    const state = createQueryState<string[]>([], async () => (fetchNext ? next.promise : ["alt"]));
    await state.reload();
    fetchNext = true;

    const refreshing = state.refresh();

    expect(state.loading).toBe(false);
    expect(state.data).toEqual(["alt"]);
    next.resolve(["alt", "neu"]);
    await refreshing;
    expect(state.data).toEqual(["alt", "neu"]);
  });

  it("keeps the data and shows no error when a refresh fails, the next report tries again", async () => {
    let fail = false;
    const state = createQueryState<string[]>([], async () => {
      if (fail) throw new Error("Server nicht erreichbar");
      return ["a"];
    });
    await state.reload();
    fail = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await state.refresh();

    expect(state.data).toEqual(["a"]);
    expect(state.error).toBeNull();
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("shows the error of a failed refresh while there is no data yet", async () => {
    const state = createQueryState<string[]>([], async () => {
      throw new Error("Server nicht erreichbar");
    });

    await state.refresh();

    expect(state.error).toBe("Server nicht erreichbar");
    expect(state.loading).toBe(false);
  });

  it("lets a refresh supersede a reload that is still running", async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const pending = [first, second];
    const state = createQueryState<string>("", () => pending.shift()!.promise);

    const reloading = state.reload();
    const refreshing = state.refresh();
    second.resolve("neu");
    await refreshing;
    first.resolve("alt");
    await reloading;

    expect(state.data).toBe("neu");
    expect(state.loading).toBe(false);
  });

  it("does not let a superseded failure clobber the newer result", async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const pending = [first, second];
    const state = createQueryState<string>("", () => pending.shift()!.promise);

    const firstReload = state.reload();
    const secondReload = state.reload();
    second.resolve("neu");
    await secondReload;
    first.reject(new Error("alt"));
    await firstReload;

    expect(state.data).toBe("neu");
    expect(state.error).toBeNull();
  });
});
