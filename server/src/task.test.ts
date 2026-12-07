import { describe, expect, it } from "vitest";
import { startTask } from "./task";

describe("startTask", () => {
  it("runs the task by its full name, with the folder", async () => {
    const calls: string[][] = [];

    await startTask("\\Zettel\\Server S-1-5-21-1-2-3-1001", async (args) => void calls.push(args), "win32");

    expect(calls).toEqual([["/Run", "/TN", "\\Zettel\\Server S-1-5-21-1-2-3-1001"]]);
  });

  it("passes on what schtasks says when it fails", async () => {
    const failing = () => Promise.reject(new Error("schtasks /Run: Der Task wurde nicht gefunden"));

    await expect(startTask("\\Zettel\\Server x", failing, "win32")).rejects.toThrow("Der Task wurde nicht gefunden");
  });

  it.each(["linux", "darwin"] as const)("is for Windows only (%s)", async (platform) => {
    const calls: string[][] = [];

    await expect(startTask("x", async (args) => void calls.push(args), platform)).rejects.toThrow("nur unter Windows");
    expect(calls).toEqual([]);
  });
});
