import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { call } from "./connection.svelte";
import {
  badgeText,
  hasOpenDialog,
  nativeTabBar,
  showNativeTabBar,
  tappedTabPath,
  updateNativeTabBar,
  type TabBarState,
} from "./native-tabs.svelte";
import { TABS, currentTabIndex } from "./tabs";

vi.mock("./connection.svelte", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./connection.svelte")>()),
  call: vi.fn(),
}));

describe("currentTabIndex", () => {
  it("marks the tab of the page and of its sub-pages", () => {
    expect(currentTabIndex("/")).toBe(0);
    expect(currentTabIndex("/belege")).toBe(1);
    expect(currentTabIndex("/uebersicht/kunden/4")).toBe(2);
    expect(currentTabIndex("/einstellungen/koppeln")).toBe(3);
  });

  it("marks Heute on the pages of an entry, which live under /heute", () => {
    expect(currentTabIndex("/heute/eintrag")).toBe(0);
    expect(currentTabIndex("/heute/eintrag/7")).toBe(0);
  });

  it("marks no tab on a page none of them covers", () => {
    expect(currentTabIndex("/belegex")).toBeNull();
    expect(currentTabIndex("/heutex")).toBeNull();
  });
});

describe("tappedTabPath", () => {
  it("opens the tapped tab", () => {
    expect(tappedTabPath(1, "/")).toBe("/belege");
  });

  it("goes back to the tab's own page from one of its sub-pages", () => {
    expect(tappedTabPath(3, "/einstellungen/koppeln")).toBe("/einstellungen");
  });

  it("stays on the tab's own page", () => {
    expect(tappedTabPath(0, "/")).toBeNull();
  });

  it("ignores what is no tab", () => {
    for (const index of [4, -1, 1.5, "1", null, undefined]) expect(tappedTabPath(index, "/")).toBeNull();
  });
});

describe("badgeText", () => {
  it("shows a count above zero", () => {
    expect(badgeText({ ...TABS[3], count: () => 3 })).toBe("3");
  });

  it("shows nothing for zero or a tab without a count", () => {
    expect(badgeText({ ...TABS[3], count: () => 0 })).toBeNull();
    expect(badgeText(TABS[0])).toBeNull();
  });
});

describe("hasOpenDialog", () => {
  const element = (state: string) => ({ getAttribute: (name: string) => (name === "data-state" ? state : null) });
  const root = (...dialogs: ReturnType<typeof element>[]) => ({ querySelectorAll: () => dialogs as unknown as NodeListOf<Element> });

  it("sees an open dialog", () => {
    expect(hasOpenDialog(root(element("open")))).toBe(true);
  });

  it("ignores a dialog that is closing or absent", () => {
    expect(hasOpenDialog(root(element("closed")))).toBe(false);
    expect(hasOpenDialog(root())).toBe(false);
  });

  it("sees an open one among closed ones", () => {
    expect(hasOpenDialog(root(element("closed"), element("open")))).toBe(true);
  });
});

const state: TabBarState = { selected: 0, badges: [null, null, null, "2"], theme: "light", tint: "#b84332", hidden: false };
const setProperty = vi.fn();

function stubDocument() {
  beforeEach(() => {
    vi.stubGlobal("document", { documentElement: { style: { setProperty } } });
  });

  afterEach(() => {
    nativeTabBar.height = null;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });
}

describe("showNativeTabBar", () => {
  stubDocument();

  it("hands over the tabs and pads the page by the bar's height", async () => {
    vi.mocked(call).mockResolvedValue(83);
    await showNativeTabBar(state);
    expect(call).toHaveBeenCalledWith("show_tab_bar", {
      items: [
        { label: "Heute", symbol: "clock" },
        { label: "Belege", symbol: "doc.text" },
        { label: "Übersicht", symbol: "square.grid.2x2" },
        { label: "Einstellungen", symbol: "gearshape" },
      ],
      state,
    });
    expect(nativeTabBar.height).toBe(83);
    expect(setProperty).toHaveBeenCalledWith("--native-tab-bar-height", "83px");
  });

  it("keeps the web bar when the phone cannot show its own", async () => {
    vi.mocked(call).mockRejectedValue({ code: "device", message: "Die Tab-Leiste ließ sich nicht einrichten." });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await showNativeTabBar(state);
    expect(nativeTabBar.height).toBeNull();
    expect(setProperty).not.toHaveBeenCalled();
  });
});

describe("updateNativeTabBar", () => {
  stubDocument();

  it("pads the page by the height the bar has now, which turning the phone changes", async () => {
    vi.mocked(call).mockResolvedValue(70);
    await updateNativeTabBar(state);
    expect(call).toHaveBeenCalledWith("update_tab_bar", { state });
    expect(nativeTabBar.height).toBe(70);
    expect(setProperty).toHaveBeenCalledWith("--native-tab-bar-height", "70px");
  });

  it("sends a change only after the one before has arrived", async () => {
    let arrive = () => {};
    vi.mocked(call).mockImplementationOnce(() => new Promise((resolve) => (arrive = () => resolve(83))));
    vi.mocked(call).mockResolvedValue(83);
    const hide = updateNativeTabBar({ ...state, hidden: true });
    const show = updateNativeTabBar(state);
    await Promise.resolve();
    expect(call).toHaveBeenCalledTimes(1);
    arrive();
    await Promise.all([hide, show]);
    expect(vi.mocked(call).mock.calls.map(([, args]) => (args as { state: TabBarState }).state.hidden)).toEqual([true, false]);
  });
});
