import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanText, DeviceStore, hashToken, LAST_SEEN_INTERVAL_MS } from "./devices";

const T0 = Date.UTC(2026, 11, 5, 12);
let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-devices-"));
  file = join(dir, "devices.json");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("DeviceStore", () => {
  it("stores the hash of a token, never the token, and finds the device by it after a reload", () => {
    const { device, token } = DeviceStore.open(file).add({ name: "Pixel", role: "phone", platform: "android" }, T0);

    expect(token).toMatch(/^[\w-]{43}$/);
    expect(readFileSync(file, "utf8")).not.toContain(token);
    expect(readFileSync(file, "utf8")).toContain(hashToken(token));
    expect(DeviceStore.open(file).byToken(token)).toMatchObject({ id: device.id, name: "Pixel", role: "phone", locked: false });
    expect(DeviceStore.open(file).byToken("x".repeat(43))).toBeUndefined();
  });

  it.skipIf(process.platform === "win32")("keeps the file readable by the server's user only", () => {
    DeviceStore.open(file).add({ name: "Pixel", role: "phone", platform: "android" }, T0);

    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("lists devices without their token hash", () => {
    const store = DeviceStore.open(file);
    store.add({ name: "Laptop", role: "desktop", platform: "windows" }, T0);

    expect(store.list()).toEqual([
      { id: expect.any(String), name: "Laptop", role: "desktop", platform: "windows", created: new Date(T0).toISOString(), lastSeen: null, locked: false },
    ]);
  });

  it("locks and unlocks a device and keeps that across a reload", () => {
    const store = DeviceStore.open(file);
    const { device } = store.add({ name: "Pixel", role: "phone", platform: "android" }, T0);

    expect(store.setLocked(device.id, true)?.locked).toBe(true);
    expect(DeviceStore.open(file).list()[0].locked).toBe(true);
    expect(store.setLocked(device.id, false)?.locked).toBe(false);
    expect(store.setLocked("unknown", true)).toBeUndefined();
  });

  it("writes \"zuletzt gesehen\" at most every ten minutes", () => {
    const store = DeviceStore.open(file);
    const { token } = store.add({ name: "Pixel", role: "phone", platform: "android" }, T0);
    const device = store.byToken(token)!;
    const onDisk = () => DeviceStore.open(file).list()[0].lastSeen;

    store.seen(device, T0 + 1000);
    store.seen(device, T0 + 1000 + LAST_SEEN_INTERVAL_MS - 1);
    expect(onDisk()).toBe(new Date(T0 + 1000).toISOString());

    store.seen(device, T0 + 1000 + LAST_SEEN_INTERVAL_MS);
    expect(onDisk()).toBe(new Date(T0 + 1000 + LAST_SEEN_INTERVAL_MS).toISOString());
  });

  it("renames a device with a cleaned name and keeps that across a reload; an empty or unknown one changes nothing", () => {
    const store = DeviceStore.open(file);
    const { device } = store.add({ name: "Pixel", role: "phone", platform: "android" }, T0);

    expect(store.rename(device.id, "  Büro-Handy \n")?.name).toBe("Büro-Handy");
    expect(DeviceStore.open(file).list()[0].name).toBe("Büro-Handy");
    for (const name of ["", "   ", 7, null, undefined]) expect(store.rename(device.id, name), String(name)).toBeUndefined();
    expect(store.rename("unknown", "Name")).toBeUndefined();
    expect(store.list()[0].name).toBe("Büro-Handy");
  });

  it("removes a device for good: its token is gone, in memory and on disk, and the others stay", () => {
    const store = DeviceStore.open(file);
    const first = store.add({ name: "Pixel", role: "phone", platform: "android" }, T0);
    const second = store.add({ name: "Laptop", role: "desktop", platform: "windows" }, T0);

    expect(store.remove(first.device.id)).toMatchObject({ id: first.device.id, name: "Pixel" });

    expect(store.byToken(first.token)).toBeUndefined();
    expect(DeviceStore.open(file).byToken(first.token)).toBeUndefined();
    expect(DeviceStore.open(file).byToken(second.token)).toMatchObject({ name: "Laptop" });
    expect(store.remove(first.device.id)).toBeUndefined();
  });

  it("keeps the device when the file cannot be written: the answer was an error, so the device is still there", () => {
    const store = DeviceStore.open(file);
    const { device, token } = store.add({ name: "Pixel", role: "phone", platform: "android" }, T0);
    rmSync(file);
    mkdirSync(file);

    expect(() => store.remove(device.id)).toThrow();

    expect(store.byToken(token)).toMatchObject({ name: "Pixel" });
  });

  it("refuses a file of another version", () => {
    DeviceStore.open(file).add({ name: "Pixel", role: "phone", platform: "android" }, T0);
    const content = readFileSync(file, "utf8").replace('"version": 1', '"version": 2');
    writeFileSync(file, content);

    expect(() => DeviceStore.open(file)).toThrow("unbekannte Version 2");
  });
});

describe("cleanText", () => {
  it("drops control and format characters, trims and cuts to the limit", () => {
    expect(cleanText("  Jonas\u0000' Handy\u202e\n ", 64)).toBe("Jonas' Handy");
    expect(cleanText("x".repeat(100), 64)).toHaveLength(64);
    expect(cleanText(" \u200b ", 64)).toBeNull();
    expect(cleanText(42, 64)).toBeNull();
  });
});
