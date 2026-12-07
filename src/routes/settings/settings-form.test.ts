import { afterEach, describe, expect, it, vi } from "vitest";
import type { Settings } from "$lib/db/schema";

const db = vi.hoisted(() => ({
  stored: { logoPath: null as string | null },
  steps: [] as string[],
  failSave: false,
}));
const removeReplacedLogo = vi.hoisted(() => vi.fn(async (_before: string | null, _after: string | null) => {}));

vi.mock("$lib/db/queries", () => ({
  loadSettings: async () => ({ ...db.stored }),
  saveSettings: async (settings: Settings) => {
    if (db.failSave) throw new Error("Datenbank gesperrt");
    db.steps.push("save");
    db.stored = { ...settings };
  },
  saveNumberCounters: async () => {},
  changedNumberCounters: () => ({}),
}));
vi.mock("$lib/device/upload", () => ({
  removeReplacedLogo: async (before: string | null, after: string | null) => {
    db.steps.push("remove");
    return removeReplacedLogo(before, after);
  },
}));
vi.mock("$lib/utils/unsaved-guard.svelte", () => ({
  guardUnsavedChanges: () => ({ dirty: false, markClean() {} }),
}));
vi.mock("$lib/ui/toast.svelte", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SettingsForm } from "./settings-form.svelte";

const submitted = () => ({ preventDefault() {} }) as SubmitEvent;

afterEach(() => {
  db.stored = { logoPath: null };
  db.steps = [];
  db.failSave = false;
  removeReplacedLogo.mockReset();
});

describe("saving the settings", () => {
  it("hands over the logo the stored settings named, not the one seen at load, once the save is done", async () => {
    db.stored = { logoPath: "C:\\Docs\\Zettel\\Logo\\Logo-00000000000000aa.png" };
    const form = new SettingsForm();
    await form.load();
    db.stored = { logoPath: "C:\\Docs\\Zettel\\Logo\\Logo-00000000000000bb.png" };
    form.settings!.logoPath = "C:\\Docs\\Zettel\\Logo\\Logo-00000000000000cc.png";

    await form.submit(submitted());

    expect(removeReplacedLogo).toHaveBeenCalledWith(
      "C:\\Docs\\Zettel\\Logo\\Logo-00000000000000bb.png",
      "C:\\Docs\\Zettel\\Logo\\Logo-00000000000000cc.png",
    );
    expect(db.steps).toEqual(["save", "remove"]);
  });

  it("deletes no logo when the save fails", async () => {
    db.stored = { logoPath: "C:\\Docs\\Zettel\\Logo\\Logo-00000000000000aa.png" };
    const form = new SettingsForm();
    await form.load();
    form.settings!.logoPath = null;
    db.failSave = true;

    await form.submit(submitted());

    expect(removeReplacedLogo).not.toHaveBeenCalled();
    expect(form.error).toBe("Datenbank gesperrt");
  });

  it("stays saved when the old logo cannot be deleted", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    removeReplacedLogo.mockRejectedValue("Zugriff verweigert");
    db.stored = { logoPath: "C:\\Docs\\Zettel\\Logo\\Logo-00000000000000aa.png" };
    const form = new SettingsForm();
    await form.load();
    form.settings!.logoPath = null;

    await form.submit(submitted());

    expect(form.error).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
