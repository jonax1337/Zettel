import { describe, expect, it, vi } from "vitest";
import clientSource from "./client.ts?raw";
import { execute, insert, select, setDbDriver, type DbDriver } from "./client";

describe("db client", () => {
  it("knows nothing about Tauri: the driver is installed from outside", () => {
    expect(clientSource).not.toMatch(/@tauri-apps\//);
  });

  it("says plainly that no database is connected before a driver is installed", async () => {
    await expect(select("SELECT 1")).rejects.toThrow("Keine Datenbank verbunden.");
  });

  it("hands queries and bindings to the installed driver", async () => {
    const driver: DbDriver = {
      select: vi.fn(async () => [{ n: 1 }]) as DbDriver["select"],
      execute: vi.fn(async () => ({ rowsAffected: 1, lastInsertId: 7 })),
    };
    setDbDriver(driver);

    expect(await select("SELECT n FROM t WHERE id = ?", [3])).toEqual([{ n: 1 }]);
    expect(await execute("DELETE FROM t")).toEqual({ rowsAffected: 1, lastInsertId: 7 });
    expect(await insert("INSERT INTO t DEFAULT VALUES")).toBe(7);
    expect(driver.select).toHaveBeenCalledWith("SELECT n FROM t WHERE id = ?", [3]);
    expect(driver.execute).toHaveBeenCalledWith("DELETE FROM t", []);
  });
});
