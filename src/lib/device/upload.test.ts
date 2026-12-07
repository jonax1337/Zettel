import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreTransport } from "$lib/core/transport";

const call = vi.hoisted(() => vi.fn());
vi.mock("./commands", () => ({ device: { call } }));

import { keptLogo, pathForCore, removeReplacedLogo, pathsForCore, pickFile, pickFiles, UPLOAD_PURPOSES, useUploadGate, type PickedFile } from "./upload";

const connect = () => useCoreTransport(async () => []);
const picked = (path: string, handle: string | null = null): PickedFile => ({ path, handle });

afterEach(() => {
  useCoreTransport(null);
  useUploadGate(null);
  call.mockReset();
});

describe("picking files", () => {
  it.each([
    ["while the app keeps its data itself", () => undefined],
    ["when connected", connect],
  ])("lets Rust open the dialog %s, and keeps the handles it gives", async (_when, setUp) => {
    setUp();
    call.mockResolvedValue([{ handle: "h1", path: "C:\\Scans\\a.pdf", name: "a.pdf" }]);

    const files = await pickFiles({ title: "Beleg wählen", filters: [{ name: "PDF", extensions: ["pdf"] }] });

    expect(files).toEqual([picked("C:\\Scans\\a.pdf", "h1")]);
    expect(call).toHaveBeenCalledWith("pick_files", { title: "Beleg wählen", filters: [{ name: "PDF", extensions: ["pdf"] }], multiple: false });
  });

  it("asks for several files and takes a closed dialog as none", async () => {
    call.mockResolvedValueOnce([
      { handle: "h1", path: "/a.pdf", name: "a.pdf" },
      { handle: "h2", path: "/b.pdf", name: "b.pdf" },
    ]);
    call.mockResolvedValueOnce([]);

    expect(await pickFiles({ multiple: true })).toEqual([picked("/a.pdf", "h1"), picked("/b.pdf", "h2")]);
    expect(await pickFile()).toBeNull();
    expect(call).toHaveBeenNthCalledWith(1, "pick_files", { title: null, filters: [], multiple: true });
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

describe("the logo", () => {
  it("is copied to Logo/ by the picked file alone: picking it names no other logo, so none goes", async () => {
    call.mockResolvedValue("C:\\Docs\\Zettel\\Logo\\Logo-00000000000000aa.png");

    expect(await keptLogo(picked("C:\\Bilder\\logo.png", "h1"))).toBe("C:\\Docs\\Zettel\\Logo\\Logo-00000000000000aa.png");
    expect(call.mock.calls).toEqual([["import_logo", { srcPath: "C:\\Bilder\\logo.png" }]]);
  });

  it("goes to the server when connected", async () => {
    connect();
    call.mockResolvedValue({ path: "/srv/documents/Logo/Logo-00000000000000aa.png", name: "logo.png" });

    expect(await keptLogo(picked("C:\\Bilder\\logo.png", "h1"))).toBe("/srv/documents/Logo/Logo-00000000000000aa.png");
    expect(call).toHaveBeenCalledWith("upload_to_server", { handle: "h1", purpose: "logo" });
  });

  it("goes, once a save replaced it, by the path the settings named before; Rust decides whether Zettel made it", async () => {
    await removeReplacedLogo("\\\\srv\\home\\Documents\\Zettel\\Logo\\Logo-00000000000000aa.png", null);

    expect(call.mock.calls).toEqual([
      ["remove_replaced_logo", { replaced: "\\\\srv\\home\\Documents\\Zettel\\Logo\\Logo-00000000000000aa.png" }],
    ]);
  });

  it("stays when the save kept it, when there was none, and on the server", async () => {
    await removeReplacedLogo("C:\\Logo\\Logo-00000000000000aa.png", "C:\\Logo\\Logo-00000000000000aa.png");
    await removeReplacedLogo(null, "C:\\Logo\\Logo-00000000000000aa.png");
    connect();
    await removeReplacedLogo("/srv/documents/Logo/Logo-00000000000000aa.png", null);

    expect(call).not.toHaveBeenCalled();
  });
});
