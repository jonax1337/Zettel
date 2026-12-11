import type { Component } from "svelte";
import type { IconProps } from "$lib/brand-icons";
import Clock from "$lib/brand-icons/Clock.svelte";
import FileInput from "$lib/brand-icons/FileInput.svelte";
import LayoutDashboard from "$lib/brand-icons/LayoutDashboard.svelte";
import Settings from "$lib/brand-icons/Settings.svelte";
import Today from "./routes/Today.svelte";
import Receipts from "./routes/Receipts.svelte";
import Overview from "./routes/Overview.svelte";
import SettingsPage from "./routes/Settings.svelte";
import { outbox } from "./outbox.svelte";

export type Tab = {
  path: string;
  label: string;
  icon: Component<IconProps>;
  /** Its SF Symbol in the iOS tab bar, which shows the ".fill" variant for the selected tab. */
  symbol: string;
  page: Component;
  /** A number on the tab, shown when above zero. */
  count?: () => number;
};

/** The four tabs of the bottom bar, in their order; the first is the start page. */
export const TABS: readonly Tab[] = [
  { path: "/", label: "Heute", icon: Clock, symbol: "clock", page: Today },
  { path: "/belege", label: "Belege", icon: FileInput, symbol: "doc.text", page: Receipts },
  { path: "/uebersicht", label: "Übersicht", icon: LayoutDashboard, symbol: "square.grid.2x2", page: Overview },
  {
    path: "/einstellungen",
    label: "Einstellungen",
    icon: Settings,
    symbol: "gearshape",
    page: SettingsPage,
    count: () => outbox.unfinished.length,
  },
];

/** A tab stays marked on its sub-pages (/einstellungen/koppeln under /einstellungen); "/" is only the start page. */
export const isCurrentTab = (tab: Tab, location: string) =>
  location === tab.path || (tab.path !== "/" && location.startsWith(`${tab.path}/`));

/** The index of the tab marked at `location`, or null on a page no tab covers. */
export function currentTabIndex(location: string): number | null {
  const index = TABS.findIndex((tab) => isCurrentTab(tab, location));
  return index === -1 ? null : index;
}
