import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreTransport } from "$lib/core/transport";

const mocks = vi.hoisted(() => ({
  call: vi.fn(async (_command: string, _args: { path: string }) => ({ supported: true, text: "Gesamtbetrag 119,00 EUR" })),
  known: vi.fn(async (): Promise<unknown> => ({ state: "connected", info: {} })),
  requestFailed: vi.fn(),
}));
vi.mock("./commands", () => ({ device: { call: mocks.call } }));
vi.mock("./connection-watch.svelte", () => ({ connectionWatch: { known: mocks.known, requestFailed: mocks.requestFailed } }));

import { recognizeDocumentText } from "./text-recognition";

const connect = () => useCoreTransport(async () => []);

afterEach(() => {
  useCoreTransport(null);
  mocks.call.mockClear();
  mocks.known.mockClear();
  mocks.requestFailed.mockClear();
});

describe("recognizeDocumentText", () => {
  it("reads the file at the path while the app keeps its data itself", async () => {
    expect(await recognizeDocumentText("C:/Zettel/Eingang/scan.png")).toEqual({ supported: true, text: "Gesamtbetrag 119,00 EUR" });

    expect(mocks.call.mock.calls).toEqual([["recognize_document_text", { path: "C:/Zettel/Eingang/scan.png" }]]);
  });

  it("names a file of a connected app by its path on the server, which Rust reads here, never as a path of this computer", async () => {
    connect();

    await recognizeDocumentText("/srv/zettel/documents/Eingang/scan.png");

    expect(mocks.call.mock.calls).toEqual([["recognize_server_file", { path: "/srv/zettel/documents/Eingang/scan.png" }]]);
  });

  it("asks the server for nothing while the link is not usable", async () => {
    connect();
    mocks.known.mockResolvedValueOnce({ state: "unreachable", message: "Der Zettel Server ist nicht erreichbar." });

    await expect(recognizeDocumentText("/srv/zettel/documents/Eingang/scan.png")).rejects.toThrow("Der Zettel Server ist nicht erreichbar.");

    expect(mocks.call).not.toHaveBeenCalled();
  });

  it("has the watch ask why when the server did not answer", async () => {
    connect();
    mocks.call.mockRejectedValueOnce(new Error("Der Zettel Server hat nicht geantwortet."));

    await expect(recognizeDocumentText("/srv/zettel/documents/Eingang/scan.png")).rejects.toThrow("nicht geantwortet");

    expect(mocks.requestFailed).toHaveBeenCalledOnce();
  });
});
