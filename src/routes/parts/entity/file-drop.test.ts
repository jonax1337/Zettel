import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCoreTransport } from "$lib/core/transport";

const listen = vi.hoisted(() => ({ handler: null as null | ((e: { payload: unknown }) => void), unlisten: vi.fn(), resolve: null as null | ((u: () => void) => void) }));
const dropped = vi.hoisted(() => ({ handler: null as null | ((files: { path: string; handle: string | null }[]) => void), unlisten: vi.fn() }));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (handler: (e: { payload: unknown }) => void) => {
      listen.handler = handler;
      return new Promise<() => void>((resolve) => (listen.resolve = resolve));
    },
  }),
}));
vi.mock("$lib/device/dropped-files", () => ({
  listenForDroppedFiles: (handler: (files: { path: string; handle: string | null }[]) => void) => {
    dropped.handler = handler;
    return Promise.resolve(dropped.unlisten);
  },
}));
vi.mock("$lib/ui", () => ({ toast: { warning: vi.fn() } }));

import { listenForFileDrop } from "./file-drop";

beforeEach(() => {
  listen.handler = null;
  listen.unlisten.mockClear();
  dropped.handler = null;
  dropped.unlisten.mockClear();
});

afterEach(() => useCoreTransport(null));

describe("listenForFileDrop", () => {
  it("maps the webview events to hover and drop callbacks, keeping the paths while the app keeps its data itself", () => {
    const onHover = vi.fn();
    const onDrop = vi.fn();
    listenForFileDrop({ onHover, onDrop });
    listen.handler?.({ payload: { type: "over" } });
    listen.handler?.({ payload: { type: "drop", paths: ["a.pdf"] } });
    dropped.handler?.([{ path: "a.pdf", handle: "h1" }]);
    expect(onHover.mock.calls).toEqual([[true], [false]]);
    expect(onDrop.mock.calls).toEqual([[[{ path: "a.pdf", handle: null }]]]);
  });

  it("takes the files of a connected app from Rust, with their handles, and not from the webview's own report of the drop", () => {
    useCoreTransport(async () => []);
    const onHover = vi.fn();
    const onDrop = vi.fn();
    listenForFileDrop({ onHover, onDrop });
    listen.handler?.({ payload: { type: "drop", paths: ["/etc/passwd"] } });
    expect(onDrop).not.toHaveBeenCalled();
    dropped.handler?.([{ path: "a.pdf", handle: "h1" }]);
    expect(onHover).toHaveBeenCalledWith(false);
    expect(onDrop.mock.calls).toEqual([[[{ path: "a.pdf", handle: "h1" }]]]);
  });

  it("unlistens when disposed before the listener was registered", async () => {
    const stop = listenForFileDrop({ onHover: vi.fn(), onDrop: vi.fn() });
    stop();
    listen.resolve?.(listen.unlisten);
    await Promise.resolve();
    await Promise.resolve();
    expect(listen.unlisten).toHaveBeenCalledOnce();
    expect(dropped.unlisten).toHaveBeenCalledOnce();
  });
});
