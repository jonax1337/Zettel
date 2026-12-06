import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreTransport } from "$lib/core/transport";

const call = vi.hoisted(() => vi.fn());
vi.mock("./commands", () => ({ device: { call } }));

import { pathForCore, pathsForCore, pickedFileOf, UPLOAD_PURPOSES } from "./upload";

const connect = () => useCoreTransport(async () => []);

afterEach(() => {
  useCoreTransport(null);
  call.mockReset();
});

describe("pathForCore", () => {
  it("leaves the path alone and sends nothing while the app keeps its data itself", async () => {
    expect(await pathForCore("C:\\Users\\jonas\\beleg.pdf", "document")).toBe("C:\\Users\\jonas\\beleg.pdf");
    expect(await pathsForCore(["/a.pdf", "/b.pdf"], "document")).toEqual(["/a.pdf", "/b.pdf"]);
    expect(call).not.toHaveBeenCalled();
  });

  it("gives a connected app the path of the copy on the server, whatever the file is for", async () => {
    connect();
    call.mockImplementation(async (_command, { path, purpose }) => ({ path: `/srv/cache/uploads/${purpose}/${path.split("/").pop()}`, name: "x" }));

    for (const purpose of UPLOAD_PURPOSES) {
      expect(await pathForCore("/home/jonas/beleg.pdf", purpose)).toBe(`/srv/cache/uploads/${purpose}/beleg.pdf`);
    }
    expect(call).toHaveBeenCalledWith("upload_to_server", { path: "/home/jonas/beleg.pdf", purpose: "logo" });
  });

  it("uploads several files one after the other, in the order they were picked", async () => {
    connect();
    const running: string[] = [];
    let concurrent = 0;
    let most = 0;
    call.mockImplementation(async (_command, { path }) => {
      most = Math.max(most, ++concurrent);
      running.push(path);
      await Promise.resolve();
      concurrent--;
      return { path: `/srv/${path}`, name: path };
    });

    const paths = await pathsForCore(["a.pdf", "b.pdf", "c.pdf"], "document");

    expect(paths).toEqual(["/srv/a.pdf", "/srv/b.pdf", "/srv/c.pdf"]);
    expect(running).toEqual(["a.pdf", "b.pdf", "c.pdf"]);
    expect(most).toBe(1);
  });

  it("stops at the first file the server does not take, with its message", async () => {
    connect();
    call.mockImplementation(async (_command, { path }) => {
      if (path === "b.pdf") throw "Diese Datei ist hier nicht zulässig.";
      return { path: `/srv/${path}`, name: path };
    });

    await expect(pathsForCore(["a.pdf", "b.pdf", "c.pdf"], "document")).rejects.toBe("Diese Datei ist hier nicht zulässig.");
    expect(call).toHaveBeenCalledTimes(2);
  });
});

describe("pickedFileOf", () => {
  it("names the file on this computer behind a path the core got, and any other path as it is", async () => {
    connect();
    call.mockResolvedValue({ path: "/srv/cache/uploads/1/scan.png", name: "scan.png" });
    await pathForCore("C:\\Scans\\scan.png", "document");

    expect(pickedFileOf("/srv/cache/uploads/1/scan.png")).toBe("C:\\Scans\\scan.png");
    expect(pickedFileOf("/srv/documents/Eingang/anderer.png")).toBe("/srv/documents/Eingang/anderer.png");
  });
});
