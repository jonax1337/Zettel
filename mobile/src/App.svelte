<script lang="ts">
  import Router from "svelte-spa-router";
  import { theme } from "$lib/theme.svelte";
  import ScanOverlay from "./components/ScanOverlay.svelte";
  import TabBar from "./components/TabBar.svelte";
  import { connection } from "./connection.svelte";
  import Customer from "./routes/Customer.svelte";
  import Customers from "./routes/Customers.svelte";
  import Invoices from "./routes/Invoices.svelte";
  import Pair from "./routes/Pair.svelte";
  import Projects from "./routes/Projects.svelte";
  import { scanner } from "./scanner.svelte";
  import { TABS } from "./tabs";
  import { matchSystemBarIcons } from "./system-bars";

  const routes = {
    ...Object.fromEntries(TABS.map((tab) => [tab.path, tab.page])),
    "/uebersicht/rechnungen/:filter": Invoices,
    "/uebersicht/kunden": Customers,
    "/uebersicht/kunden/:id": Customer,
    "/uebersicht/projekte": Projects,
    "/mehr/koppeln": Pair,
  };

  void connection.load();

  $effect(() => matchSystemBarIcons(theme.resolved));
</script>

<div class="flex h-full flex-col">
  <main class="min-h-0 flex-1 overflow-y-auto px-4 pt-[calc(var(--inset-top)+16px)] pb-6">
    <Router {routes} />
  </main>
  <TabBar />
</div>
{#if scanner.active}
  <ScanOverlay />
{/if}
