import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreTransport } from "$lib/core/transport";

const call = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => vi.fn());
vi.mock("./commands", () => ({ device: { call } }));
vi.mock("./dialog", () => ({ open }));

import { MAX_PICKED_HERE, pathForCore, pathsForCore, pickedFileOf, pickFile, pickFiles, UPLOAD_PURPOSES, useUploadGate, type PickedFile } from "./upload";

const connect = () => useCoreTransport(async () => []);
const picked = (path: string, handle: string | null = null): PickedFile => ({ path, handle });

afterEach(() => {
  useCoreTransport(null);
  useUploadGate(null);
  call.mockReset();
  open.mockReset();
});

describe("picking files", () => {
  it("opens the dialog of the webview and keeps the paths while the app keeps its data itself", async () => {
    open.mockResolvedValue(["/a.pdf", "/b.pdf"]);

    const files = await pickFiles({ multiple: true, filters: [{ name: "Belege", extensions: ["pdf"] }] });

    expect(files).toEqual([picked("/a.pdf"), picked("/b.pdf")]);
    expect(open).toHaveBeenCalledWith({ title: undefined, multiple: true, directory: false, filters: [{ name: "Belege", extensions: ["pdf"] }] });
    expect(call).not.toHaveBeenCalled();
  });

  it("takes a single path and a closed dialog as they come", async () => {
    open.mockResolvedValueOnce("/a.pdf").mockResolvedValueOnce(null);

    expect(await pickFile()).toEqual(picked("/a.pdf"));
    expect(await pickFile()).toBeNull();
  });

  it("lets Rust open the dialog when connected, and keeps the handles it gives", async () => {
    connect();
    call.mockResolvedValue([{ handle: "h1", path: "C:\\Scans\\a.pdf", name: "a.pdf" }]);

    const files = await pickFiles({ title: "Beleg wählen", filters: [{ name: "PDF", extensions: ["pdf"] }] });

    expect(files).toEqual([picked("C:\\Scans\\a.pdf", "h1")]);
    expect(call).toHaveBeenCalledWith("pick_files", { title: "Beleg wählen", filters: [{ name: "PDF", extensions: ["pdf"] }], multiple: false });
    expect(open).not.toHaveBeenCalled();
  });
});

describe("pathForCore", () => {
  it("leaves the path alone and sends nothing while the app keeps its data itself", async () => {
    expect(await pathForCore(picked("C:\\Users\\jonas\\beleg.pdf"), "document")).toBe("C:\\Users\\jonas\\beleg.pdf");
    expect(await pathsForCore([picked("/a.pdf"), picked("/b.pdf")], "document")).toEqual(["/a.pdf", "/b.pdf"]);
    expect(call).not.toHaveBeenCalled();
  });

  it("gives a connected app the path of the copy on the server, whatever the file is for, and sends the handle, never a path", async () => {
    connect();
    call.mockImplementation(async (_command, { handle, purpose }) => ({ path: `/srv/cache/uploads/${purpose}/${handle}.pdf`, name: "x" }));

    for (const purpose of UPLOAD_PURPOSES) {
      expect(await pathForCore(picked("/home/jonas/beleg.pdf", "h7"), purpose)).toBe(`/srv/cache/uploads/${purpose}/h7.pdf`);
    }
    expect(call).toHaveBeenLastCalledWith("upload_to_server", { handle: "h7", purpose: "logo" });
  });

  it("refuses a file that has no handle without asking Rust, because only a picked file may be sent", async () => {
    connect();

    await expect(pathForCore(picked("/etc/passwd"), "document")).rejects.toThrow("bitte noch einmal wählen");
    expect(call).not.toHaveBeenCalled();
  });

  it("sends nothing while the gate says the link is not usable, and the handle stays untouched", async () => {
    connect();
    useUploadGate(async () => {
      throw new Error("Es wurde nichts an den Zettel Server gesendet. Nicht erreichbar.");
    });

    await expect(pathForCore(picked("/a.pdf", "h1"), "document")).rejects.toThrow("nichts an den Zettel Server gesendet");
    await expect(pathsForCore([picked("/a.pdf", "h1")], "document")).rejects.toThrow("nichts an den Zettel Server gesendet");

    expect(call).not.toHaveBeenCalled();
  });

  it("uploads several files one after the other, in the order they were picked", async () => {
    connect();
    const running: string[] = [];
    let concurrent = 0;
    let most = 0;
    call.mockImplementation(async (_command, { handle }) => {
      most = Math.max(most, ++concurrent);
      running.push(handle);
      await Promise.resolve();
      concurrent--;
      return { path: `/srv/${handle}`, name: handle };
    });

    const paths = await pathsForCore([picked("a", "ha"), picked("b", "hb"), picked("c", "hc")], "document");

    expect(paths).toEqual(["/srv/ha", "/srv/hb", "/srv/hc"]);
    expect(running).toEqual(["ha", "hb", "hc"]);
    expect(most).toBe(1);
  });

  it("stops at the first file the server does not take, with its message", async () => {
    connect();
    call.mockImplementation(async (_command, { handle }) => {
      if (handle === "hb") throw "Diese Datei ist hier nicht zulässig.";
      return { path: `/srv/${handle}`, name: handle };
    });

    await expect(pathsForCore([picked("a", "ha"), picked("b", "hb"), picked("c", "hc")], "document")).rejects.toBe("Diese Datei ist hier nicht zulässig.");
    expect(call).toHaveBeenCalledTimes(2);
  });
});

describe("pickedFileOf", () => {
  it("keeps the newest files only, so that a long session does not collect every path it ever saw", async () => {
    connect();
    call.mockImplementation(async (_command, { handle }) => ({ path: `/srv/${handle}`, name: handle }));

    for (let n = 0; n <= MAX_PICKED_HERE; n++) await pathForCore(picked(`/lokal/${n}.pdf`, String(n)), "document");

    expect(pickedFileOf("/srv/0")).toBe("/srv/0");
    expect(pickedFileOf("/srv/1")).toBe("/lokal/1.pdf");
    expect(pickedFileOf(`/srv/${MAX_PICKED_HERE}`)).toBe(`/lokal/${MAX_PICKED_HERE}.pdf`);
  });

  it("names the file on this computer behind a path the core got, and any other path as it is", async () => {
    connect();
    call.mockResolvedValue({ path: "/srv/cache/uploads/1/scan.png", name: "scan.png" });
    await pathForCore(picked("C:\\Scans\\scan.png", "h1"), "document");

    expect(pickedFileOf("/srv/cache/uploads/1/scan.png")).toBe("C:\\Scans\\scan.png");
    expect(pickedFileOf("/srv/documents/Eingang/anderer.png")).toBe("/srv/documents/Eingang/anderer.png");
  });
});
