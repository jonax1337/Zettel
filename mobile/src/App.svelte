<script lang="ts">
  import Router from "svelte-spa-router";
  import { theme } from "$lib/theme.svelte";
  import DemoBanner from "./components/DemoBanner.svelte";
  import ScanOverlay from "./components/ScanOverlay.svelte";
  import TabBar from "./components/TabBar.svelte";
  import { connection } from "./connection.svelte";
  import { outbox } from "./outbox.svelte";
  import { phoneTimer } from "./phone-timer.svelte";
  import Customer from "./routes/Customer.svelte";
  import Customers from "./routes/Customers.svelte";
  import Entry from "./routes/Entry.svelte";
  import Invoices from "./routes/Invoices.svelte";
  import OutboxPage from "./routes/OutboxPage.svelte";
  import Pair from "./routes/Pair.svelte";
  import Projects from "./routes/Projects.svelte";
  import { useNativeTabBar } from "./native-tabs.svelte";
  import { isIOS } from "./platform";
  import { scanner } from "./scanner.svelte";
  import { TABS } from "./tabs";
  import { matchSystemBarIcons } from "./system-bars";

  const routes = {
    ...Object.fromEntries(TABS.map((tab) => [tab.path, tab.page])),
    "/uebersicht/rechnungen/:filter": Invoices,
    "/uebersicht/kunden": Customers,
    "/uebersicht/kunden/:id": Customer,
    "/uebersicht/projekte": Projects,
    "/heute/eintrag": Entry,
    "/heute/eintrag/:id": Entry,
    "/einstellungen/koppeln": Pair,
    "/einstellungen/ausgangskorb": OutboxPage,
    "/einstellungen/ausgangskorb/:opId": Entry,
  };

  void connection.load();

  // The outbox and a phone timer belong to the pairing; they start with it and end with it.
  $effect(() => {
    if (!connection.info) return;
    const stop = outbox.start();
    // Reading the timer may set an unreadable file aside; the outbox then shows the notice.
    void phoneTimer.load().then(() => outbox.reload());
    return () => {
      stop();
      phoneTimer.timer = null;
    };
  });

  $effect(() => matchSystemBarIcons(theme.resolved));

  if (isIOS) useNativeTabBar();
</script>

<div class="flex h-full flex-col">
  <main class="min-h-0 flex-1 overflow-y-auto px-4 pt-[calc(var(--inset-top)+16px)] pb-[calc(var(--native-tab-bar-height,0px)+24px)]">
    {#if connection.info?.demo}
      <DemoBanner />
    {/if}
    <Router {routes} />
  </main>
  <TabBar />
</div>
{#if scanner.active}
  <ScanOverlay />
{/if}
