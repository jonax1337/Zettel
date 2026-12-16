<script lang="ts">
  import { onMount } from "svelte";
  import Router, { link, router } from "svelte-spa-router";
  import { Archive, Download, History, LayoutDashboard, Power, QrCode, Settings, ShieldCheck, Users } from "$lib/brand-icons";
  import { cn } from "$lib/utils";
  import Brand from "../ui/Brand.svelte";
  import { BAR_BUTTON } from "../ui/bar";
  import ThemeMenu from "../ui/ThemeMenu.svelte";
  import { ADMIN_PAGES, type AdminPageHref } from "./admin-state";
  import ScrollingTabs from "./ScrollingTabs.svelte";
  import Account from "./pages/Account.svelte";
  import Backups from "./pages/Backups.svelte";
  import Devices from "./pages/Devices.svelte";
  import Events from "./pages/Events.svelte";
  import Overview from "./pages/Overview.svelte";
  import Pair from "./pages/Pair.svelte";
  import ServerSettings from "./pages/ServerSettings.svelte";
  import Updates from "./pages/Updates.svelte";
  import { adminApi, session, signOut } from "./session.svelte";

  const ICONS: Record<AdminPageHref, typeof Users> = {
    "/": LayoutDashboard,
    "/devices": Users,
    "/pair": QrCode,
    "/backups": Archive,
    "/updates": Download,
    "/settings": Settings,
    "/account": ShieldCheck,
    "/events": History,
  };
  const routes = {
    "/": Overview,
    "/devices": Devices,
    "/pair": Pair,
    "/backups": Backups,
    "/updates": Updates,
    "/settings": ServerSettings,
    "/account": Account,
    "/events": Events,
    "*": Overview,
  };

  const active = $derived(ADMIN_PAGES.find((page) => page.href === router.location)?.href ?? "/");

  onMount(async () => {
    try {
      session.serverName = (await adminApi.setup()).name;
    } catch {
      // The name is only the shell's label; a page that needs the server shows its own failure.
    }
  });
</script>

<div class="flex h-full flex-col bg-background text-foreground lg:flex-row">
  <!-- Wide: the dark sidebar of the desktop app. -->
  <aside class="hidden w-[244px] shrink-0 flex-col bg-sidebar px-2.5 pt-3.5 pb-2.5 text-sidebar-foreground lg:flex">
    <div class="px-2 pt-1 pb-3.5"><Brand /></div>
    <p class="mb-3 truncate px-2 text-[13px] text-sidebar-muted" title={session.serverName}>Verwaltung von <b class="font-bold text-sidebar-foreground">{session.serverName}</b></p>
    <nav aria-label="Verwaltung" class="grid gap-0.5">
      {#each ADMIN_PAGES as page (page.href)}
        {@const current = page.href === active}
        {@const Icon = ICONS[page.href]}
        <a
          href={page.href}
          use:link
          aria-current={current ? "page" : undefined}
          class={cn(
            "relative flex h-[34px] items-center gap-2.5 rounded-lg px-2.5 font-semibold transition-colors",
            "before:absolute before:-left-2.5 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r-[3px] before:bg-coral before:transition-opacity",
            current
              ? "bg-sidebar-active text-sidebar-foreground before:opacity-100"
              : "text-sidebar-muted before:opacity-0 hover:bg-sidebar-hover hover:text-sidebar-foreground",
          )}
        >
          <Icon class="size-4 shrink-0" filled={current} />
          {page.label}
        </a>
      {/each}
    </nav>
    <div class="mt-auto flex flex-col gap-0.5 border-t border-sidebar-line pt-2.5">
      <ThemeMenu />
      <button type="button" class={BAR_BUTTON} onclick={signOut}><Power class="size-4" />Abmelden</button>
    </div>
  </aside>

  <!-- Narrow: a dark bar and the pages as tabs. -->
  <header class="bg-sidebar text-sidebar-foreground lg:hidden">
    <div class="flex h-14 items-center gap-1 px-4">
      <Brand />
      <div class="ml-auto flex items-center gap-1">
        <ThemeMenu />
        <button type="button" class={BAR_BUTTON} onclick={signOut}>Abmelden</button>
      </div>
    </div>
  </header>

  <main class="min-w-0 flex-1 overflow-auto [scrollbar-gutter:stable]">
    <div class="@container mx-auto max-w-[1360px] px-7 pt-7 pb-24 min-[1181px]:px-10">
      <div class="lg:hidden">
        <ScrollingTabs items={ADMIN_PAGES.map(({ href, label }) => ({ href, label }))} {active} ariaLabel="Verwaltung" />
      </div>
      {#key router.location}
        <div class="animate-route"><Router {routes} /></div>
      {/key}
    </div>
  </main>
</div>
