<script lang="ts">
  import Router from "svelte-spa-router";
  import { theme } from "$lib/theme.svelte";
  import TabBar from "./components/TabBar.svelte";
  import { TABS } from "./tabs";
  import { matchSystemBarIcons } from "./system-bars";

  const routes = Object.fromEntries(TABS.map((tab) => [tab.path, tab.page]));

  $effect(() => matchSystemBarIcons(theme.resolved));
</script>

<div class="flex h-full flex-col">
  <main class="min-h-0 flex-1 overflow-y-auto px-4 pt-[calc(var(--inset-top)+16px)] pb-6">
    <Router {routes} />
  </main>
  <TabBar />
</div>
