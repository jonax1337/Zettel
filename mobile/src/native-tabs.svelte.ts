import { untrack } from "svelte";
import { push, router } from "svelte-spa-router";
import { theme } from "$lib/theme.svelte";
import { call } from "./connection.svelte";
import { scanner } from "./scanner.svelte";
import { TABS, currentTabIndex, type Tab } from "./tabs";

/** DevicePlugin.swift dispatches it on `window` with the index of the tapped tab as `detail`. */
export const TAB_TAPPED_EVENT = "zettel-tab";
/** The bottom padding of <main>, so the last content scrolls clear of the bar. */
const HEIGHT_VAR = "--native-tab-bar-height";

/** What the bar shows; sent whole on every change (`tab_bar.rs`). */
export type TabBarState = {
  selected: number | null;
  badges: (string | null)[];
  theme: "light" | "dark";
  /** The app's primary colour as #rrggbb. */
  tint: string;
  hidden: boolean;
};

/** The system's tab bar on iOS: its height in CSS pixels once it is mounted. Until then the web TabBar stays. */
export const nativeTabBar = $state<{ height: number | null }>({ height: null });

/** Bits UI puts these roles on a dialog's content; `data-state` stays "closed" while it animates out. */
const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

/** Whether a dialog is open under `root`; the bar sits above the web view, so it has to step aside for one. */
export function hasOpenDialog(root: Pick<ParentNode, "querySelectorAll">): boolean {
  return [...root.querySelectorAll(DIALOG_SELECTOR)].some((dialog) => dialog.getAttribute("data-state") === "open");
}

let dialogOpen = $state(false);

const TAB_ITEMS = TABS.map(({ label, symbol }) => ({ label, symbol }));

export function badgeText(tab: Tab): string | null {
  const count = tab.count?.() ?? 0;
  return count > 0 ? String(count) : null;
}

/** The page a tap on tab `index` opens: the tab's own, also from one of its sub-pages; null for no tab. */
export function tappedTabPath(index: unknown, location: string): string | null {
  if (typeof index !== "number" || !Number.isInteger(index)) return null;
  const path = TABS[index]?.path;
  return path === undefined || path === location ? null : path;
}

/** Mounts the native bar; on any failure the web TabBar simply stays. */
export async function showNativeTabBar(state: TabBarState): Promise<void> {
  try {
    placeBar(await call<number>("show_tab_bar", { items: TAB_ITEMS, state }));
  } catch (error) {
    console.warn("The native tab bar is unavailable; the web one stays.", error);
  }
}

let sending: Promise<unknown> = Promise.resolve();

/**
 * Sends a change once the one before has arrived, so a quick hide and show of the scanner cannot arrive
 * the wrong way round. The answer is the bar's height, which turning the phone changes.
 */
export function updateNativeTabBar(state: TabBarState): Promise<unknown> {
  sending = sending
    .then(() => call<number>("update_tab_bar", { state }))
    .then(placeBar)
    .catch((error) => console.warn("The native tab bar did not take the change.", error));
  return sending;
}

/** On iOS: puts the native bar under the page and keeps it in step with route, outbox, theme, scanner and open dialogs. Call from a component's setup. */
export function useNativeTabBar() {
  $effect(() => {
    const openTappedTab = (event: Event) => {
      const path = tappedTabPath((event as CustomEvent<unknown>).detail, router.location);
      if (path !== null) void push(path);
    };
    const remeasure = () => {
      if (nativeTabBar.height !== null) void updateNativeTabBar(currentState());
    };
    window.addEventListener(TAB_TAPPED_EVENT, openTappedTab);
    window.addEventListener("resize", remeasure);
    const watchDialogs = new MutationObserver(() => (dialogOpen = hasOpenDialog(document)));
    watchDialogs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state"] });
    dialogOpen = hasOpenDialog(document);
    void showNativeTabBar(untrack(currentState));
    return () => {
      watchDialogs.disconnect();
      window.removeEventListener(TAB_TAPPED_EVENT, openTappedTab);
      window.removeEventListener("resize", remeasure);
    };
  });

  $effect(() => {
    const state = currentState();
    if (nativeTabBar.height !== null) void updateNativeTabBar(state);
  });
}

function placeBar(height: number) {
  document.documentElement.style.setProperty(HEIGHT_VAR, `${height}px`);
  nativeTabBar.height = height;
}

function currentState(): TabBarState {
  return {
    selected: currentTabIndex(router.location),
    badges: TABS.map(badgeText),
    theme: theme.resolved,
    tint: getComputedStyle(document.documentElement).getPropertyValue("--primary").trim(),
    hidden: scanner.active || dialogOpen,
  };
}
