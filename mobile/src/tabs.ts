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
  page: Component;
  /** A number on the tab, shown when above zero. */
  count?: () => number;
};

/** The four tabs of the bottom bar, in their order; the first is the start page. */
export const TABS: readonly Tab[] = [
  { path: "/", label: "Heute", icon: Clock, page: Today },
  { path: "/belege", label: "Belege", icon: FileInput, page: Receipts },
  { path: "/uebersicht", label: "Übersicht", icon: LayoutDashboard, page: Overview },
  { path: "/einstellungen", label: "Einstellungen", icon: Settings, page: SettingsPage, count: () => outbox.unfinished.length },
];
